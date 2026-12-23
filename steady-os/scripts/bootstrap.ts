/**
 * First-run setup for a real (non-demo) deployment. Run once against the Supabase database:
 *
 *   DATABASE_URL=... npm run bootstrap -- --owner-email you@company.com \
 *     [--org "Steady Water Co."] [--location Charlotte] [--ghl-location <GoHighLevel locationId>]
 *
 * Creates the organization and first location, and an owner invitation for the given email.
 * The owner then signs in (magic link or an account created in Supabase Auth) and the
 * invitation turns into an org-wide owner membership automatically. Safe to re-run.
 */
import postgres from "postgres";

function arg(name: string, fallback?: string) {
  const i = process.argv.indexOf(`--${name}`);
  return i > -1 ? process.argv[i + 1] : fallback;
}
const owner = arg("owner-email")?.trim().toLowerCase() ?? "";
const orgName = arg("org", "Steady Water Co.")!;
const locName = arg("location", "Charlotte")!;
const ghlLocation = arg("ghl-location");
const tz = arg("timezone", "America/New_York")!;
if (!owner || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(owner)) {
  console.error("Usage: npm run bootstrap -- --owner-email you@company.com [--org name] [--location name] [--ghl-location id]");
  process.exit(1);
}
if (!process.env.DATABASE_URL) { console.error("DATABASE_URL is not set."); process.exit(1); }
const sql = postgres(process.env.DATABASE_URL, { prepare: false, max: 1, onnotice: () => {} });

async function main() {
  await sql.begin(async (tx) => {
    let [org] = await tx<{ id: string }[]>`select id from organizations where name = ${orgName}`;
    if (!org) [org] = await tx<{ id: string }[]>`insert into organizations (name, is_home, brand) values (${orgName}, not exists (select 1 from organizations where is_home),
      ${tx.json({ displayName: orgName, primaryColor: "#0B2545", accentColor: "#5FA8D3", logoUrl: null })}) returning id`;
    const slug = locName.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
    const [loc] = await tx<{ id: string }[]>`insert into locations (organization_id, name, slug, timezone, ghl_location_id)
      values (${org.id}, ${locName}, ${slug}, ${tz}, ${ghlLocation ?? null})
      on conflict (organization_id, slug) do update set ghl_location_id = coalesce(excluded.ghl_location_id, locations.ghl_location_id)
      returning id`;
    const [p] = await tx<{ id: string }[]>`select id from profiles where email = ${owner}`;
    if (p) {
      await tx`insert into memberships (organization_id, location_id, profile_id, role)
        select ${org.id}, null, ${p.id}, 'owner' where not exists (
          select 1 from memberships where organization_id = ${org.id} and profile_id = ${p.id} and role = 'owner' and location_id is null)`;
      await tx`update profiles set default_location_id = coalesce(default_location_id, ${loc.id}) where id = ${p.id}`;
      await tx`insert into platform_admins (profile_id) select ${p.id} where not exists (select 1 from platform_admins) and exists (select 1 from organizations where id = ${org.id} and is_home)`;
      console.log("Existing account found: owner access granted.");
    } else {
      await tx`insert into invitations (organization_id, location_id, email, role)
        select ${org.id}, null, ${owner}, 'owner' where not exists (
          select 1 from invitations where organization_id = ${org.id} and email = ${owner} and accepted_at is null)`;
      console.log("Owner invitation created. Add this email in Supabase Auth (Invite user) or sign in with a magic link once it exists.");
    }
    console.log(`Organization ${org.id}, location ${loc.id} (${locName}).`);
  });
}
main().then(() => process.exit(0), (e) => { console.error(e); process.exit(1); });
