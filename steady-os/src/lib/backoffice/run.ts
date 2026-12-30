import "server-only";
import { loadCompany } from "@/lib/company/load";
import { type Company } from "@/lib/company/profile";
import { withSystem, type Tx } from "@/lib/db";
import { enqueue } from "@/lib/jobs/queue";
import { createSystemApproval } from "@/lib/ai/approvals";
import { ensureConversation } from "@/lib/ghl/store";
import { fillTemplate, nextSendTime, pickChannel, type Channel, type ContactReach } from "@/lib/followup/compliance";
import { loadReach } from "@/lib/followup/recommend";
import { insertInvoice, localToday, nextNumber, notifyTeam, publicUrl } from "@/lib/backoffice/flow";
import { activeSchedules, loadChannels } from "@/lib/own/settings";
import { loadSettings, type BackOfficeSettings } from "@/lib/backoffice/settings";
import { MESSAGE_KINDS, newChecklist, nextOccurrence, usd, type MessageKind } from "@/lib/backoffice/types";

type Any = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
type Loc = { id: string; organization_id: string; timezone: string; is_demo: boolean; qs: string; qe: string; company: string; about: Company };
type Due = { kind: MessageKind; key: string; contactId: string; vars: Record<string, string>; reason: string };

/** How far ahead a plan's next visit is put on the schedule. */
export const VISIT_LEAD_DAYS = 14;

/**
 * The part of the back office nobody has to remember: expires old estimates, resumes paused plans, bills plans and
 * books their next visit, and prepares reminders. Runs with every refresh; each piece of work has its own key, so
 * running it again changes nothing.
 */
export async function runBackOffice(locationId: string, now = new Date()) {
  return withSystem(async (tx) => {
    // One run per location at a time, so two refreshes can never both create the same thing.
    await tx`select pg_advisory_xact_lock(hashtextextended(${"back_office:" + locationId}, 0))`;
    const [row] = await tx<Omit<Loc, "about">[]>`select l.id, l.organization_id, l.timezone, l.is_demo, l.quiet_hours_start::text as qs, l.quiet_hours_end::text as qe,
      coalesce(o.brand->>'displayName', o.name) as company from locations l join organizations o on o.id = l.organization_id where l.id = ${locationId}`;
    if (!row) return { invoices: 0, visits: 0, messages: 0 };
    const loc: Loc = { ...row, about: await loadCompany(tx, locationId) }, { billing, jobs } = loc.about.features;
    const s = await loadSettings(tx, locationId);
    const today = await localToday(tx, locationId, now);
    await tx`update estimates set status = 'expired' where location_id = ${locationId} and flyra_id is null and status in ('sent', 'viewed') and expires_on < ${today}`;
    const plans = billing ? await runPlans(tx, loc, s, today, now) : { invoices: 0, visits: 0 };
    // Nothing goes out about a part of the CRM this company doesn't use.
    if (!billing) s.messages.estimate_follow_up.on = s.messages.invoice_reminder.on = false;
    if (!jobs) s.messages.visit_reminder.on = s.messages.review_request.on = false;
    if (activeSchedules(await loadChannels(tx, locationId)).has("quote")) s.messages.estimate_follow_up.on = false; // the longer schedule covers it
    const messages = s.messageMode === "off" ? 0 : await runMessages(tx, loc, s, today, now);
    return { ...plans, messages };
  });
}

