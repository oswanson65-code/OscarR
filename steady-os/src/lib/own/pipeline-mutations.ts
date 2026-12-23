"use server";
/**
 * The pipeline, its deals and the team list, once a location keeps them here. Every action checks the permission on
 * the server and only touches the active location. While the pipeline is in GoHighLevel, deals are changed there.
 */
import { randomBytes } from "node:crypto";
import { z } from "zod";
import { requireAction, type AppContext } from "@/lib/auth/context";
import { withSystem, withUser, type Tx } from "@/lib/db";
import { audit, fail, refresh, type Result } from "@/lib/backoffice/action";
import { FlowError } from "@/lib/backoffice/flow";
import { STEADY_STAGES } from "@/lib/ghl/mappers";
import { enqueue } from "@/lib/jobs/queue";
import { connected } from "@/lib/own/contacts";
import { createDeal, lockDeals, mainPipeline, ownsPipeline } from "@/lib/own/pipeline";

const uuid = z.string().uuid();
const owned = async (tx: Tx, ctx: AppContext) => { if (!(await ownsPipeline(tx, ctx.location.id))) throw new FlowError("The pipeline is still kept in GoHighLevel. Change it there, or move it here in Settings."); };
const log = (tx: Tx, ctx: AppContext, action: string, entity: string, id: string, after: unknown) => tx`insert into audit_log (organization_id, location_id, actor_id, actor_kind, action, entity, entity_id, after)
  values (${ctx.location.organizationId}, ${ctx.location.id}, ${ctx.userId}, 'user', ${action}, ${entity}, ${id}, ${tx.json(after as never)})`;

/** Moves the pipeline here, or back. Deals already on file stay either way. */
export async function setPipelineVia(to: "gohighlevel" | "steady_os"): Promise<Result> {
  try {
    const ctx = await requireAction("settings.manage");
    const via = z.enum(["gohighlevel", "steady_os"]).parse(to), loc = ctx.location.id;
    await withSystem(async (tx) => {
      await lockDeals(tx, loc);
      const own = via === "steady_os";
      if (!own && !(await connected(tx, loc))) throw new FlowError("GoHighLevel is not connected, so the pipeline has to stay here.");
      if (own === (await ownsPipeline(tx, loc))) return;
      const main = own ? await mainPipeline(tx, loc) : null;
      const row = { pipeline_via: via, pipeline_since: own ? new Date() : null, updated_by: ctx.userId, updated_at: new Date() };
      await tx`insert into channel_settings ${tx({ location_id: loc, ...row })} on conflict (location_id) do update set ${tx(row)}`;
      if (own) await tx`update opportunities o set pipeline_id = s.pipeline_id, stage_id = s.id from pipeline_stages s where o.location_id = ${loc} and o.status = 'open' and o.stage_id is null
        and s.id = (select id from pipeline_stages x where x.pipeline_id = coalesce(o.pipeline_id, ${main}::uuid) order by x.position limit 1)`; // nothing can be placed by a sync any more
      if (own) await tx`update opportunities set sync_state = 'local_only' where location_id = ${loc} and sync_state <> 'synced'`;
      else await enqueue("ghl.import", { entity: "users", cursor: null, mode: "reconcile" }, { locationId: loc, tx });
      await log(tx, ctx, "settings.pipeline_via", "location", loc, { via });
    });
    await refresh(ctx);
    return { ok: true, message: via === "steady_os" ? `The pipeline is now kept in ${ctx.company.product}` : "The pipeline follows GoHighLevel again" };
  } catch (e) { return fail(e); }
}

