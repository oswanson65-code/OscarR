/**
 * Applies pending SQL migrations from supabase/migrations, then (optionally) bootstraps the first
 * organization, location and owner invitation. Runs automatically before `next build` on Vercel, but only
 * for production deployments, so preview builds of unmerged branches never change the live database.
 *
 *   node scripts/migrate.mjs            # no-op unless VERCEL_ENV=production
 *   node scripts/migrate.mjs --force    # run anyway (local or manual)
 *
 * Bootstrap (first deploy only, when the database has no owner yet):
 *   STEADY_OWNER_EMAIL     email that becomes the org-wide Owner on first sign-in
 *   STEADY_ORG_NAME        default "Steady Water Co."
 *   STEADY_LOCATION_NAME   default "Charlotte"
 */
import { readdirSync, readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import postgres from "postgres";

const force = process.argv.includes("--force");
if (!force && process.env.VERCEL_ENV !== "production") {
  console.log(`[migrate] skipped (VERCEL_ENV=${process.env.VERCEL_ENV ?? "unset"}); only production deployments migrate.`);
  process.exit(0);
}

const p = process.env;
const raw = p.POSTGRES_URL_NON_POOLING || p.DATABASE_URL_DIRECT || p.DATABASE_URL || p.POSTGRES_URL;
if (!raw) {
  console.error("[migrate] No database URL (POSTGRES_URL_NON_POOLING, DATABASE_URL or POSTGRES_URL).");
  process.exit(1);
}
const u = new URL(raw);
const sslmode = u.searchParams.get("sslmode");
u.search = "";
if (sslmode) u.searchParams.set("sslmode", sslmode);
else if (!["localhost", "127.0.0.1"].includes(u.hostname)) u.searchParams.set("sslmode", "require");

const sql = postgres(u.toString(), { max: 1, prepare: false, onnotice: () => {} });
const dir = join(dirname(fileURLToPath(import.meta.url)), "..", "supabase", "migrations");

async function main() {
  await sql`create schema if not exists steady_meta`;
  await sql`create table if not exists steady_meta.migrations (name text primary key, applied_at timestamptz not null default now())`;
  await sql`revoke all on schema steady_meta from public`;

  const files = readdirSync(dir).filter((f) => f.endsWith(".sql")).sort();
  const applied = new Set((await sql`select name from steady_meta.migrations`).map((r) => r.name));

  // A database set up earlier with `supabase db push` already has the core schema: record it rather than re-run it.
  if (applied.size === 0) {
    const [{ exists }] = await sql`select to_regclass('public.organizations') is not null as exists`;
    if (exists) {
      await sql`insert into steady_meta.migrations (name) values (${files[0]}) on conflict do nothing`;
      applied.add(files[0]);
      console.log(`[migrate] found existing schema; recorded ${files[0]} as applied`);
    }
  }

  for (const f of files) {
    if (applied.has(f)) continue;
    const text = readFileSync(join(dir, f), "utf8");
    console.log(`[migrate] applying ${f}`);
    await sql.begin(async (tx) => {
      await tx.unsafe(text);
      await tx`insert into steady_meta.migrations (name) values (${f})`;
    });
  }
  console.log("[migrate] schema up to date");

  const email = (p.STEADY_OWNER_EMAIL || "").trim().toLowerCase();
  if (!email) return;
  await sql.begin(async (tx) => {
    let [org] = await tx`select id from organizations order by is_home desc, created_at limit 1`;
    if (!org) {
      const name = p.STEADY_ORG_NAME || "Steady Water Co.";
      [org] = await tx`insert into organizations (name, is_home, brand) values (${name}, true,
        ${tx.json({ displayName: name, primaryColor: "#0B2545", accentColor: "#5FA8D3", logoUrl: null })}) returning id`;
      const loc = p.STEADY_LOCATION_NAME || "Charlotte";
      const slug = loc.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
      await tx`insert into locations (organization_id, name, slug, timezone) values (${org.id}, ${loc}, ${slug}, 'America/New_York')`;
      console.log(`[migrate] created organization and location ${loc}`);
    }
    // Only ever bootstraps an owner when the organization has none: this env var cannot grant access later.
    const [{ owners }] = await tx`select count(*)::int as owners from memberships where organization_id = ${org.id} and role = 'owner'`;
    const [{ pending }] = await tx`select count(*)::int as pending from invitations where organization_id = ${org.id} and role = 'owner' and accepted_at is null`;
    if (owners === 0 && pending === 0) {
      await tx`insert into invitations (organization_id, location_id, email, role) values (${org.id}, null, ${email}, 'owner')`;
      console.log("[migrate] owner invitation created");
    }
    // The home company's owner runs the platform. On a new install the owner has to sign in once first; the next deploy finds them.
    await tx`insert into platform_admins (profile_id)
      select m.profile_id from memberships m join profiles p on p.id = m.profile_id
      where m.organization_id = ${org.id} and m.role = 'owner' and m.active and m.location_id is null and p.email = ${email}
        and not exists (select 1 from platform_admins) on conflict do nothing`;
  });
}

main()
  .then(() => sql.end())
  .catch(async (e) => {
    console.error("[migrate] failed:", e.message);
    await sql.end({ timeout: 1 });
    process.exit(1);
  });