async function runPlans(tx: Tx, loc: Loc, s: BackOfficeSettings, today: string, now: Date) {
  // A plan coming back from a pause starts again from its next regular dates; the paused months are not billed.
  for (const p of await tx<Any[]>`select id, start_on::text, bill_every_months, visit_every_months, (paused_until - 1)::text as before from service_plans
    where location_id = ${loc.id} and status = 'paused' and paused_until <= ${today}`) {
    await tx`update service_plans set status = 'active', paused_until = null, next_bill_on = ${nextOccurrence(p.start_on, p.bill_every_months, p.before)},
      next_visit_on = ${nextOccurrence(p.start_on, p.visit_every_months, p.before)} where id = ${p.id}`;
  }
  const horizon = await localToday(tx, loc.id, new Date(now.getTime() + VISIT_LEAD_DAYS * 86400_000));
  const due = await tx<Any[]>`
    select p.id, p.contact_id, p.name, p.visit_title, p.price::float as price, p.taxable, p.bill_every_months, p.visit_every_months, p.visit_time::text, p.assigned_ghl_user_id,
      p.start_on::text, p.next_bill_on::text, p.next_visit_on::text, concat_ws(', ', c.address1, c.city, c.state, c.postal_code) as address
    from service_plans p left join contacts c on c.id = p.contact_id
    where p.location_id = ${loc.id} and p.status = 'active' and (p.next_bill_on <= ${today} or p.next_visit_on <= ${horizon}) for update of p`;
  let invoices = 0, visits = 0;
  for (const p of due) {
    // Capped, so a mistyped start date years ago cannot flood a customer with invoices.
    for (let n = 0; n < 12 && p.next_bill_on <= today; n++) {
      if (p.price > 0) {
        await insertInvoice(tx, {
          locationId: loc.id, contactId: p.contact_id, kind: "plan", planId: p.id, periodOn: p.next_bill_on, title: p.name, dueOn: await localToday(tx, loc.id, new Date(now.getTime() + s.invoiceDueDays * 86400_000)),
          lines: [{ name: p.name, description: "", qty: 1, price: p.price, taxable: p.taxable }], taxRate: s.taxRate, actor: null,
        });
        invoices++;
      }
      p.next_bill_on = nextOccurrence(p.start_on, p.bill_every_months, p.next_bill_on);
    }
    for (let n = 0; n < 12 && p.next_visit_on <= horizon; n++) {
      await tx`insert into work_orders (location_id, number, contact_id, plan_id, kind, title, status, due_on, starts_at, ends_at, assigned_ghl_user_id, address, checklist)
        values (${loc.id}, ${await nextNumber(tx, loc.id, "job")}, ${p.contact_id}, ${p.id}, 'service', ${p.visit_title}, ${p.visit_time ? "scheduled" : "unscheduled"}, ${p.next_visit_on},
          case when ${p.visit_time}::time is not null then (${p.next_visit_on}::date + ${p.visit_time}::time) at time zone ${loc.timezone} end,
          case when ${p.visit_time}::time is not null then (${p.next_visit_on}::date + ${p.visit_time}::time + interval '1 hour') at time zone ${loc.timezone} end,
          ${p.assigned_ghl_user_id}, ${p.address || null}, ${tx.json(newChecklist("service", loc.about.template))})
        on conflict do nothing`;
      visits++;
      p.next_visit_on = nextOccurrence(p.start_on, p.visit_every_months, p.next_visit_on);
    }
    await tx`update service_plans set next_bill_on = ${p.next_bill_on}, next_visit_on = ${p.next_visit_on} where id = ${p.id}`;
  }
  if (invoices > 0) await notifyTeam(tx, loc.id, "billing.edit", "invoice", `${invoices} plan invoice${invoices === 1 ? "" : "s"} ready to send`, "Service plans were billed today.", "/invoices?status=draft");
  return { invoices, visits };
}

/** Which reminders are due right now. The key names the exact step, so each is only ever created once. */
async function dueMessages(tx: Tx, loc: Loc, s: BackOfficeSettings, today: string, now: Date): Promise<Due[]> {
  const out: Due[] = [];
  const base = (r: Any) => ({ first_name: r.first_name ?? "there", company: loc.company });
  if (s.messages.estimate_follow_up.on) {
    for (const r of await tx<Any[]>`select e.id, e.number, e.public_token, e.contact_id, c.first_name, floor(extract(epoch from (${now}::timestamptz - e.sent_at)) / 86400)::int as days
      from estimates e join contacts c on c.id = e.contact_id
      where e.location_id = ${loc.id} and e.flyra_id is null and e.status in ('sent', 'viewed') and e.sent_at < ${now}::timestamptz - interval '2 days' and e.sent_at > ${now}::timestamptz - interval '14 days'`) {
      out.push({ kind: "estimate_follow_up", key: `estimate:${r.id}:${r.days >= 5 ? 2 : 1}`, contactId: r.contact_id, vars: { ...base(r), link: publicUrl("e", r.public_token), number: String(r.number) }, reason: `Estimate #${r.number} was sent ${r.days} days ago and is still open.` });
    }
  }
  if (s.messages.visit_reminder.on) {
    for (const r of await tx<Any[]>`select w.id, w.title, w.starts_at, w.contact_id, c.first_name from work_orders w join contacts c on c.id = w.contact_id
      where w.location_id = ${loc.id} and w.flyra_id is null and w.status = 'scheduled' and w.starts_at > ${now}::timestamptz + interval '1 hour' and w.starts_at < ${now}::timestamptz + interval '30 hours'`) {
      const time = new Intl.DateTimeFormat("en-US", { timeZone: loc.timezone, weekday: "long", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }).format(r.starts_at);
      out.push({ kind: "visit_reminder", key: `visit:${r.id}:${r.starts_at.getTime()}`, contactId: r.contact_id, vars: { ...base(r), job: r.title.toLowerCase(), time }, reason: `${r.title} is ${time}.` });
    }
  }
  if (s.messages.invoice_reminder.on) {
    for (const r of await tx<Any[]>`select i.id, i.number, i.public_token, i.contact_id, (i.total - i.amount_paid)::float as balance, (${today}::date - i.due_on) as days, c.first_name
      from invoices i join contacts c on c.id = i.contact_id
      where i.location_id = ${loc.id} and i.flyra_id is null and i.status = 'sent' and i.due_on < ${today}::date and i.due_on > ${today}::date - 30`) {
      out.push({ kind: "invoice_reminder", key: `invoice:${r.id}:${r.days >= 14 ? 3 : r.days >= 7 ? 2 : 1}`, contactId: r.contact_id, vars: { ...base(r), link: publicUrl("i", r.public_token), balance: usd(r.balance), number: String(r.number) }, reason: `Invoice #${r.number} is ${r.days} day${r.days === 1 ? "" : "s"} overdue.` });
    }
  }
  if (s.messages.review_request.on && s.reviewUrl) {
    for (const r of await tx<Any[]>`select distinct on (w.contact_id) w.id, w.title, w.contact_id, c.first_name from work_orders w join contacts c on c.id = w.contact_id
      where w.location_id = ${loc.id} and w.flyra_id is null and w.status = 'completed' and w.completed_at between ${now}::timestamptz - interval '5 days' and ${now}::timestamptz - interval '2 hours'
        and not exists (select 1 from back_office_messages m where m.contact_id = w.contact_id and m.kind = 'review_request' and m.created_at > ${now}::timestamptz - interval '180 days')
      order by w.contact_id, w.completed_at desc`) {
      out.push({ kind: "review_request", key: `review:${r.id}`, contactId: r.contact_id, vars: { ...base(r), link: s.reviewUrl }, reason: `${r.title} was finished.` });
    }
  }
  return out;
}