const stageIds = STEADY_STAGES.map(([id]) => id) as [string, ...string[]];
const pipelineSchema = z.object({
  id: uuid, name: z.string().trim().min(1, "Give the pipeline a name").max(80),
  stages: z.array(z.object({ id: uuid.nullable(), name: z.string().trim().min(1, "Every stage needs a name").max(60), means: z.union([z.literal(""), z.enum(stageIds)]) })).min(2, "Keep at least two stages").max(20, "Keep it to 20 stages or fewer"),
});
/** Saves names, order, added and removed stages in one go. Open deals in a removed stage move to the stage before it. */
export async function savePipeline(input: z.input<typeof pipelineSchema>): Promise<Result> {
  try {
    const ctx = await requireAction("settings.manage");
    const v = pipelineSchema.parse(input), loc = ctx.location.id;
    const closed = (m: string | null) => m === "closed_won" || m === "closed_lost";
    if (v.stages.every((s) => closed(s.means || null))) throw new FlowError("Keep at least one stage for open deals.");
    await withSystem(async (tx) => {
      await owned(tx, ctx);
      await lockDeals(tx, loc);
      const [p] = await tx`update pipelines set name = ${v.name} where id = ${v.id} and location_id = ${loc} returning id`;
      if (!p) throw new FlowError("Pipeline not found.");
      const old = await tx<{ id: string }[]>`select id from pipeline_stages where pipeline_id = ${v.id} order by position, id for update`;
      const kept = v.stages.map((s) => s.id).filter((x): x is string => !!x);
      if (new Set(kept).size !== kept.length || kept.some((k) => !old.some((o) => o.id === k))) throw new FlowError("Someone else changed this pipeline. Reload the page and try again.");
      const ids: string[] = [];
      for (const [i, s] of v.stages.entries()) {
        const row = { name: s.name, position: i, steady_stage: s.means || null };
        const [r] = s.id ? await tx<{ id: string }[]>`update pipeline_stages set ${tx(row)} where id = ${s.id} returning id` : await tx<{ id: string }[]>`insert into pipeline_stages ${tx({ ...row, pipeline_id: v.id, location_id: loc })} returning id`;
        ids.push(r.id);
      }
      const open = new Set(ids.filter((_, i) => !closed(v.stages[i].means || null)));
      for (const [i, o] of old.entries()) {
        if (kept.includes(o.id)) continue;
        const before = old.slice(0, i).reverse().find((x) => open.has(x.id))?.id ?? ids.find((x) => open.has(x))!;
        await tx`insert into opportunity_stage_history (opportunity_id, location_id, to_stage_id, from_status, to_status, changed_by, source)
          select id, location_id, ${before}, status, status, ${ctx.userId}, 'steady_os' from opportunities where stage_id = ${o.id} and status = 'open'`;
        await tx`update opportunities set stage_id = ${before}, stage_entered_at = now() where stage_id = ${o.id} and status = 'open'`;
        await tx`delete from pipeline_stages where id = ${o.id}`;
      }
      await log(tx, ctx, "settings.pipeline", "pipeline", v.id, v);
    });
    await refresh(ctx);
    return { ok: true, message: "Pipeline saved" };
  } catch (e) { return fail(e); }
}

const money = z.string().trim().transform((v) => Number(v.replace(/[$,\s]/g, "") || 0)).refine((n) => Number.isFinite(n) && n >= 0 && n < 10_000_000, "Enter a value like 4500");
const person = async (tx: Tx, loc: string, id: string) => { if (id && !(await tx`select 1 from ghl_users where location_id = ${loc} and ghl_id = ${id}`).length) throw new FlowError("That team member is not in this location."); };

const newDealSchema = z.object({ contactId: z.string({ message: "Pick a customer" }).uuid("Pick a customer"), stageId: uuid, value: money, owner: z.string().max(80) });
export async function addDeal(input: z.input<typeof newDealSchema>): Promise<Result> {
  try {
    const ctx = await requireAction("pipeline.edit");
    const v = newDealSchema.parse(input), loc = ctx.location.id;
    await withSystem(async (tx) => {
      await owned(tx, ctx);
      await lockDeals(tx, loc);
      await person(tx, loc, v.owner);
      if (!(await tx`select 1 from contacts where id = ${v.contactId} and location_id = ${loc}`).length) throw new FlowError("Customer not found.");
      if (!(await tx`select 1 from pipeline_stages where id = ${v.stageId} and location_id = ${loc}`).length) throw new FlowError("Pick a stage.");
      if ((await tx`select 1 from opportunities where contact_id = ${v.contactId} and location_id = ${loc} and status = 'open'`).length) throw new FlowError("This customer already has an open deal.");
      const id = await createDeal(tx, loc, { contactId: v.contactId, stageId: v.stageId, value: v.value, owner: v.owner || null, actor: ctx.userId });
      await log(tx, ctx, "opportunity.create", "opportunity", id, v);
    });
    await refresh(ctx);
    return { ok: true, message: "Deal added" };
  } catch (e) { return fail(e); }
}

