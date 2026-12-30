"use server";
/**
 * Back office server actions. Every action checks the permission on the server, validates its input, only touches
 * records in the active location, and writes an audit entry. Plain edits run as the signed-in user (row-level
 * security applies); hand-offs that touch several modules run as the system after those checks.
 */
import { revalidatePath } from "next/cache";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { AuthzError, requireAction, type AppContext } from "@/lib/auth/context";
import { withSystem, withUser, type Tx } from "@/lib/db";
import { enqueueRecompute } from "@/lib/jobs/queue";
import { audit, fail, refresh, visitor, type Result } from "@/lib/backoffice/action";
import { loadReach } from "@/lib/followup/recommend";
import { fillTemplate } from "@/lib/followup/compliance";
import {
  acceptEstimate, advanceDeal, completeJob, createJobFromEstimate, declineEstimate, FlowError, insertInvoice, invoiceJob, localToday, newToken, nextNumber, publicUrl, recordPayment,
} from "@/lib/backoffice/flow";
import { flyraOn } from "@/lib/flyra/client";
import { createJob, editJob, employeeId, payInvoice, setStatus } from "@/lib/flyra/push";
import { queueMessage } from "@/lib/backoffice/run";
import { loadSettings } from "@/lib/backoffice/settings";
import { CATEGORIES, JOB_KINDS, leadOption, lineSchema, MESSAGE_KINDS, nextOccurrence, newChecklist, optionSchema, PAYMENT_METHODS, roundMoney, totals, usd, type Line } from "@/lib/backoffice/types";

const uuid = z.string().uuid();
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Pick a date");
const clock = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Pick a time");
const optionalUrl = z.string().trim().max(500).refine((v) => v === "" || (v.startsWith("https://") && URL.canParse(v)), "Links must start with https://");
const keys = <T extends object>(o: T) => Object.keys(o) as [keyof T & string, ...(keyof T & string)[]];

/** Contacts and team members must belong to the active location. */
async function checkRefs(tx: Tx, ctx: AppContext, contactId: string | null, ...people: (string | null | undefined)[]) {
  if (contactId) {
    const [c] = await tx`select 1 from contacts where id = ${contactId} and location_id = ${ctx.location.id}`;
    if (!c) throw new AuthzError("Customer not found.");
  }
  for (const p of people) {
    if (!p) continue;
    const [u] = await tx`select 1 from ghl_users where location_id = ${ctx.location.id} and ghl_id = ${p}`;
    if (!u) throw new AuthzError("That team member is not in this location.");
  }
}

export type ContactHit = { id: string; name: string; detail: string };
export async function findContacts(q: string): Promise<ContactHit[]> {
  const ctx = await requireAction("customers.view");
  const s = z.string().trim().max(80).parse(q);
  const like = `%${s.replace(/[%_\\]/g, (m) => "\\" + m)}%`;
  const rows = await withUser(ctx.userId, (tx) => tx<{ id: string; name: string; detail: string }[]>`
    select id, coalesce(full_name, email::text, phone, 'Unnamed contact') as name, concat_ws(' · ', phone, city) as detail from contacts
    where location_id = ${ctx.location.id} and lifecycle in ('lead', 'customer') and (full_name ilike ${like} or email::text ilike ${like} or phone ilike ${like})
    order by updated_at desc limit 8`);
  return [...rows];
}

// ---------------------------------------------------------------- price book
const itemSchema = z.object({
  id: uuid.nullable(), name: z.string().trim().min(1, "Name the item").max(160), description: z.string().trim().max(1000).default(""),
  category: z.enum(keys(CATEGORIES)), price: z.coerce.number({ message: "Enter a price" }).min(0).max(1_000_000),
  cost: z.union([z.literal("").transform(() => null), z.null(), z.coerce.number().min(0).max(1_000_000)]), taxable: z.boolean(), active: z.boolean().default(true),
});
export async function savePriceItem(input: z.input<typeof itemSchema>): Promise<Result> {
  try {
    const ctx = await requireAction("billing.edit");
    const v = itemSchema.parse(input);
    await withUser(ctx.userId, async (tx) => {
      const [r] = v.id
        ? await tx<{ id: string }[]>`update price_book_items set name = ${v.name}, description = ${v.description}, category = ${v.category}, price = ${v.price}, cost = ${v.cost}, taxable = ${v.taxable}, active = ${v.active}
            where id = ${v.id} and location_id = ${ctx.location.id} returning id`
        : await tx<{ id: string }[]>`insert into price_book_items (location_id, name, description, category, price, cost, taxable)
            values (${ctx.location.id}, ${v.name}, ${v.description}, ${v.category}, ${v.price}, ${v.cost}, ${v.taxable}) returning id`;
      if (!r) throw new AuthzError("Item not found.");
      await audit(tx, ctx, "price_book.save", "price_book_item", r.id, v);
    });
    revalidatePath("/price-book");
    return { ok: true, message: "Saved" };
  } catch (e) { return fail(e); }
}