async function runMessages(tx: Tx, loc: Loc, s: BackOfficeSettings, today: string, now: Date) {
  const all = await dueMessages(tx, loc, s, today, now);
  if (all.length === 0) return 0;
  const done = new Set((await tx<{ dedupe_key: string }[]>`select dedupe_key from back_office_messages where location_id = ${loc.id} and dedupe_key = any(${all.map((d) => d.key)})`).map((r) => r.dedupe_key));
  const due = all.filter((d) => !done.has(d.key)).slice(0, 50);
  const reach = await loadReach(tx, due.map((d) => d.contactId));
  let waiting = 0, made = 0;
  for (const d of due) {
    const r = reach.get(d.contactId)!;
    // A visit or a bill concerns something the customer already agreed to, so the marketing frequency limit does not apply. Opt-outs always do.
    const transactional = d.kind === "visit_reminder" || d.kind === "invoice_reminder";
    const { channel, check } = pickChannel(transactional ? { ...r, outboundSinceReply: [] } : r, now);
    const log = (outcome: string, reason: string) => tx`insert into back_office_messages (location_id, contact_id, kind, dedupe_key, outcome, reason)
      values (${loc.id}, ${d.contactId}, ${d.kind}, ${d.key}, ${outcome}, ${reason})`;
    if (!check.ok) {
      // Messaged recently: try again on a later run. Anything else (opted out, no phone or email) is final for this step.
      if (!isFrequency(r, now)) await log("skipped", check.reason);
      continue;
    }
    const body = fillTemplate(s.messages[d.kind].text, d.vars);
    const subject = channel === "email" ? `${MESSAGE_KINDS[d.kind].label} from ${loc.company}` : undefined;
    if (s.messageMode === "approve") {
      await createSystemApproval(tx, { id: loc.id, organizationId: loc.organization_id }, {
        kind: "send_message", source: "automation", contactId: d.contactId, title: `${MESSAGE_KINDS[d.kind].label}: ${d.vars.first_name}`, summary: d.reason,
        payload: { contactId: d.contactId, channel, body, subject },
      });
      await log("needs_approval", d.reason);
      waiting++;
    } else {
      await queueMessage(tx, loc, { contactId: d.contactId, channel, body, subject, sentBy: null, sendAt: nextSendTime(now, loc.timezone, loc.qs, loc.qe), now });
      await log("sent", d.reason);
    }
    made++;
  }
  if (waiting > 0) await notifyTeam(tx, loc.id, "ai.approve", "approval", `${waiting} customer message${waiting === 1 ? "" : "s"} waiting for approval`, "Reminders and follow-ups from the back office.", "/approvals");
  return made;
}

const isFrequency = (r: ContactReach, now: Date) => pickChannel({ ...r, outboundSinceReply: [] }, now).check.ok;

/** Puts a message in the customer's conversation and queues it to send. Demo locations never send. */
export async function queueMessage(tx: Tx, loc: { id: string; is_demo: boolean }, m: { contactId: string; channel: Channel; body: string; subject?: string; sentBy: string | null; sendAt: Date; now: Date }) {
  const conv = await ensureConversation(tx, loc.id, null, m.contactId);
  const later = m.sendAt.getTime() > m.now.getTime();
  const [row] = await tx<{ id: string }[]>`
    insert into messages (location_id, conversation_id, contact_id, channel, direction, body, subject, status, sent_by, sent_at)
    values (${loc.id}, ${conv}, ${m.contactId}, ${m.channel}, 'outbound', ${m.body}, ${m.subject ?? null}, ${loc.is_demo ? "demo_not_sent" : later ? "scheduled" : "pending"}, ${m.sentBy}, ${m.sendAt}) returning id`;
  await tx`update conversations set last_message_at = ${m.sendAt}, last_message_preview = left(${m.body}, 200), last_message_direction = 'outbound' where id = ${conv}`;
  await tx`update contacts set first_contacted_at = coalesce(first_contacted_at, ${m.sendAt}) where id = ${m.contactId}`;
  if (!loc.is_demo) await enqueue("ghl.send.message", { messageId: row.id }, { locationId: loc.id, idempotencyKey: `send:${row.id}`, runAfter: m.sendAt, tx });
}