const editDealSchema = z.object({ id: uuid, value: money, owner: z.string().max(80) });
export async function editDeal(input: z.input<typeof editDealSchema>): Promise<Result> {
  try {
    const ctx = await requireAction("pipeline.edit");
    const v = editDealSchema.parse(input), loc = ctx.location.id;
    await withUser(ctx.userId, async (tx) => {
      await owned(tx, ctx);
      await person(tx, loc, v.owner);
      const r = await tx`update opportunities set monetary_value = ${v.value}, assigned_ghl_user_id = ${v.owner || null} where id = ${v.id} and location_id = ${loc} returning id`;
      if (!r.length) throw new FlowError("Deal not found.");
      await audit(tx, ctx, "opportunity.edit", "opportunity", v.id, v);
    });
    await refresh(ctx);
    return { ok: true, message: "Deal saved" };
  } catch (e) { return fail(e); }
}

/** Closes a deal as lost, or brings a won or lost one back to the stage it was in. */
export async function closeDeal(id: string, reason: string): Promise<Result> {
  try {
    const ctx = await requireAction("pipeline.edit");
    const v = z.object({ id: uuid, reason: z.string().trim().min(1, "Say why it was lost").max(200) }).parse({ id, reason }), loc = ctx.location.id;
    await withSystem(async (tx) => {
      await owned(tx, ctx);
      const [o] = await tx<{ stage_id: string | null; pipeline_id: string | null }[]>`select stage_id, pipeline_id from opportunities where id = ${v.id} and location_id = ${loc} and status = 'open' for update`;
      if (!o) throw new FlowError("This deal is already closed.");
      const [lost] = await tx<{ id: string }[]>`select id from pipeline_stages where pipeline_id = ${o.pipeline_id} and steady_stage = 'closed_lost' order by position limit 1`;
      const to = lost?.id ?? o.stage_id;
      await tx`update opportunities set status = 'lost', lost_reason = ${v.reason}, stage_id = ${to}, won_at = null, stage_entered_at = now() where id = ${v.id}`;
      await tx`insert into opportunity_stage_history (opportunity_id, location_id, from_stage_id, to_stage_id, from_status, to_status, changed_by, source) values (${v.id}, ${loc}, ${o.stage_id}, ${to}, 'open', 'lost', ${ctx.userId}, 'steady_os')`;
      await log(tx, ctx, "opportunity.lost", "opportunity", v.id, { reason: v.reason });
    });
    await refresh(ctx);
    return { ok: true, message: "Marked as lost" };
  } catch (e) { return fail(e); }
}
export async function reopenDeal(id: string): Promise<Result> {
  try {
    const ctx = await requireAction("pipeline.edit");
    const did = uuid.parse(id), loc = ctx.location.id;
    await withSystem(async (tx) => {
      await owned(tx, ctx);
      await lockDeals(tx, loc);
      const [o] = await tx<{ stage_id: string | null; status: string; contact_id: string | null }[]>`select stage_id, status, contact_id from opportunities where id = ${did} and location_id = ${loc} and status <> 'open' for update`;
      if (!o) throw new FlowError("This deal is already open.");
      if (o.contact_id && (await tx`select 1 from opportunities where contact_id = ${o.contact_id} and location_id = ${loc} and status = 'open'`).length) throw new FlowError("This customer already has another open deal.");
      const open = tx`coalesce(s.steady_stage::text, '') not in ('closed_won', 'closed_lost')`;
      const main = await mainPipeline(tx, loc);
      // The last open stage it was in, or else the first one.
      const [s] = await tx<{ id: string; pipeline_id: string }[]>`select id, pipeline_id from (
          select s.id, s.pipeline_id, 0 as pick, -extract(epoch from h.changed_at) as rank from opportunity_stage_history h join pipeline_stages s on s.id = h.to_stage_id where h.opportunity_id = ${did} and ${open}
          union all select s.id, s.pipeline_id, 1, s.position from pipeline_stages s where s.pipeline_id = ${main} and ${open}) x order by pick, rank limit 1`;
      if (!s) throw new FlowError("Add a stage for open deals first.");
      await tx`update opportunities set status = 'open', lost_reason = null, won_at = null, stage_id = ${s.id}, pipeline_id = ${s.pipeline_id}, stage_entered_at = now() where id = ${did}`;
      await tx`insert into opportunity_stage_history (opportunity_id, location_id, from_stage_id, to_stage_id, from_status, to_status, changed_by, source) values (${did}, ${loc}, ${o.stage_id}, ${s.id}, ${o.status}, 'open', ${ctx.userId}, 'steady_os')`;
      await log(tx, ctx, "opportunity.reopen", "opportunity", did, {});
    });
    await refresh(ctx);
    return { ok: true, message: "Deal is open again" };
  } catch (e) { return fail(e); }
}