// ---------------------------------------------------------------- estimates
const estimateSchema = z.object({
  id: uuid.nullable(), contactId: uuid.nullable().refine((v) => v !== null, "Choose a customer"), title: z.string().trim().min(1, "Give the estimate a title").max(160),
  message: z.string().trim().max(4000).default(""), depositPercent: z.coerce.number().int().min(0).max(100), expiresOn: day, salesperson: z.string().max(64).nullable(),
  options: z.array(optionSchema).min(1, "Add at least one option").max(4).refine((o) => new Set(o.map((x) => x.id)).size === o.length, "Each option must be separate"),
});
export async function saveEstimate(input: z.input<typeof estimateSchema>): Promise<Result> {
  try {
    const ctx = await requireAction("billing.edit");
    const v = estimateSchema.parse(input);
    const id = await withUser(ctx.userId, async (tx) => {
      await checkRefs(tx, ctx, v.contactId, v.salesperson);
      const s = await loadSettings(tx, ctx.location.id);
      const lead = leadOption(v.options);
      const total = totals(lead.lines, lead.discount, s.taxRate).total;
      if (v.id) {
        const [r] = await tx<{ id: string }[]>`update estimates set contact_id = ${v.contactId}, title = ${v.title}, message = ${v.message}, options = ${tx.json(v.options)}, tax_rate = ${s.taxRate},
            deposit_percent = ${v.depositPercent}, expires_on = ${v.expiresOn}, salesperson_ghl_user_id = ${v.salesperson}, total = ${total},
            status = case when status = 'expired' then 'draft' else status end
          where id = ${v.id} and location_id = ${ctx.location.id} and flyra_id is null and status not in ('accepted', 'declined') returning id`;
        if (!r) throw new AuthzError("This estimate was already decided, so it can't be changed. Make a new one instead.");
        await audit(tx, ctx, "estimate.update", "estimate", r.id, { total });
        return r.id;
      }
      const [r] = await tx<{ id: string }[]>`
        insert into estimates (location_id, number, contact_id, title, message, terms, options, tax_rate, deposit_percent, total, salesperson_ghl_user_id, public_token, expires_on, created_by)
        values (${ctx.location.id}, ${await nextNumber(tx, ctx.location.id, "estimate")}, ${v.contactId}, ${v.title}, ${v.message}, ${s.estimateTerms}, ${tx.json(v.options)}, ${s.taxRate},
          ${v.depositPercent}, ${total}, ${v.salesperson}, ${newToken()}, ${v.expiresOn}, ${ctx.userId}) returning id`;
      await audit(tx, ctx, "estimate.create", "estimate", r.id, { total });
      return r.id;
    });
    revalidatePath("/estimates");
    return { ok: true, message: "Estimate saved", href: `/estimates/${id}` };
  } catch (e) { return fail(e); }
}

// ---------------------------------------------------------------- sending
const sendSchema = z.object({ kind: z.enum(["estimate", "invoice"]), id: uuid, via: z.enum(["sms", "email", "link"]) });
const DOC = {
  estimate: { text: "Hi {first_name}, your estimate from {company} is ready. Look it over and approve it here: {link}", path: "e" },
  invoice: { text: "Hi {first_name}, here is invoice #{number} from {company} for {balance}: {link}", path: "i" },
} as const;

