import "server-only";
import { loadCompany } from "@/lib/company/load";
import { randomBytes } from "node:crypto";
import { withSystem, type Tx } from "@/lib/db";
import { env } from "@/lib/env";
import { enqueue } from "@/lib/jobs/queue";
import { queueDeal } from "@/lib/flyra/push";
import { createDeal, lockDeals, ownsPipeline } from "@/lib/own/pipeline";
import { loadSettings } from "@/lib/backoffice/settings";
import { leadOption, newChecklist, roundMoney, totals, type EstimateOption, type Line } from "@/lib/backoffice/types";

/**
 * The hand-offs that make the back office run itself: approved estimate -> job (and deposit invoice) -> finished
 * job -> invoice -> paid. These run as the system, so callers check who is asking first. Each step locks the
 * record it starts from and is safe to repeat.
 */
export class FlowError extends Error {}

type Any = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

export const newToken = () => randomBytes(24).toString("base64url");
export const publicUrl = (kind: "e" | "i" | "b" | "u", token: string) => `${env().APP_URL.replace(/\/$/, "")}/${kind}/${token}`;
export const nextNumber = async (tx: Tx, locationId: string, kind: "estimate" | "job" | "invoice") =>
  (await tx<{ n: number }[]>`select next_document_number(${locationId}, ${kind}) as n`)[0].n;

export async function localToday(tx: Tx, locationId: string, now = new Date()): Promise<string> {
  return (await tx<{ d: string }[]>`select to_char(${now}::timestamptz at time zone timezone, 'YYYY-MM-DD') as d from locations where id = ${locationId}`)[0].d;
}

async function audit(tx: Tx, locationId: string, actor: string | null, action: string, entity: string, id: string, after: unknown) {
  await tx`insert into audit_log (organization_id, location_id, actor_id, actor_kind, action, entity, entity_id, after)
    select organization_id, id, ${actor}, ${actor ? "user" : "system"}, ${action}, ${entity}, ${id}, ${tx.json(after as never)} from locations where id = ${locationId}`;
}

/** Tells everyone at the location who can act on it. */
export async function notifyTeam(tx: Tx, locationId: string, permission: string, kind: string, title: string, body: string, link: string) {
  await tx`insert into notifications (profile_id, location_id, kind, title, body, link)
    select distinct m.profile_id, ${locationId}::uuid, ${kind}, ${title}, ${body}, ${link}
    from memberships m join locations l on l.organization_id = m.organization_id
    join role_permissions rp on rp.role = m.role and rp.permission = ${permission}
    where l.id = ${locationId} and m.active and (m.location_id is null or m.location_id = l.id)`;
}

/**
 * Moves the customer's open deal forward in the pipeline, and in GoHighLevel, when a document says it moved.
 * Never moves a deal backwards. With no open deal it makes one if the pipeline is kept here, and otherwise does nothing.
 */
export async function advanceDeal(tx: Tx, locationId: string, contactId: string | null, to: "water_test_booked" | "estimate_sent" | "closed_won", value: number | null) {
  if (!contactId) return;
  const own = await ownsPipeline(tx, locationId);
  if (own) await lockDeals(tx, locationId);
  const [o] = await tx<Any[]>`
    select o.id, o.stage_id, o.status, o.ghl_id, s.position, l.is_demo, t.id as to_id, t.position as to_position
    from opportunities o join locations l on l.id = o.location_id
    left join pipeline_stages s on s.id = o.stage_id
    left join lateral (select id, position from pipeline_stages x where x.pipeline_id = o.pipeline_id and x.steady_stage = ${to} order by position limit 1) t on true
    where o.contact_id = ${contactId} and o.location_id = ${locationId} and o.status = 'open'
    order by o.updated_at desc limit 1 for update of o`;
  if (!o) {
    // Someone who bought lately is still the same sale, not a new one.
    const [recent] = await tx`select 1 from opportunities where contact_id = ${contactId} and location_id = ${locationId} and status = 'won' and won_at > now() - interval '60 days' limit 1`;
    if (own && !recent) await createDeal(tx, locationId, { contactId, to, value });
    return;
  }
  const push = o.ghl_id && !o.is_demo && !own;
  const won = to === "closed_won";
  const stage = o.to_id && (o.position === null || o.to_position > o.position) ? o.to_id : o.stage_id;
  await tx`update opportunities set stage_id = ${stage}, status = ${won ? "won" : "open"}, monetary_value = coalesce(${value}::numeric, monetary_value),
    stage_entered_at = case when ${stage}::uuid is distinct from stage_id then now() else stage_entered_at end,
    won_at = case when ${won} then now() else won_at end, sync_state = ${push ? "pending_push" : "local_only"} where id = ${o.id}`;
  if (stage !== o.stage_id || won) {
    await tx`insert into opportunity_stage_history (opportunity_id, location_id, from_stage_id, to_stage_id, from_status, to_status, source)
      values (${o.id}, ${locationId}, ${o.stage_id}, ${stage}, ${o.status}, ${won ? "won" : "open"}, 'steady_os')`;
  }
  if (push) await enqueue("ghl.push.opportunity", { opportunityId: o.id }, { locationId, tx });
  await queueDeal(tx, locationId, o.id);
}