// ---------------------------------------------------------------- team list
const memberSchema = z.object({ id: z.string().max(80).nullable(), name: z.string().trim().min(1, "Enter a name").max(80), email: z.union([z.literal(""), z.string().trim().toLowerCase().email("Enter a valid email").max(200)]) });
/** Adds or renames someone work can be assigned to. This does not give them a sign-in. */
export async function saveMember(input: z.input<typeof memberSchema>): Promise<Result> {
  try {
    const ctx = await requireAction("settings.manage");
    const v = memberSchema.parse(input), loc = ctx.location.id;
    await withSystem(async (tx) => {
      const same = await tx`select 1 from ghl_users where location_id = ${loc} and active and ghl_id is distinct from ${v.id} and (lower(name) = lower(${v.name}) or (${v.email} <> '' and email = ${v.email}))`;
      if (same.length) throw new FlowError("Someone with that name or email is already on the list.");
      const row = { name: v.name, email: v.email || null };
      const id = v.id ?? `own_${randomBytes(9).toString("base64url")}`;
      // Linking to their sign-in lets the Today page show them their own work.
      const profile = tx`(select p.id from profiles p join memberships m on m.profile_id = p.id and m.active where p.email = ${row.email} and m.organization_id = ${ctx.location.organizationId} limit 1)`;
      if (v.id) {
        const r = await tx`update ghl_users set name = ${row.name}, email = ${row.email}, profile_id = ${profile} where location_id = ${loc} and ghl_id = ${v.id} and ghl_id like 'own\\_%' returning id`;
        if (!r.length) throw new FlowError("This person comes from GoHighLevel. Change their name there.");
      } else await tx`insert into ghl_users (location_id, ghl_id, name, email, profile_id) values (${loc}, ${id}, ${row.name}, ${row.email}, ${profile})`;
      await log(tx, ctx, v.id ? "team.update" : "team.add", "team_member", id, row);
    });
    await refresh(ctx);
    return { ok: true, message: v.id ? "Saved" : `${v.name} is on the team list` };
  } catch (e) { return fail(e); }
}
export async function setMemberActive(id: string, active: boolean): Promise<Result> {
  try {
    const ctx = await requireAction("settings.manage");
    const v = z.object({ id: z.string().max(80), active: z.boolean() }).parse({ id, active });
    await withSystem(async (tx) => {
      const r = await tx`update ghl_users set active = ${v.active} where location_id = ${ctx.location.id} and ghl_id = ${v.id} returning id`;
      if (!r.length) throw new FlowError("Team member not found.");
      await log(tx, ctx, "team.active", "team_member", v.id, { active: v.active });
    });
    await refresh(ctx);
    return { ok: true, message: v.active ? "Back on the list" : "Taken off the list. Their past work keeps their name." };
  } catch (e) { return fail(e); }
}