/** Sends an estimate or invoice to the customer, or marks it sent when the person shares the link themselves. */
export async function sendDocument(input: z.input<typeof sendSchema>): Promise<Result> {
  try {
    const ctx = await requireAction("billing.edit");
    const v = sendSchema.parse(input);
    if (v.via !== "link" && !ctx.permissions.has("conversations.reply")) throw new AuthzError("You can copy the link, but not message customers from here.");
    const message = await withSystem(async (tx) => {
      const [d] = v.kind === "estimate"
        ? await tx`select e.id, e.flyra_id, e.number, e.contact_id, e.public_token, e.status, e.total::float as total, 0::float as paid, (e.expires_on < (now() at time zone l.timezone)::date) as past from estimates e join locations l on l.id = e.location_id where e.id = ${v.id} and e.location_id = ${ctx.location.id} for update of e`
        : await tx`select id, flyra_id, number, contact_id, public_token, status, total::float as total, amount_paid::float as paid, false as past from invoices where id = ${v.id} and location_id = ${ctx.location.id} for update`;
      if (!d) throw new FlowError("Not found.");
      if (d.flyra_id) throw new FlowError(`This ${v.kind} was made in Flyra. Send it from there.`);
      if (["accepted", "declined", "expired", "paid", "void"].includes(d.status)) throw new FlowError(`This ${v.kind} is already ${d.status}.`);
      if (d.past) throw new FlowError("This estimate's expiry date has passed. Pick a later date first.");
      if (v.via !== "link") {
        const [c] = d.contact_id ? await tx`select first_name from contacts where id = ${d.contact_id}` : [];
        if (!c) throw new FlowError("This has no customer to send to.");
        const reach = (await loadReach(tx, [d.contact_id])).get(d.contact_id)!;
        if (reach.dnd || reach.consent.all === "revoked" || reach.consent[v.via] === "revoked") throw new FlowError("This customer has opted out of messages. Nothing was sent.");
        if (v.via === "sms" ? !reach.phone : !reach.email) throw new FlowError(v.via === "sms" ? "This customer has no phone number." : "This customer has no email address.");
        const company = ctx.organization.brand.displayName || ctx.organization.name;
        const body = fillTemplate(DOC[v.kind].text, { first_name: c.first_name ?? "there", company, number: String(d.number), balance: usd(d.total - d.paid), link: publicUrl(DOC[v.kind].path, d.public_token) });
        const now = new Date();
        await queueMessage(tx, { id: ctx.location.id, is_demo: ctx.location.isDemo }, { contactId: d.contact_id, channel: v.via, body, subject: v.via === "email" ? `Your ${v.kind} from ${company}` : undefined, sentBy: ctx.userId, sendAt: now, now });
      }
      if (v.kind === "estimate") {
        await tx`update estimates set status = case when status = 'draft' then 'sent' else status end, sent_at = coalesce(sent_at, now()) where id = ${d.id}`;
        await advanceDeal(tx, ctx.location.id, d.contact_id, "estimate_sent", d.total);
      } else await tx`update invoices set status = 'sent', sent_at = coalesce(sent_at, now()) where id = ${d.id}`;
      await tx`insert into audit_log (organization_id, location_id, actor_id, action, entity, entity_id, after)
        values (${ctx.location.organizationId}, ${ctx.location.id}, ${ctx.userId}, ${v.kind + ".send"}, ${v.kind}, ${d.id}, ${tx.json({ via: v.via })})`;
      return v.via === "link" ? "Link copied and marked as sent" : ctx.location.isDemo ? "Saved (demo location: not sent)" : "Sending";
    });
    await refresh(ctx);
    return { ok: true, message };
  } catch (e) { return fail(e); }
}

// ---------------------------------------------------------------- jobs
const jobSchema = z.object({
  id: uuid.nullable(), contactId: uuid.nullable().refine((v) => v !== null, "Choose a customer"), kind: z.enum(keys(JOB_KINDS)), title: z.string().trim().min(1, "Give the job a title").max(160),
  date: day.or(z.literal("")), time: clock.or(z.literal("")), hours: z.coerce.number().min(0.25).max(24), assignee: z.string().max(64).nullable(), address: z.string().trim().max(300).default(""),
  mustRead: z.string().trim().max(1000).default(""), notes: z.string().trim().max(5000).default(""), lines: z.array(lineSchema).max(40), discount: z.coerce.number().min(0).max(1_000_000), tell: z.boolean().default(false),
}).refine((v) => (v.date === "") === (v.time === ""), "Pick both a day and a time, or leave both empty");

const flyraOnFor = (locationId: string) => withSystem((tx) => flyraOn(tx, locationId));

