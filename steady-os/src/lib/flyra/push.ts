import "server-only";
/** Changes made here that belong in Flyra. People's own actions wait for Flyra's answer; the rest goes through the queue. */
import { randomUUID } from "node:crypto";
import { withSystem, type Tx } from "@/lib/db";
import { FlowError } from "@/lib/backoffice/flow";
import { flyraFor, FlyraError, flyraOn } from "@/lib/flyra/client";
import { rawId } from "@/lib/flyra/map";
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

type Client = Awaited<ReturnType<typeof flyraFor>>["client"];
const act = async (c: Client, name: string, body: Any, once?: string): Promise<Any> => data(await c.request<Any>("POST", `/actions/flyra_${name}`, { body, live: true, once }));

/** The steps Flyra moves a job through. It refuses to skip some, so a refused jump is walked one step at a time. */
const STEPS = ["scheduled", "on_the_way", "arrival", "in_progress", "completed"];
export const setStatus = (locationId: string, flyraId: string, from: string, to: string) => live(locationId, async (c) => {
  // This way of changing it is the one that also runs Flyra's own invoice, review request and cancellation message.
  const go = (status: string) => act(c, "transition_job_status", { job_id: flyraId, status, request_id: randomUUID() });
  try { return await go(to); } catch (e) {
    const steps = STEPS.slice(Math.max(STEPS.indexOf(from), 0) + 1, STEPS.indexOf(to) + 1);
    if (!(e instanceof FlyraError) || ![400, 409, 422].includes(e.status) || steps.length < 2) throw e;
    for (const s of steps) await go(s);
  }
});

/** A payment already received, saved on the Flyra invoice. The same key never counts twice, so a retry is safe. */
export const payInvoice = (locationId: string, flyraId: string, p: { amount: number; method: string; reference: string; key: string }) => live(locationId, (c) =>
  c.request("POST", `/invoices/${encodeURIComponent(flyraId)}/record-payment`, { live: true, body: { amount_cents: Math.round(p.amount * 100), payment_method: p.method, idempotency_key: p.key, external_reference: p.reference || undefined } }));

export type JobEdit = { title?: string; notes?: string; price?: number; time?: { start: Date | null; end: Date | null }; crew?: { off: string | null; on: string | null }; tell: boolean };
export const editJob = (locationId: string, flyraId: string, e: JobEdit) => live(locationId, async (c) => {
  const words = { ...(e.title !== undefined && { title: e.title }), ...(e.notes !== undefined && { notes: e.notes }), ...(e.price !== undefined && { price: e.price }) };
  // Price and time go separately: Flyra refuses both at once when the customer is being told.
  if (Object.keys(words).length) await act(c, "update_job", { job_id: flyraId, ...words });
  if (e.crew?.off) await act(c, "job_unassign_employee", { job_id: flyraId, employee_id: e.crew.off, role: "dispatcher" });
  if (e.crew?.on) await act(c, "job_assign_employee", { job_id: flyraId, employee_id: e.crew.on, role: "dispatcher" });
  if (e.time) await act(c, "update_job", { job_id: flyraId, scheduled_start: e.time.start?.toISOString() ?? null, scheduled_end: e.time.end?.toISOString() ?? null, notify_customer: e.tell });
});

/** The person's id in Flyra. Someone who isn't on its team list can't be put on its jobs. */
export async function employeeId(tx: Tx, locationId: string, person: string | null): Promise<string | null> {
  if (!person) return null;
  const [u] = await tx<{ flyra_id: string | null; name: string | null }[]>`select flyra_id, name from ghl_users where location_id = ${locationId} and ghl_id = ${person}`;
  if (!u?.flyra_id) throw new FlowError(`${u?.name ?? "This person"} isn't on the team list in Flyra yet. Add them there first, or pick someone else.`);
  return u.flyra_id;
}

export type NewJob = { contactId: string; title: string; start: Date; end: Date; notes: string; total: number; person: string | null; tell: boolean };
/** Books the job in Flyra and returns its id there. A lost answer is never repeated, so nobody is booked twice. */
export async function createJob(tx: Tx, locationId: string, j: NewJob): Promise<string> {
  const [c] = await tx<Any[]>`select first_name, last_name, email::text, phone, flyra_customer_id from contacts where id = ${j.contactId}`;
  if (!c?.flyra_customer_id && ((!c?.first_name && !c?.last_name) || (!c.email && !c.phone))) throw new FlowError("Add the customer's name and a phone number or email first, so the job can be booked.");
  const person = await employeeId(tx, locationId, j.person);
  const r = await live(locationId, (f) => act(f, "create_job", {
    ...(c.flyra_customer_id ? { customer_id: c.flyra_customer_id } : { customer: { first_name: some(c.first_name ?? c.last_name), last_name: some(c.first_name ? c.last_name : null), email: some(c.email), mobile_phone: some(c.phone) } }),
    service: j.title, scheduled_start: j.start.toISOString(), scheduled_end: j.end.toISOString(), notes: some(j.notes), price: j.total > 0 ? j.total : undefined,
    dispatched_employee_ids: person ? [person] : undefined, send_confirmation: j.tell,
  }, "booking this job"));
  const id = rawId(r.job_id ?? r.job?.job_id ?? r.job?.id ?? r.id), customer = rawId(r.customer_id ?? r.job?.customer_id);
  if (!id) throw new FlowError("The job is booked in Flyra. It shows up here in a few minutes, so please don't add it again.");
  if (customer) await withSystem((sys) => sys`update contacts set flyra_customer_id = ${customer} where id = ${j.contactId} and flyra_customer_id is null
    and not exists (select 1 from contacts where location_id = ${locationId} and flyra_customer_id = ${customer})`);
  // A refresh may have brought the new job in already.
  await withSystem((sys) => sys`delete from work_orders where location_id = ${locationId} and flyra_id = ${id}`);
  return id;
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
  const id = rawId(data(r).id ?? data(r).lead_id);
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
    const id = rawId(r.thread_message_id ?? r.message_id);
    return { id: id ? `msg_${id}` : `own_${m.id}` };
  } catch (e) {
    if (!(e instanceof FlyraError)) throw e;
    throw new SendError(e.message, e.retryable, { optedOut: /opt(ed)?[ _-]?out|unsubscrib/i.test(`${e.code} ${e.body.error ?? ""}`) });
  }
}