/** Books the job for an approved estimate. Repeating it returns the job that already exists. */
export async function createJobFromEstimate(tx: Tx, estimateId: string, actor: string | null): Promise<string> {
  const [e] = await tx<Any[]>`select e.*, e.tax_rate::float as tax, concat_ws(', ', c.address1, c.city, c.state, c.postal_code) as address
    from estimates e left join contacts c on c.id = e.contact_id where e.id = ${estimateId} for update of e`;
  if (!e) throw new FlowError("Estimate not found.");
  if (e.status !== "accepted") throw new FlowError("The customer has not approved this estimate yet.");
  const [old] = await tx<{ id: string }[]>`select id from work_orders where estimate_id = ${estimateId}`;
  if (old) return old.id;
  const opt = (e.options as EstimateOption[]).find((o) => o.id === e.accepted_option_id) ?? leadOption(e.options);
  const [job] = await tx<{ id: string }[]>`
    insert into work_orders (location_id, number, contact_id, estimate_id, kind, title, salesperson_ghl_user_id, address, checklist, lines, discount, tax_rate, total, created_by)
    values (${e.location_id}, ${await nextNumber(tx, e.location_id, "job")}, ${e.contact_id}, ${e.id}, 'installation', ${e.title}, ${e.salesperson_ghl_user_id},
      ${e.address || null}, ${tx.json(newChecklist("installation", (await loadCompany(tx, e.location_id)).template))}, ${tx.json(opt.lines)}, ${opt.discount}, ${e.tax}, ${totals(opt.lines, opt.discount, e.tax).total}, ${actor})
    returning id`;
  await audit(tx, e.location_id, actor, "job.create", "work_order", job.id, { estimateId });
  return job.id;
}

export type NewInvoice = {
  locationId: string; contactId: string | null; kind: "job" | "deposit" | "plan" | "other"; title: string; lines: Line[]; discount?: number; taxRate?: number; credit?: number;
  estimateId?: string | null; workOrderId?: string | null; planId?: string | null; periodOn?: string | null; dueOn: string; actor: string | null;
};

export async function insertInvoice(tx: Tx, i: NewInvoice): Promise<string> {
  const t = totals(i.lines, i.discount ?? 0, i.taxRate ?? 0);
  const credit = Math.min(i.credit ?? 0, t.total);
  const total = roundMoney(t.total - credit);
  const [row] = await tx<{ id: string }[]>`
    insert into invoices (location_id, number, contact_id, kind, estimate_id, work_order_id, plan_id, period_on, title, lines, discount, tax_rate, tax, credit, total, due_on, public_token, created_by, status, paid_at)
    values (${i.locationId}, ${await nextNumber(tx, i.locationId, "invoice")}, ${i.contactId}, ${i.kind}, ${i.estimateId ?? null}, ${i.workOrderId ?? null}, ${i.planId ?? null}, ${i.periodOn ?? null},
      ${i.title}, ${tx.json(i.lines)}, ${t.discount}, ${i.taxRate ?? 0}, ${t.tax}, ${credit}, ${total}, ${i.dueOn}, ${newToken()}, ${i.actor}, ${total === 0 ? "paid" : "draft"}, ${total === 0 ? new Date() : null})
    returning id`;
  await audit(tx, i.locationId, i.actor, "invoice.create", "invoice", row.id, { kind: i.kind, total });
  return row.id;
}

const dueDate = async (tx: Tx, locationId: string, days: number, now = new Date()) => localToday(tx, locationId, new Date(now.getTime() + days * 86400_000));