export async function saveJob(input: z.input<typeof jobSchema>): Promise<Result> {
  try {
    const ctx = await requireAction("jobs.book");
    const v = jobSchema.parse(input);
    const seesPrices = ctx.permissions.has("billing.edit");
    const res = await withUser(ctx.userId, async (tx) => {
      await checkRefs(tx, ctx, v.contactId, v.assignee);
      const tz = ctx.location.timezone;
      const [t] = await tx<{ start: Date | null; stop: Date | null }[]>`with s as (select (nullif(${v.date}, '')::date + nullif(${v.time}, '')::time) at time zone ${tz} as start)
        select start, start + make_interval(mins => ${Math.round(v.hours * 60)}) as stop from s`;
      const { taxRate } = await loadSettings(tx, ctx.location.id);
      let id = v.id, total: number, flyraId: string | null = null;
      const notes = v.notes;
      if (id) {
        const [old] = await tx<{ status: string; tax: number; lines: Line[]; discount: number; total: number; invoiced: boolean; flyra_id: string | null; contact_id: string | null; title: string; notes: string; starts_at: Date | null; ends_at: Date | null; assigned: string | null }[]>`select status, flyra_id, contact_id, title, notes, starts_at, ends_at, assigned_ghl_user_id as assigned, tax_rate::float as tax, lines, discount::float as discount, total::float as total,
          exists (select 1 from invoices i where i.work_order_id = work_orders.id and i.status <> 'void') as invoiced from work_orders where id = ${id} and location_id = ${ctx.location.id} for update`;
        if (!old) throw new AuthzError("Job not found.");
        if (old.status === "completed" || old.status === "cancelled") throw new AuthzError(`This job is ${old.status}, so it can't be changed.`);
        // People who can't see prices can't change them either.
        const lines = seesPrices ? v.lines : old.lines, discount = seesPrices ? v.discount : old.discount;
        // A job from Flyra can have a price without lines here. That price stays until someone adds lines.
        total = old.flyra_id && lines.length === 0 ? old.total : totals(lines, discount, old.tax).total;
        flyraId = old.flyra_id;
        if (flyraId && old.contact_id && old.contact_id !== v.contactId) throw new AuthzError("This job is booked for another customer. Cancel it and book a new one instead.");
        if (old.invoiced && total !== old.total) throw new AuthzError("This job already has an invoice, so its prices can't change. Void the invoice first.");
        const status = !t.start ? (old.status === "in_progress" ? "in_progress" : "unscheduled") : old.status === "unscheduled" ? "scheduled" : old.status;
        await tx`update work_orders set contact_id = ${v.contactId}, kind = ${v.kind}, title = ${v.title}, starts_at = ${t.start}, ends_at = ${t.start ? t.stop : null}, assigned_ghl_user_id = ${v.assignee},
          address = ${v.address || null}, must_read = ${v.mustRead}, notes = ${v.notes}, lines = ${tx.json(lines)}, discount = ${discount}, total = ${total}, status = ${status} where id = ${id}`;
        if (flyraId) {
          const same = (a: Date | null, b: Date | null) => a?.getTime() === b?.getTime();
          const stop = t.start ? t.stop : null, moved = !same(t.start, old.starts_at) || !same(stop, old.ends_at);
          const change = {
            ...(v.title !== old.title && { title: v.title }), ...(notes !== old.notes && { notes }), ...(total !== old.total && { price: total }),
            ...(moved && { time: { start: t.start, end: stop } }),
            ...(old.assigned !== v.assignee && { crew: { off: await employeeId(tx, ctx.location.id, old.assigned), on: await employeeId(tx, ctx.location.id, v.assignee) } }),
          };
          // Last, so a refusal at Flyra undoes everything above.
          if (Object.keys(change).length) {
            await editJob(ctx.location.id, flyraId, { ...change, tell: v.tell });
            await tx`update work_orders set flyra_pushed_at = now() where id = ${id}`;
          }
        }
      } else {
        total = seesPrices ? totals(v.lines, v.discount, taxRate).total : 0;
        [{ id }] = await tx<{ id: string }[]>`
          insert into work_orders (location_id, number, contact_id, kind, title, status, starts_at, ends_at, assigned_ghl_user_id, address, must_read, notes, checklist, lines, discount, tax_rate, total, created_by)
          values (${ctx.location.id}, ${await nextNumber(tx, ctx.location.id, "job")}, ${v.contactId}, ${v.kind}, ${v.title}, ${t.start ? "scheduled" : "unscheduled"}, ${t.start}, ${t.start ? t.stop : null}, ${v.assignee},
            coalesce(nullif(${v.address}, ''), (select nullif(concat_ws(', ', address1, city, state, postal_code), '') from contacts where id = ${v.contactId})),
            ${v.mustRead}, ${v.notes}, ${tx.json(newChecklist(v.kind, ctx.company.template))}, ${tx.json(seesPrices ? v.lines : [])}, ${seesPrices ? v.discount : 0}, ${taxRate}, ${total}, ${ctx.userId}) returning id`;
      }
      // A job with a time is booked in Flyra too. One without a time waits here until it gets one.
      if (!flyraId && t.start && !ctx.location.isDemo && await flyraOnFor(ctx.location.id)) {
        flyraId = await createJob(tx, ctx.location.id, { contactId: v.contactId!, title: v.title, start: t.start, end: t.stop!, notes, total, person: v.assignee, tell: v.tell });
        await tx`update work_orders set flyra_id = ${flyraId}, flyra_pushed_at = now(), flyra_seen_at = now() where id = ${id!}`;
      }
      await audit(tx, ctx, v.id ? "job.update" : "job.create", "work_order", id!, { title: v.title, startsAt: t.start });
      // Double booking is allowed (two-person jobs happen), but never silently.
      const [clash] = v.assignee && t.start ? await tx<{ title: string }[]>`select title from work_orders where location_id = ${ctx.location.id} and id <> ${id} and assigned_ghl_user_id = ${v.assignee}
        and status in ('scheduled', 'on_the_way', 'in_progress') and starts_at < ${t.stop} and ends_at > ${t.start} limit 1` : [];
      return { id, clash: clash?.title };
    });
    await refresh(ctx);
    return { ok: true, message: res.clash ? `Saved. Heads up: they already have "${res.clash}" at that time.` : "Job saved", href: `/jobs/${res.id}` };
  } catch (e) { return fail(e); }
}

