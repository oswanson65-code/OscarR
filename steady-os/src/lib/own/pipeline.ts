import "server-only";
import { loadCompany } from "@/lib/company/load";
import { say } from "@/lib/company/profile";
import { withSystem, type Tx } from "@/lib/db";
import type { SteadyStage } from "@/lib/ghl/mappers";

/** Deals kept in Steady CRM instead of GoHighLevel. Everything here does nothing while the pipeline still lives there. */
export const ownsPipeline = async (tx: Tx, locationId: string) => (await tx<{ own: boolean }[]>`select own_pipeline(${locationId}) as own`)[0].own;

const STARTER: [string, SteadyStage][] = [
  ["New lead", "new_lead"], ["Contacted", "contacted"], ["Water test booked", "water_test_booked"], ["Water test done", "water_test_completed"],
  ["Estimate sent", "estimate_sent"], ["Won", "closed_won"], ["Lost", "closed_lost"],
];

/** Held while deals are made, so the same person never gets two at once. */
export const lockDeals = (tx: Tx, locationId: string) => tx`select pg_advisory_xact_lock(hashtextextended(${"deals:" + locationId}, 0))`;

/** The pipeline new deals go into. Makes a simple one when the location has none. */
export async function mainPipeline(tx: Tx, locationId: string): Promise<string> {
  const [p] = await tx<{ id: string }[]>`select p.id from pipelines p where location_id = ${locationId} and exists (select 1 from pipeline_stages s where s.pipeline_id = p.id) order by is_default desc, name limit 1`;
  if (p) return p.id;
  const [n] = await tx<{ id: string }[]>`insert into pipelines (location_id, name, is_default, default_source) values (${locationId}, 'Sales', true, 'manual') returning id`;
  const c = await loadCompany(tx, locationId);
  for (const [i, [name, stage]] of STARTER.entries()) await tx`insert into pipeline_stages (pipeline_id, location_id, name, position, steady_stage) values (${n.id}, ${locationId}, ${say(name, c)}, ${i}, ${stage})`;
  return n.id;
}

export type NewDeal = { contactId: string; to?: SteadyStage; stageId?: string; value?: number | null; owner?: string | null; actor?: string | null };

/** Adds a deal to the main pipeline, or to the pipeline of a chosen stage. Callers check that the pipeline lives here. */
export async function createDeal(tx: Tx, locationId: string, d: NewDeal): Promise<string> {
  const main = d.stageId ? null : await mainPipeline(tx, locationId);
  const [s] = d.stageId
    ? await tx<{ id: string; pipeline_id: string; steady_stage: string | null }[]>`select id, pipeline_id, steady_stage::text from pipeline_stages where id = ${d.stageId} and location_id = ${locationId}`
    : await tx<{ id: string; pipeline_id: string; steady_stage: string | null }[]>`select id, pipeline_id, steady_stage::text from pipeline_stages where pipeline_id = ${main}
        order by (steady_stage::text = ${d.to ?? "new_lead"}) desc nulls last, position limit 1`;
  if (!s) throw new Error("No such stage");
  const status = d.to === "closed_won" || s.steady_stage === "closed_won" ? "won" : s.steady_stage === "closed_lost" ? "lost" : "open";
  const [o] = await tx<{ id: string }[]>`
    insert into opportunities (organization_id, location_id, contact_id, pipeline_id, stage_id, name, status, monetary_value, assigned_ghl_user_id, source, stage_entered_at, won_at, ghl_created_at, sync_state)
    select organization_id, location_id, id, ${s.pipeline_id}, ${s.id}, coalesce(full_name, phone, email::text, 'New deal'), ${status}, ${d.value ?? 0}, ${d.owner === undefined ? tx`assigned_ghl_user_id` : d.owner}, source, now(),
      ${status === "won" ? new Date() : null}, now(), 'local_only' from contacts where id = ${d.contactId} and location_id = ${locationId} returning id`;
  if (!o) throw new Error("No such contact");
  await tx`insert into opportunity_stage_history (opportunity_id, location_id, to_stage_id, to_status, changed_by, source) values (${o.id}, ${locationId}, ${s.id}, ${status}, ${d.actor ?? null}, 'steady_os')`;
  return o.id;
}

/** Gives every lead who came in since the pipeline moved here a deal, the way GoHighLevel's lead workflow did. */
export async function ensureDeals(locationId: string): Promise<number> {
  return withSystem(async (tx) => {
    if (!(await ownsPipeline(tx, locationId))) return 0;
    await lockDeals(tx, locationId);
    const rows = await tx<{ id: string }[]>`select c.id from contacts c join channel_settings s on s.location_id = c.location_id
      where c.location_id = ${locationId} and c.lifecycle = 'lead' and coalesce(c.ghl_created_at, c.created_at) >= s.pipeline_since
        and not exists (select 1 from opportunities o where o.contact_id = c.id) order by c.created_at limit 200`;
    for (const r of rows) await createDeal(tx, locationId, { contactId: r.id, to: "new_lead" });
    return rows.length;
  });
}