/** Bills a job. Any deposit already invoiced for the same estimate is taken off. Returns the existing invoice if there is one. */
export async function invoiceJob(tx: Tx, jobId: string, actor: string | null): Promise<string | null> {
  const [j] = await tx<Any[]>`select *, tax_rate::float as tax, discount::float as disc, total::float as amount from work_orders where id = ${jobId} for update`;
  if (!j) throw new FlowError("Job not found.");
  const [old] = await tx<{ id: string }[]>`select id from invoices where work_order_id = ${jobId} and status <> 'void'`;
  if (old) return old.id;
  if (j.flyra_id) throw new FlowError("This job is billed in Flyra.");
  if ((j.lines as Line[]).length === 0 || j.amount === 0) return null; // nothing to charge, e.g. a visit a plan already covers
  const s = await loadSettings(tx, j.location_id);
  const [{ credit }] = await tx<{ credit: number }[]>`select coalesce(sum(total), 0)::float as credit from invoices
    where estimate_id = ${j.estimate_id} and kind = 'deposit' and status <> 'void'`;
  return insertInvoice(tx, {
    locationId: j.location_id, contactId: j.contact_id, kind: "job", title: j.title, lines: j.lines, discount: j.disc, taxRate: j.tax, credit,
    estimateId: j.estimate_id, workOrderId: j.id, dueOn: await dueDate(tx, j.location_id, s.invoiceDueDays), actor,
  });
}

/** Finishes a job and, when the location wants it, creates the invoice. */
export async function completeJob(tx: Tx, jobId: string, actor: string | null): Promise<{ invoiceId: string | null }> {
  const [j] = await tx<Any[]>`select id, location_id, status, title, number, flyra_id from work_orders where id = ${jobId} for update`;
  if (!j) throw new FlowError("Job not found.");
  if (j.status === "cancelled") throw new FlowError("This job was cancelled.");
  if (j.status !== "completed") {
    await tx`update work_orders set status = 'completed', completed_at = now() where id = ${jobId}`;
    await audit(tx, j.location_id, actor, "job.complete", "work_order", jobId, { number: j.number });
  }
  const s = await loadSettings(tx, j.location_id);
  // A Flyra job is billed in Flyra, so the customer never gets two bills.
  const invoiceId = s.autoInvoice && !j.flyra_id ? await invoiceJob(tx, jobId, actor) : null;
  if (invoiceId) await notifyTeam(tx, j.location_id, "billing.edit", "invoice", `Invoice ready: ${j.title}`, "The job is finished and its invoice is ready to send.", `/invoices/${invoiceId}`);
  return { invoiceId };
}

export async function recordPayment(tx: Tx, p: { invoiceId: string; amount: number; method: string; reference: string; actor: string | null }) {
  const [i] = await tx<Any[]>`select id, location_id, contact_id, status, number, total::float as total, amount_paid::float as paid from invoices where id = ${p.invoiceId} for update`;
  if (!i) throw new FlowError("Invoice not found.");
  if (i.status === "void") throw new FlowError("This invoice was voided.");
  const balance = roundMoney(i.total - i.paid);
  if (p.amount > balance) throw new FlowError(balance === 0 ? "This invoice is already paid." : `That is more than the ${balance.toLocaleString("en-US", { style: "currency", currency: "USD" })} still owed.`);
  await tx`insert into payments (location_id, invoice_id, contact_id, amount, method, reference, recorded_by)
    values (${i.location_id}, ${i.id}, ${i.contact_id}, ${p.amount}, ${p.method}, ${p.reference}, ${p.actor})`;
  const paid = p.amount === balance;
  await tx`update invoices set amount_paid = amount_paid + ${p.amount}, status = case when ${paid} then 'paid' else status end,
    paid_at = case when ${paid} then now() else null end where id = ${i.id}`;
  await audit(tx, i.location_id, p.actor, "payment.record", "invoice", i.id, { amount: p.amount, method: p.method });
  return { paid, left: roundMoney(balance - p.amount) };
}

/** What a customer sees when they open their estimate or invoice link. Marks the first open. */
export async function openPublicEstimate(token: string) {
  return withSystem(async (tx) => {
    const [e] = await tx<Any[]>`select e.id, e.number, e.title, e.message, e.terms, e.options, e.tax_rate::float as tax_rate, e.deposit_percent, e.status, e.expires_on::text, e.decided_at, e.accepted_option_id,
        e.signed_name, e.location_id, c.full_name, l.timezone, o.brand, o.is_home as home, coalesce(nullif(o.brand->>'displayName', ''), o.name) as company, (e.expires_on < (now() at time zone l.timezone)::date) as past
      from estimates e join locations l on l.id = e.location_id join organizations o on o.id = l.organization_id left join contacts c on c.id = e.contact_id
      where e.public_token = ${token} and e.status <> 'draft'`;
    if (!e) return null;
    if (e.status === "sent") await tx`update estimates set status = 'viewed', viewed_at = now() where id = ${e.id} and status = 'sent'`;
    if (e.past && (e.status === "sent" || e.status === "viewed")) e.status = "expired";
    return e;
  });
}