const DONE = new Set(["completed", "cancelled"]);

export async function setJobStatus(jobId: string, to: "on_the_way" | "in_progress" | "completed" | "cancelled"): Promise<Result> {
  try {
    const ctx = await requireAction("jobs.edit");
    const id = uuid.parse(jobId);
    z.enum(["on_the_way", "in_progress", "completed", "cancelled"]).parse(to);
    if (to === "cancelled" && !ctx.permissions.has("jobs.book")) throw new AuthzError("Ask the office to cancel this job.");
    // Read as the person, so a job they may not see can't be changed by its address.
    const [f] = await withUser(ctx.userId, (tx) => tx<{ flyra_id: string | null; status: string; starts_at: Date | null }[]>`select flyra_id, status, starts_at from work_orders where id = ${id} and location_id = ${ctx.location.id}`);
    if (!f) throw new FlowError("Job not found.");
    // Flyra first: if it refuses, nothing changes here either.
    if (f.flyra_id && f.status !== to && !DONE.has(f.status) && !(to === "on_the_way" && !f.starts_at)) {
      await setStatus(ctx.location.id, f.flyra_id, f.status, to);
      await withSystem((tx) => tx`update work_orders set flyra_pushed_at = now() where id = ${id}`);
    }
    const message = await withSystem(async (tx) => {
      const [j] = await tx`select status, starts_at from work_orders where id = ${id} and location_id = ${ctx.location.id} for update`;
      if (!j) throw new FlowError("Job not found.");
      if (to === "completed") {
        const r = await completeJob(tx, id, ctx.userId);
        return r.invoiceId ? "Job finished. The invoice is ready." : "Job finished";
      }
      if (j.status === "completed" || j.status === "cancelled") throw new FlowError(`This job is already ${j.status}.`);
      if (to === "on_the_way" && !j.starts_at) throw new FlowError("Give the job a time first.");
      await tx`update work_orders set status = ${to} where id = ${id}`;
      await tx`insert into audit_log (organization_id, location_id, actor_id, action, entity, entity_id, after)
        values (${ctx.location.organizationId}, ${ctx.location.id}, ${ctx.userId}, 'job.status', 'work_order', ${id}, ${tx.json({ from: j.status, to })})`;
      return { on_the_way: "Marked on the way", in_progress: "Job started", cancelled: "Job cancelled" }[to];
    });
    await refresh(ctx);
    return { ok: true, message };
  } catch (e) { return fail(e); }
}

