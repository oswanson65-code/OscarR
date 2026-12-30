import "server-only";
/** Changes made here that belong in Flyra. People's own actions wait for Flyra's answer; the rest goes through the queue. */
import { withSystem, type Tx } from "@/lib/db";
import { FlowError } from "@/lib/backoffice/flow";
import { flyraFor, FlyraError, flyraOn } from "@/lib/flyra/client";
import { enqueue } from "@/lib/jobs/queue";
import { SendError } from "@/lib/messaging/send";

type Any = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const some = <T>(v: T | null | undefined | "") => (v === null || v === "" ? undefined : v);
const data = (r: Any | undefined): Any => r?.data ?? r ?? {};

/** For actions with a person waiting: a problem at Flyra becomes a message on screen and nothing is saved here. */
async function live<T>(locationId: string, fn: (c: Awaited<ReturnType<typeof flyraFor>>["client"]) => Promise<T>): Promise<T> {
  try { return await fn((await flyraFor(locationId)).client); }
  catch (e) { throw e instanceof FlyraError ? new FlowError(e.unconfirmed ? e.message : `${e.message} Nothing was changed.`) : e; }
}

export type JobChange = { title?: string; status?: string; notes?: string; scheduled_start?: string | null; scheduled_end?: string | null; price?: number };
export const changeJob = (locationId: string, flyraId: string, change: JobChange) =>
  live(locationId, (c) => c.request("PATCH", `/jobs/${encodeURIComponent(flyraId)}`, { body: change, live: true }));

type NewJob = { contactId: string; title: string; start: Date | null; end: Date | null; notes: string; total: number };
async function jobBody(tx: Tx, j: NewJob) {
  const [c] = await tx<Any[]>`select first_name, last_name, email::text, phone, flyra_customer_id from contacts where id = ${j.contactId}`;
  if (!c || (!c.first_name && !c.last_name) || (!c.email && !c.phone)) throw new FlowError("Add the customer's name and a phone number or email first, so the job can be booked.");
  return {
    customer: { first_name: some(c.first_name ?? c.last_name), last_name: some(c.first_name ? c.last_name : null), email: some(c.email), mobile_phone: some(c.phone) },
    service: j.title, scheduled_start: j.start?.toISOString(), scheduled_end: j.end?.toISOString(), notes: some(j.notes), price: j.total > 0 ? j.total : undefined,
  };
}
/** Books the job in Flyra and returns its id there. A lost answer is never repeated, so a customer is not booked twice. */
export async function createJob(tx: Tx, locationId: string, j: NewJob): Promise<string> {
  const body = await jobBody(tx, j);
  const r = data(await live(locationId, (c) => c.request<Any>("POST", "/jobs", { body, once: "booking this job", live: true })));
  const id = r.job_id ?? r.id;
  if (!id) throw new FlowError("Flyra did not confirm booking this job. Check there before trying again.");
  await linkCustomer(tx, locationId, j.contactId, r.customer_id);
  return String(id);
}

const linkCustomer = (tx: Tx, locationId: string, contactId: string, customerId: unknown) => customerId ? tx`update contacts set flyra_customer_id = ${String(customerId)} where id = ${contactId} and flyra_customer_id is null
  and not exists (select 1 from contacts where location_id = ${locationId} and flyra_customer_id = ${String(customerId)})` : null;

/** Ties our copy of a job to the one just made in Flyra. A refresh may have brought that one in already. */
export async function linkJob(tx: Tx, locationId: string, jobId: string, flyraId: string) {
  await tx`delete from work_orders where location_id = ${locationId} and flyra_id = ${flyraId} and id <> ${jobId}`;
  await tx`update work_orders set flyra_id = ${flyraId}, flyra_pushed_at = now(), flyra_seen_at = now() where id = ${jobId}`;
}

/** Queues a lead typed in here. The refresh then brings back its place in Flyra's pipeline. */
export async function queueLead(tx: Tx, locationId: string, contactId: string) {
  if (await flyraOn(tx, locationId)) await enqueue("flyra.push.lead", { contactId }, { locationId, idempotencyKey: `flyra.lead:${contactId}`, tx });
}
export async function pushLead(contactId: string) {
  const [c] = await withSystem((tx) => tx<Any[]>`select id, location_id, first_name, last_name, email::text, phone, postal_code, source, customer_concerns from contacts where id = ${contactId} and flyra_lead_id is null and flyra_customer_id is null`);
  if (!c) return;
  const { client } = await flyraFor(c.location_id);
  const r = await client.request<Any>("POST", "/leads", { body: { first_name: some(c.first_name), last_name: some(c.last_name), email: some(c.email), phone: some(c.phone), postal_code: some(c.postal_code), source: some(c.source), notes: some(c.customer_concerns), external_lead_id: c.id } })
    .catch((e) => { if (e instanceof FlyraError && e.status === 409 && e.body.duplicate_lead_id) return { id: e.body.duplicate_lead_id } as Any; throw e; });
  const id = data(r).id ?? data(r).lead_id;
  if (id) await withSystem((tx) => tx`update contacts set flyra_lead_id = ${String(id)} where id = ${c.id} and not exists (select 1 from contacts where location_id = ${c.location_id} and flyra_lead_id = ${String(id)})`);
}

/** Tells Flyra about a deal that moved here. Its stage only means something there when the deal sits in Flyra's own pipeline. */
export async function queueDeal(tx: Tx, locationId: string, opportunityId: string) {
  const [o] = await tx`select 1 from opportunities where id = ${opportunityId} and location_id = ${locationId} and flyra_id is not null`;
  if (!o || !(await flyraOn(tx, locationId))) return;
  await enqueue("flyra.push.deal", { opportunityId }, { locationId, tx });
}
export async function pushDeal(opportunityId: string) {
  const [o] = await withSystem((tx) => tx<Any[]>`select o.location_id, o.flyra_id, o.status, case when p.ghl_id like 'flyra:%' then s.ghl_id end as stage from opportunities o
    left join pipelines p on p.id = o.pipeline_id left join pipeline_stages s on s.id = o.stage_id where o.id = ${opportunityId} and o.flyra_id is not null`);
  if (!o) return;
  const { client } = await flyraFor(o.location_id);
  await client.request("PATCH", `/leads/${encodeURIComponent(o.flyra_id)}`, { body: { stage: some(o.stage), status: o.status === "abandoned" ? "lost" : o.status } });
  await withSystem((tx) => tx`update opportunities set flyra_pushed_at = now(), sync_state = case when ghl_id is null then 'synced' else sync_state end where id = ${opportunityId}`);
}

/** Sends a text from the company's Flyra number. The key makes a repeat harmless. */
export async function sendText(locationId: string, m: { id: string; phone: string | null; body: string }): Promise<{ id: string }> {
  if (!m.phone) throw new SendError("This contact has no phone number.", false);
  const { client } = await flyraFor(locationId);
  try {
    const r = data(await client.request<Any>("POST", "/messages", { body: { to_phone: m.phone, body: m.body, idempotency_key: m.id } }));
    return { id: String(r.thread_message_id ?? r.message_id ?? `own_${m.id}`) };
  } catch (e) {
    if (!(e instanceof FlyraError)) throw e;
    throw new SendError(e.message, e.retryable, { optedOut: /opt(ed)?[ _-]?out|unsubscrib/i.test(`${e.code} ${e.body.error ?? ""}`) });
  }
}