export async function openPublicInvoice(token: string) {
  return withSystem(async (tx) => {
    const [i] = await tx<Any[]>`select i.id, i.number, i.title, i.lines, i.discount::float as discount, i.tax::float as tax, i.credit::float as credit, i.total::float as total, i.amount_paid::float as amount_paid,
        i.status, i.due_on::text, i.paid_at, i.location_id, c.full_name, l.timezone, o.brand, o.is_home as home, coalesce(nullif(o.brand->>'displayName', ''), o.name) as company
      from invoices i join locations l on l.id = i.location_id join organizations o on o.id = l.organization_id left join contacts c on c.id = i.contact_id
      where i.public_token = ${token} and i.status not in ('draft', 'void')`;
    if (!i) return null;
    await tx`update invoices set viewed_at = now() where id = ${i.id} and viewed_at is null`;
    const s = await loadSettings(tx, i.location_id);
    return { ...i, paymentInstructions: s.paymentInstructions, paymentUrl: s.paymentUrl } as Any;
  });
}

/** The customer approves one option: records the signature, wins the deal, books the job and bills the deposit. */
export async function acceptEstimate(token: string, optionId: string, name: string, ip: string | null) {
  return withSystem(async (tx) => {
    const [e] = await tx<Any[]>`select e.*, e.tax_rate::float as tax, (e.expires_on < (now() at time zone l.timezone)::date) as past
      from estimates e join locations l on l.id = e.location_id where e.public_token = ${token} for update of e`;
    if (!e || e.status === "draft") throw new FlowError("This estimate is no longer available.");
    if (e.status === "accepted") throw new FlowError("This estimate was already approved. Thank you!");
    if (e.status === "declined") throw new FlowError("This estimate was declined. Contact us and we will send a new one.");
    if (e.status === "expired" || e.past) throw new FlowError("This estimate has expired. Contact us and we will send a new one.");
    const opt = (e.options as EstimateOption[]).find((o) => o.id === optionId);
    if (!opt) throw new FlowError("Pick one of the options.");
    const { total } = totals(opt.lines, opt.discount, e.tax);
    await tx`update estimates set status = 'accepted', decided_at = now(), accepted_option_id = ${opt.id}, signed_name = ${name}, signed_ip = ${ip}, total = ${total} where id = ${e.id}`;
    await audit(tx, e.location_id, null, "estimate.accept", "estimate", e.id, { option: opt.name, total, signedName: name });
    await advanceDeal(tx, e.location_id, e.contact_id, "closed_won", total);
    if (e.contact_id) await tx`update contacts set lifecycle = 'customer', lifecycle_source = 'manual', lifecycle_reason = null where id = ${e.contact_id} and lifecycle <> 'archived'`;
    const s = await loadSettings(tx, e.location_id);
    const deposit = roundMoney((total * e.deposit_percent) / 100);
    let depositToken: string | null = null;
    if (deposit > 0) {
      const id = await insertInvoice(tx, {
        locationId: e.location_id, contactId: e.contact_id, kind: "deposit", title: `Deposit: ${e.title}`, estimateId: e.id, dueOn: await localToday(tx, e.location_id), actor: null,
        lines: [{ name: `${e.deposit_percent}% deposit`, description: e.title, qty: 1, price: deposit, taxable: false }],
      });
      // The customer goes straight to it, so it counts as sent.
      [{ token: depositToken }] = await tx<{ token: string }[]>`update invoices set status = 'sent', sent_at = now() where id = ${id} returning public_token as token`;
    }
    const jobId = s.autoJob && (await loadCompany(tx, e.location_id)).features.jobs ? await createJobFromEstimate(tx, e.id, null) : null;
    await notifyTeam(tx, e.location_id, "billing.view", "estimate_accepted", `${name} approved estimate #${e.number}`,
      jobId ? "The job is waiting for a time on the schedule." : "Create the job when you are ready.", jobId ? `/jobs/${jobId}` : `/estimates/${e.id}`);
    return { locationId: e.location_id as string, depositToken };
  });
}

export async function declineEstimate(token: string, reason: string) {
  return withSystem(async (tx) => {
    const [e] = await tx<Any[]>`update estimates set status = 'declined', decided_at = now(), decline_reason = ${reason || null}
      where public_token = ${token} and status in ('sent', 'viewed') returning id, location_id, number`;
    if (!e) throw new FlowError("This estimate can no longer be changed.");
    await audit(tx, e.location_id, null, "estimate.decline", "estimate", e.id, { reason });
    await notifyTeam(tx, e.location_id, "billing.view", "estimate_declined", `Estimate #${e.number} was declined`, reason || "No reason given.", `/estimates/${e.id}`);
    return { locationId: e.location_id as string };
  });
}