export async function toggleChecklist(jobId: string, index: number, done: boolean): Promise<Result> {
  try {
    const ctx = await requireAction("jobs.edit");
    const i = z.number().int().min(0).max(100).parse(index);
    const rows = await withUser(ctx.userId, (tx) => tx`update work_orders set checklist = jsonb_set(checklist, array[${String(i)}, 'done'], to_jsonb(${z.boolean().parse(done)}::boolean), false)
      where id = ${uuid.parse(jobId)} and location_id = ${ctx.location.id} and jsonb_array_length(checklist) > ${i} returning id`);
    if (!rows.length) throw new AuthzError("Job not found.");
    revalidatePath(`/jobs/${jobId}`);
    return { ok: true };
  } catch (e) { return fail(e); }
}

export async function jobFromEstimate(estimateId: string): Promise<Result> {
  try {
    const ctx = await requireAction("billing.edit");
    const id = uuid.parse(estimateId);
    const job = await withSystem(async (tx) => {
      const [e] = await tx`select 1 from estimates where id = ${id} and location_id = ${ctx.location.id}`;
      if (!e) throw new FlowError("Estimate not found.");
      return createJobFromEstimate(tx, id, ctx.userId);
    });
    await refresh(ctx);
    return { ok: true, message: "Job created", href: `/jobs/${job}` };
  } catch (e) { return fail(e); }
}

// ---------------------------------------------------------------- invoices and payments
export async function invoiceFromJob(jobId: string): Promise<Result> {
  try {
    const ctx = await requireAction("billing.edit");
    const id = uuid.parse(jobId);
    const inv = await withSystem(async (tx) => {
      const [j] = await tx`select 1 from work_orders where id = ${id} and location_id = ${ctx.location.id}`;
      if (!j) throw new FlowError("Job not found.");
      return invoiceJob(tx, id, ctx.userId);
    });
    if (!inv) throw new FlowError("This job has no prices on it, so there is nothing to invoice.");
    await refresh(ctx);
    return { ok: true, message: "Invoice ready", href: `/invoices/${inv}` };
  } catch (e) { return fail(e); }
}

const invoiceSchema = z.object({
  contactId: uuid.nullable().refine((v) => v !== null, "Choose a customer"), title: z.string().trim().min(1, "Give the invoice a title").max(160), dueOn: day,
  lines: z.array(lineSchema).min(1, "Add at least one line").max(40), discount: z.coerce.number().min(0).max(1_000_000),
});
export async function createInvoice(input: z.input<typeof invoiceSchema>): Promise<Result> {
  try {
    const ctx = await requireAction("billing.edit");
    const v = invoiceSchema.parse(input);
    const id = await withSystem(async (tx) => {
      await checkRefs(tx, ctx, v.contactId);
      const s = await loadSettings(tx, ctx.location.id);
      return insertInvoice(tx, { locationId: ctx.location.id, contactId: v.contactId, kind: "other", title: v.title, lines: v.lines, discount: v.discount, taxRate: s.taxRate, dueOn: v.dueOn, actor: ctx.userId });
    });
    await refresh(ctx);
    return { ok: true, message: "Invoice saved", href: `/invoices/${id}` };
  } catch (e) { return fail(e); }
}

const paymentSchema = z.object({ invoiceId: uuid, amount: z.coerce.number({ message: "Enter an amount" }).gt(0, "Enter an amount").max(1_000_000).transform((n) => Math.round(n * 100) / 100), method: z.enum(keys(PAYMENT_METHODS)), reference: z.string().trim().max(200).default(""), key: z.string().uuid().optional() });
export async function takePayment(input: z.input<typeof paymentSchema>): Promise<Result> {
  try {
    const ctx = await requireAction("billing.edit");
    const v = paymentSchema.parse(input);
    const r = await withSystem(async (tx) => {
      const [i] = await tx`select flyra_id, status, total::float as total, amount_paid::float as paid from invoices where id = ${v.invoiceId} and location_id = ${ctx.location.id} for update`;
      if (!i) throw new FlowError("Invoice not found.");
      if (i.flyra_id) {
        if (i.status !== "sent") throw new FlowError("Flyra takes payments only on an invoice that was sent and isn't paid yet.");
        const left = roundMoney(i.total - i.paid - v.amount);
        if (left < 0) throw new FlowError(`That is more than the ${usd(i.total - i.paid)} still owed.`);
        await payInvoice(ctx.location.id, i.flyra_id, { amount: v.amount, method: v.method, reference: v.reference, key: v.key ?? randomUUID() });
        await tx`update invoices set amount_paid = amount_paid + ${v.amount}, status = case when ${left === 0} then 'paid' else status end, paid_at = case when ${left === 0} then now() end, flyra_pushed_at = now() where id = ${v.invoiceId}`;
        await tx`insert into audit_log (organization_id, location_id, actor_id, action, entity, entity_id, after)
          values (${ctx.location.organizationId}, ${ctx.location.id}, ${ctx.userId}, 'payment.record', 'invoice', ${v.invoiceId}, ${tx.json({ amount: v.amount, method: v.method, flyra: true })})`;
        return { paid: left === 0, left };
      }
      return recordPayment(tx, { ...v, actor: ctx.userId });
    });
    await refresh(ctx);
    return { ok: true, message: r.paid ? "Paid in full" : `Payment saved. ${usd(r.left)} left.` };
  } catch (e) { return fail(e); }
}

