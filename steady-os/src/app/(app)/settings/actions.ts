"use server";
/**
 * Settings mutations. All run as the signed-in user so RLS decides what may change,
 * and every change is written to the audit log.
 */
import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { z } from "zod";
import { AuthzError, requireAction } from "@/lib/auth/context";
import { ROLES } from "@/lib/auth/permissions";
import { withSystem, withUser } from "@/lib/db";
import { env } from "@/lib/env";
import { STEADY_STAGES } from "@/lib/ghl/mappers";
import { METRIC_BY_ID } from "@/lib/metrics/definitions";
import type { ActionResult } from "@/lib/server/mutations";

async function ip() {
  return (await headers()).get("x-forwarded-for")?.split(",")[0]?.trim() ?? null;
}
function fail(e: unknown): ActionResult {
  if (e instanceof AuthzError) return { ok: false, error: e.message };
  if (e instanceof z.ZodError) return { ok: false, error: e.issues.map((i) => i.message).join(". ") };
  console.error(e);
  return { ok: false, error: "Something went wrong. Nothing was changed." };
}
const done = (message: string): ActionResult => {
  revalidatePath("/", "layout");
  return { ok: true, message };
};

const hex = z.string().regex(/^#[0-9a-fA-F]{6}$/, "Colors must be 6-digit hex, like #0B2545");
const brandSchema = z.object({
  displayName: z.string().trim().min(1, "Display name is required").max(80),
  primaryColor: hex,
  accentColor: hex,
  logoUrl: z.string().trim().url("Logo must be an https URL").startsWith("https://", "Logo must be an https URL").max(500).or(z.literal("")),
});

export async function saveBrand(_: ActionResult | null, form: FormData): Promise<ActionResult> {
  try {
    const ctx = await requireAction("settings.manage");
    const v = brandSchema.parse(Object.fromEntries(form));
    const brand = { ...v, logoUrl: v.logoUrl || null };
    const n = await withUser(ctx.userId, async (tx) => {
      const r = await tx`update organizations set brand = ${tx.json(brand)}, updated_at = now() where id = ${ctx.organization.id} returning id`;
      if (r.length) await tx`select write_audit(${ctx.location.id}, 'settings.brand', 'organization', ${ctx.organization.id}, ${tx.json(ctx.organization.brand)}, ${tx.json(brand)}, ${await ip()})`;
      return r.length;
    });
    if (!n) throw new AuthzError("Only organization-wide admins can change branding.");
    return done("Branding saved");
  } catch (e) {
    return fail(e);
  }
}

const locSchema = z.object({
  name: z.string().trim().min(1).max(80),
  timezone: z.string().refine((tz) => Intl.supportedValuesOf("timeZone").includes(tz), "Pick a valid time zone"),
  quietStart: z.string().regex(/^\d\d:\d\d$/),
  quietEnd: z.string().regex(/^\d\d:\d\d$/),
  zips: z.string().max(4000).transform((s) => s.split(/[\s,]+/).filter(Boolean)).pipe(z.array(z.string().regex(/^\d{5}$/, "ZIP codes must be 5 digits")).max(500)),
});

export async function saveLocation(_: ActionResult | null, form: FormData): Promise<ActionResult> {
  try {
    const ctx = await requireAction("settings.manage");
    const v = locSchema.parse(Object.fromEntries(form));
    await withUser(ctx.userId, async (tx) => {
      await tx`update locations set name = ${v.name}, timezone = ${v.timezone}, quiet_hours_start = ${v.quietStart}, quiet_hours_end = ${v.quietEnd},
        service_zip_codes = ${v.zips}, updated_at = now() where id = ${ctx.location.id}`;
      await tx`select write_audit(${ctx.location.id}, 'settings.location', 'location', ${ctx.location.id}, null, ${tx.json(v)}, ${await ip()})`;
    });
    return done("Location saved");
  } catch (e) {
    return fail(e);
  }
}

const stageIds = STEADY_STAGES.map(([id]) => id) as [string, ...string[]];
export async function mapStage(stageId: string, steadyStage: string): Promise<ActionResult> {
  try {
    const ctx = await requireAction("settings.manage");
    const id = z.string().uuid().parse(stageId);
    const s = steadyStage === "" ? null : z.enum(stageIds).parse(steadyStage);
    await withUser(ctx.userId, async (tx) => {
      const r = await tx`update pipeline_stages set steady_stage = ${s} where id = ${id} and location_id = ${ctx.location.id} returning id`;
      if (!r.length) throw new AuthzError("Stage not found.");
      await tx`select write_audit(${ctx.location.id}, 'settings.stage_map', 'pipeline_stage', ${id}, null, ${tx.json({ steady_stage: s })}, ${await ip()})`;
    });
    return done("Stage mapping saved. Metrics use it from now on.");
  } catch (e) {
    return fail(e);
  }
}

export async function setMainPipeline(pipelineId: string): Promise<ActionResult> {
  try {
    const ctx = await requireAction("settings.manage");
    const id = z.string().uuid().parse(pipelineId);
    // Pipelines are a copy of GoHighLevel's and have no user write policy; the permission was checked above.
    await withSystem(async (tx) => {
      const [p] = await tx`select 1 from pipelines where id = ${id} and location_id = ${ctx.location.id}`;
      if (!p) throw new AuthzError("Pipeline not found.");
      await tx`update pipelines set is_default = (id = ${id}), default_source = case when id = ${id} then 'manual' else 'auto' end where location_id = ${ctx.location.id}`;
    });
    await withUser(ctx.userId, async (tx) => tx`select write_audit(${ctx.location.id}, 'settings.main_pipeline', 'pipeline', ${id}, null, null, ${await ip()})`);
    return done("Main pipeline saved");
  } catch (e) {
    return fail(e);
  }
}

export async function saveInstallCost(value: string): Promise<ActionResult> {
  try {
    const ctx = await requireAction("settings.manage");
    const n = value.trim() === "" ? null : z.coerce.number({ message: "Enter an amount" }).min(0, "Cost can't be negative").max(1_000_000).parse(value.trim());
    await withUser(ctx.userId, async (tx) => {
      await tx`update locations set direct_cost_per_install = ${n}, updated_at = now() where id = ${ctx.location.id}`;
      await tx`select write_audit(${ctx.location.id}, 'settings.install_cost', 'location', ${ctx.location.id}, null, ${tx.json({ value: n })}, ${await ip()})`;
    });
    return done("Install cost saved");
  } catch (e) {
    return fail(e);
  }
}

export async function setCalendarKind(calendarId: string, kind: string): Promise<ActionResult> {
  try {
    const ctx = await requireAction("settings.manage");
    const id = z.string().uuid().parse(calendarId);
    const k = z.enum(["water_test", "installation", "service", "other"]).parse(kind);
    await withUser(ctx.userId, async (tx) => {
      const r = await tx`update calendars set kind = ${k} where id = ${id} and location_id = ${ctx.location.id} returning id`;
      if (!r.length) throw new AuthzError("Calendar not found.");
      // Appointments carry their calendar's kind so reports can filter without a join.
      await tx`update appointments set kind = ${k} where calendar_id = ${id}`;
      await tx`select write_audit(${ctx.location.id}, 'settings.calendar_kind', 'calendar', ${id}, null, ${tx.json({ kind: k })}, ${await ip()})`;
    });
    return done("Calendar type saved");
  } catch (e) {
    return fail(e);
  }
}

export async function saveTarget(metricId: string, value: string): Promise<ActionResult> {
  try {
    const ctx = await requireAction("settings.manage");
    const m = METRIC_BY_ID[metricId];
    if (!m) throw new AuthzError("Unknown metric.");
    const trimmed = value.trim();
    await withUser(ctx.userId, async (tx) => {
      if (trimmed === "") {
        await tx`delete from metric_targets where location_id = ${ctx.location.id} and metric_id = ${metricId} and period = 'month'`;
      } else {
        let n = z.coerce.number().finite().min(0, "Targets can't be negative").parse(trimmed);
        if (m.format === "percent") n = n / 100; // entered as 35 for 35%
        await tx`insert into metric_targets (location_id, metric_id, period, target, updated_by)
          values (${ctx.location.id}, ${metricId}, 'month', ${n}, ${ctx.userId})
          on conflict (location_id, metric_id, period) do update set target = excluded.target, updated_by = excluded.updated_by, updated_at = now()`;
      }
      await tx`select write_audit(${ctx.location.id}, 'settings.target', 'metric_target', ${metricId}, null, ${tx.json({ value: trimmed })}, ${await ip()})`;
    });
    return done(trimmed === "" ? "Target cleared" : "Target saved");
  } catch (e) {
    return fail(e);
  }
}

const inviteSchema = z.object({
  email: z.string().trim().toLowerCase().email("Enter a valid email").max(200),
  role: z.enum(ROLES),
  scope: z.enum(["location", "organization"]),
});

/**
 * Invite a teammate. Public sign-up is disabled, so the account only comes into
 * existence through this invitation: when the invited email requests a sign-in link,
 * the login page creates the account and emails the link.
 */
export async function inviteUser(_: ActionResult | null, form: FormData): Promise<ActionResult> {
  try {
    const ctx = await requireAction("users.manage");
    const v = inviteSchema.parse(Object.fromEntries(form));
    if (v.role === "owner" && !ctx.roles.includes("owner")) throw new AuthzError("Only an owner can invite another owner.");
    const locationId = v.scope === "location" ? ctx.location.id : null;
    const existing = await withUser(ctx.userId, async (tx) => {
      const [p] = await tx<{ id: string }[]>`select id from profiles where email = ${v.email}`;
      if (p) {
        await tx`insert into memberships (organization_id, location_id, profile_id, role) values (${ctx.organization.id}, ${locationId}, ${p.id}, ${v.role})`;
      } else {
        await tx`insert into invitations (organization_id, location_id, email, role, invited_by) values (${ctx.organization.id}, ${locationId}, ${v.email}, ${v.role}, ${ctx.userId})`;
      }
      await tx`select write_audit(${ctx.location.id}, 'users.invite', 'invitation', ${v.email}, null, ${tx.json({ role: v.role, scope: v.scope })}, ${await ip()})`;
      return Boolean(p);
    });
    if (existing) return done("They already had an account, so the role was added directly.");
    return done(`Invitation saved. Ask them to open ${env().APP_URL}/login and enter this email to get their sign-in link.`);
  } catch (e) {
    return fail(e);
  }
}

export async function updateMembership(membershipId: string, patch: { role?: string; active?: boolean }): Promise<ActionResult> {
  try {
    const ctx = await requireAction("users.manage");
    const id = z.string().uuid().parse(membershipId);
    const role = patch.role === undefined ? undefined : z.enum(ROLES).parse(patch.role);
    if (role === "owner" && !ctx.roles.includes("owner")) throw new AuthzError("Only an owner can grant the owner role.");
    await withUser(ctx.userId, async (tx) => {
      const [m] = await tx<{ profile_id: string; role: string }[]>`select profile_id, role from memberships where id = ${id} and organization_id = ${ctx.organization.id}`;
      if (!m) throw new AuthzError("Membership not found.");
      if (m.profile_id === ctx.userId) throw new AuthzError("You can't change your own access. Ask another admin.");
      if (m.role === "owner" && !ctx.roles.includes("owner")) throw new AuthzError("Only an owner can change an owner.");
      await tx`update memberships set role = coalesce(${role ?? null}::app_role, role), active = coalesce(${patch.active ?? null}::boolean, active) where id = ${id}`;
      await tx`select write_audit(${ctx.location.id}, 'users.update', 'membership', ${id}, ${tx.json(m)}, ${tx.json(patch)}, ${await ip()})`;
    });
    return done("Access updated");
  } catch (e) {
    return fail(e);
  }
}

export async function revokeInvitation(invitationId: string): Promise<ActionResult> {
  try {
    const ctx = await requireAction("users.manage");
    const id = z.string().uuid().parse(invitationId);
    await withUser(ctx.userId, async (tx) => {
      await tx`delete from invitations where id = ${id} and accepted_at is null`;
      await tx`select write_audit(${ctx.location.id}, 'users.revoke_invite', 'invitation', ${id}, null, null, ${await ip()})`;
    });
    return done("Invitation revoked");
  } catch (e) {
    return fail(e);
  }
}