export async function voidInvoice(invoiceId: string): Promise<Result> {
  try {
    const ctx = await requireAction("billing.edit");
    const id = uuid.parse(invoiceId);
    await withUser(ctx.userId, async (tx) => {
      const [r] = await tx`update invoices set status = 'void' where id = ${id} and location_id = ${ctx.location.id} and flyra_id is null and amount_paid = 0 and status in ('draft', 'sent') returning id`;
      if (!r) throw new AuthzError("Only an invoice made here, with no payments, can be voided.");
      await audit(tx, ctx, "invoice.void", "invoice", id, {});
    });
    await refresh(ctx);
    return { ok: true, message: "Invoice voided" };
  } catch (e) { return fail(e); }
}

// ---------------------------------------------------------------- service plans
const planSchema = z.object({
  contactId: uuid.nullable().refine((v) => v !== null, "Choose a customer"), name: z.string().trim().min(1, "Name the plan").max(160), visitTitle: z.string().trim().min(1, "Name the visit").max(160),
  price: z.coerce.number({ message: "Enter a price" }).min(0).max(1_000_000), taxable: z.boolean(), billEvery: z.coerce.number().int().min(1).max(60), visitEvery: z.coerce.number().int().min(1).max(60),
  startOn: day, visitTime: clock.or(z.literal("")), assignee: z.string().max(64).nullable(),
});
export async function createPlan(input: z.input<typeof planSchema>): Promise<Result> {
  try {
    const ctx = await requireAction("billing.edit");
    const v = planSchema.parse(input);
    await withUser(ctx.userId, async (tx) => {
      await checkRefs(tx, ctx, v.contactId, v.assignee);
      const today = await localToday(tx, ctx.location.id);
      if (v.startOn < today) throw new AuthzError("Start the plan today or later, so past months are not billed.");
      // The first bill is due on the start date; the first visit comes one full interval later.
      const [p] = await tx<{ id: string }[]>`
        insert into service_plans (location_id, contact_id, name, visit_title, price, taxable, bill_every_months, visit_every_months, visit_time, assigned_ghl_user_id, start_on, next_bill_on, next_visit_on, created_by)
        values (${ctx.location.id}, ${v.contactId}, ${v.name}, ${v.visitTitle}, ${v.price}, ${v.taxable}, ${v.billEvery}, ${v.visitEvery}, ${v.visitTime || null}, ${v.assignee}, ${v.startOn}, ${v.startOn},
          ${nextOccurrence(v.startOn, v.visitEvery, v.startOn)}, ${ctx.userId}) returning id`;
      await audit(tx, ctx, "plan.create", "service_plan", p.id, v);
    });
    await refresh(ctx);
    return { ok: true, message: "Plan started. Bills and visits are created for you from here." };
  } catch (e) { return fail(e); }
}

export async function setPlanStatus(planId: string, to: "active" | "paused" | "cancelled", until: string | null = null): Promise<Result> {
  try {
    const ctx = await requireAction("billing.edit");
    const id = uuid.parse(planId);
    z.enum(["active", "paused", "cancelled"]).parse(to);
    const pausedUntil = to === "paused" && until ? day.parse(until) : null;
    await withUser(ctx.userId, async (tx) => {
      const [p] = await tx<{ start_on: string; b: number; v: number; status: string; next_bill_on: string; next_visit_on: string }[]>`select start_on::text, bill_every_months as b, visit_every_months as v, status, next_bill_on::text, next_visit_on::text
        from service_plans where id = ${id} and location_id = ${ctx.location.id} for update`;
      if (!p) throw new AuthzError("Plan not found.");
      if (p.status === "cancelled") throw new AuthzError("This plan was cancelled. Start a new one instead.");
      const today = await localToday(tx, ctx.location.id);
      if (pausedUntil && pausedUntil <= today) throw new AuthzError("Pick a later date to resume.");
      // Resuming never bills or books the months it was paused.
      const resume = to === "active" && p.status === "paused";
      const later = (cur: string, every: number) => (resume && cur < today ? nextOccurrence(p.start_on, every, today) : cur);
      await tx`update service_plans set status = ${to}, paused_until = ${pausedUntil}, cancelled_at = case when ${to} = 'cancelled' then now() end,
        next_bill_on = ${later(p.next_bill_on, p.b)}, next_visit_on = ${later(p.next_visit_on, p.v)} where id = ${id}`;
      await audit(tx, ctx, "plan.status", "service_plan", id, { from: p.status, to, until: pausedUntil });
    });
    await refresh(ctx);
    return { ok: true, message: { active: "Plan resumed", paused: "Plan paused", cancelled: "Plan cancelled" }[to] };
  } catch (e) { return fail(e); }
}

// ---------------------------------------------------------------- settings
const settingsSchema = z.object({
  taxPercent: z.coerce.number({ message: "Enter a tax rate" }).min(0).max(25, "That tax rate looks too high"), invoiceDueDays: z.coerce.number().int().min(0).max(120), estimateValidDays: z.coerce.number().int().min(1).max(365),
  paymentInstructions: z.string().trim().max(1000), paymentUrl: optionalUrl, reviewUrl: optionalUrl, estimateTerms: z.string().trim().max(5000), autoJob: z.boolean(), autoInvoice: z.boolean(),
  messageMode: z.enum(["off", "approve", "auto"]), messages: z.record(z.enum(keys(MESSAGE_KINDS)), z.object({ on: z.boolean(), text: z.string().trim().min(1, "Messages can't be empty").max(600) })),
});
export async function saveBackOfficeSettings(input: z.input<typeof settingsSchema>): Promise<Result> {
  try {
    const ctx = await requireAction("settings.manage");
    const v = settingsSchema.parse(input);
    await withUser(ctx.userId, async (tx) => {
      const row = {
        tax_rate: Math.round(v.taxPercent * 1000) / 100_000, invoice_due_days: v.invoiceDueDays, estimate_valid_days: v.estimateValidDays, payment_instructions: v.paymentInstructions,
        payment_url: v.paymentUrl || null, review_url: v.reviewUrl || null, estimate_terms: v.estimateTerms, auto_job: v.autoJob, auto_invoice: v.autoInvoice, message_mode: v.messageMode,
        messages: tx.json(v.messages), updated_by: ctx.userId, updated_at: new Date(),
      };
      await tx`insert into back_office_settings ${tx({ location_id: ctx.location.id, ...row })} on conflict (location_id) do update set ${tx(row)}`;
      await audit(tx, ctx, "settings.back_office", "location", ctx.location.id, v);
    });
    await refresh(ctx);
    return { ok: true, message: "Settings saved" };
  } catch (e) { return fail(e); }
}

// ---------------------------------------------------------------- customer links (no sign-in; the token is the key)
const token = z.string().regex(/^[\w-]{20,64}$/);
export async function approveEstimate(input: { token: string; optionId: string; name: string }): Promise<Result> {
  try {
    const ip = await visitor();
    const v = z.object({ token, optionId: z.string().max(12), name: z.string().trim().min(2, "Type your full name to approve").max(120) }).parse(input);
    const r = await acceptEstimate(v.token, v.optionId, v.name, ip);
    await enqueueRecompute(r.locationId);
    return { ok: true, message: "Approved. Thank you!", href: r.depositToken ? `/i/${r.depositToken}` : undefined };
  } catch (e) { return fail(e); }
}
export async function refuseEstimate(input: { token: string; reason: string }): Promise<Result> {
  try {
    await visitor();
    const v = z.object({ token, reason: z.string().trim().max(500) }).parse(input);
    const r = await declineEstimate(v.token, v.reason);
    await enqueueRecompute(r.locationId);
    return { ok: true, message: "Thanks for letting us know." };
  } catch (e) { return fail(e); }
}
