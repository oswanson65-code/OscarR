import "server-only";
import { loadCompany } from "@/lib/company/load";
import { say, visitKinds } from "@/lib/company/profile";
import { withSystem } from "@/lib/db";
import { callWindow, FOLLOW_UP_DAYS } from "@/lib/actions/cadence";
import { isComplaint, scoreTask, type TaskKind } from "@/lib/actions/scoring";

type Candidate = {
  kind: TaskKind;
  dedupe: string;
  title: string;
  action: string;
  dueAt: Date | null;
  contactId: string | null;
  opportunityId?: string | null;
  appointmentId?: string | null;
  ownerGhlUserId: string | null;
  text?: string | null;
  value?: number | null;
};

type Any = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const name = (r: Any) => r.full_name ?? r.email ?? r.phone ?? "Unnamed contact";

/**
 * Rebuilds the open action list for one location from current data. New conditions create tasks, tasks whose
 * condition has cleared are marked resolved, and tasks a person completed, snoozed or dismissed are left alone.
 */
export async function recomputeActions(locationId: string, now = new Date()) {
  return withSystem(async (tx) => {
    const c: Candidate[] = [];
    const company = await loadCompany(tx, locationId);
    const t = (s: string) => say(s, company), kinds = visitKinds(company);

    // Average won deal value, used as potential revenue for leads with no deal value yet.
    const [{ avg }] = await tx<{ avg: number | null }[]>`
      select avg(monetary_value)::float as avg from opportunities
      where location_id = ${locationId} and status = 'won' and monetary_value > 0`;

    // 1. New leads nobody has contacted (created in the last 14 days, no outbound touch).
    for (const r of await tx<Any[]>`
      select ct.id, ct.full_name, ct.email, ct.phone, ct.assigned_ghl_user_id, coalesce(ct.ghl_created_at, ct.created_at) as created
      from contacts ct
      where ct.location_id = ${locationId} and ct.lifecycle = 'lead' and ct.first_contacted_at is null and not ct.dnd
        and coalesce(ct.ghl_created_at, ct.created_at) > ${now}::timestamptz - interval '14 days'
        and not exists (select 1 from messages m where m.contact_id = ct.id and m.direction = 'outbound')`) {
      c.push({
        kind: "new_lead", dedupe: `new_lead:${r.id}`, title: `Contact new lead ${name(r)}`,
        action: t("Call now. If there is no answer, send a short text offering a free in-home water test."),
        dueAt: new Date(new Date(r.created).getTime() + 5 * 60_000), contactId: r.id, ownerGhlUserId: r.assigned_ghl_user_id, value: avg,
      });
    }

    // 2. Conversations where the customer spoke last and has waited 15+ minutes.
    for (const r of await tx<Any[]>`
      select cv.id as conversation_id, cv.last_message_at, cv.last_message_preview, ct.id, ct.full_name, ct.email, ct.phone, ct.assigned_ghl_user_id
      from conversations cv join contacts ct on ct.id = cv.contact_id
      where cv.location_id = ${locationId} and ct.lifecycle <> 'not_lead' and cv.status = 'open' and cv.last_message_direction = 'inbound'
        and cv.last_message_at < ${now}::timestamptz - interval '15 minutes'
        and cv.last_message_at > ${now}::timestamptz - interval '14 days'`) {
      const complaint = isComplaint(r.last_message_preview);
      c.push({
        kind: complaint ? "customer_complaint" : "unanswered_message",
        dedupe: `${complaint ? "complaint" : "unanswered"}:${r.conversation_id}:${new Date(r.last_message_at).getTime()}`,
        title: complaint ? `Respond to ${name(r)}'s concern` : `Reply to ${name(r)}`,
        action: complaint
          ? "Call the customer, acknowledge the issue, and log what you agreed in a note."
          : t("Answer their question and suggest a time for the free water test if they have not booked."),
        dueAt: new Date(new Date(r.last_message_at).getTime() + 15 * 60_000), contactId: r.id, ownerGhlUserId: r.assigned_ghl_user_id,
        text: r.last_message_preview,
      });
    }

    // 3. Missed inbound calls in the last 48 hours with no later outbound touch.
    for (const r of await tx<Any[]>`
      select m.id as message_id, m.sent_at, ct.id, ct.full_name, ct.email, ct.phone, ct.assigned_ghl_user_id
      from messages m join contacts ct on ct.id = m.contact_id
      where m.location_id = ${locationId} and ct.lifecycle <> 'not_lead' and m.channel in ('call', 'voicemail') and m.direction = 'inbound'
        and (m.channel = 'voicemail' or lower(coalesce(m.status, '')) in ('no-answer', 'missed', 'busy', 'voicemail', 'failed', 'canceled'))
        and m.sent_at > ${now}::timestamptz - interval '48 hours'
        and not exists (select 1 from messages o where o.contact_id = ct.id and o.direction = 'outbound' and o.sent_at > m.sent_at)
        and not exists (select 1 from contact_attempts t where t.contact_id = ct.id and t.created_at > m.sent_at)`) {
      c.push({
        kind: "missed_call", dedupe: `missed_call:${r.message_id}`, title: `Call back ${name(r)}`,
        action: "Return the call now; if there is no answer, text that you tried to reach them.",
        dueAt: new Date(new Date(r.sent_at).getTime() + 10 * 60_000), contactId: r.id, ownerGhlUserId: r.assigned_ghl_user_id,
      });
    }

    // 4. Appointments in the next 48 hours that are still unconfirmed.
    for (const r of await tx<Any[]>`
      select a.id as appointment_id, a.starts_at, a.kind, a.assigned_ghl_user_id as appt_owner, ct.id, ct.full_name, ct.email, ct.phone, ct.assigned_ghl_user_id
      from appointments a left join contacts ct on ct.id = a.contact_id
      where a.location_id = ${locationId} and a.status = 'booked'
        and a.starts_at between ${now} and ${now}::timestamptz + interval '48 hours'`) {
      c.push({
        kind: "unconfirmed_appointment", dedupe: `confirm:${r.appointment_id}`,
        title: `Confirm ${r.kind === "water_test" ? t("water test") : "appointment"} with ${name(r)}`,
        action: "Text to confirm the time and address; call if there is no reply within two hours.",
        dueAt: new Date(new Date(r.starts_at).getTime() - 24 * 3600_000), contactId: r.id ?? null, appointmentId: r.appointment_id,
        ownerGhlUserId: r.appt_owner ?? r.assigned_ghl_user_id,
      });
    }

    // 5. Appointments today (prep).
    for (const r of await tx<Any[]>`
      select a.id as appointment_id, a.starts_at, a.kind, a.title, a.assigned_ghl_user_id as appt_owner, ct.id, ct.full_name, ct.email, ct.phone
      from appointments a left join contacts ct on ct.id = a.contact_id
      join locations l on l.id = a.location_id
      where a.location_id = ${locationId} and a.status in ('booked', 'confirmed')
        and (a.starts_at at time zone l.timezone)::date = (${now}::timestamptz at time zone l.timezone)::date
        and a.starts_at > ${now}`) {
      c.push({
        kind: "appointment_today", dedupe: `today:${r.appointment_id}`,
        title: `${r.kind === "water_test" ? kinds.water_test : r.kind === "installation" ? kinds.installation : "Appointment"} today with ${name(r)}`,
        action: "Review the customer's notes and concerns before you arrive.",
        dueAt: new Date(r.starts_at), contactId: r.id ?? null, appointmentId: r.appointment_id, ownerGhlUserId: r.appt_owner,
      });
    }

    // 6. No-shows in the last 7 days without a newer appointment.
    for (const r of await tx<Any[]>`
      select a.id as appointment_id, a.starts_at, ct.id, ct.full_name, ct.email, ct.phone, ct.assigned_ghl_user_id
      from appointments a join contacts ct on ct.id = a.contact_id
      where a.location_id = ${locationId} and a.status = 'noshow'
        and a.starts_at > ${now}::timestamptz - interval '7 days'
        and not exists (select 1 from appointments b where b.contact_id = a.contact_id and b.starts_at > a.starts_at and b.status in ('booked', 'confirmed', 'showed'))`) {
      c.push({
        kind: "no_show", dedupe: `noshow:${r.appointment_id}`, title: `Reschedule ${name(r)} after a missed appointment`,
        action: "Reach out warmly, without pressure, and offer two new times.",
        dueAt: new Date(new Date(r.starts_at).getTime() + 2 * 3600_000), contactId: r.id, appointmentId: r.appointment_id,
        ownerGhlUserId: r.assigned_ghl_user_id,
      });
    }

    // 7. Opportunities whose next action is overdue.
    for (const r of await tx<Any[]>`
      select o.id as opportunity_id, o.next_action, o.next_action_due, o.monetary_value, o.assigned_ghl_user_id, ct.id, ct.full_name, ct.email, ct.phone
      from opportunities o left join contacts ct on ct.id = o.contact_id
      where o.location_id = ${locationId} and o.status = 'open' and o.next_action_due < ${now}`) {
      c.push({
        kind: "overdue_follow_up", dedupe: `followup:${r.opportunity_id}:${new Date(r.next_action_due).getTime()}`,
        title: `Follow up with ${name(r)}`, action: r.next_action ?? "Complete the planned next step and set a new one.",
        dueAt: new Date(r.next_action_due), contactId: r.id ?? null, opportunityId: r.opportunity_id,
        ownerGhlUserId: r.assigned_ghl_user_id, value: Number(r.monetary_value),
      });
    }

    // 8. Estimates sitting 3+ days without movement.
    for (const r of await tx<Any[]>`
      select o.id as opportunity_id, o.stage_entered_at, o.monetary_value, o.assigned_ghl_user_id, ct.id, ct.full_name, ct.email, ct.phone
      from opportunities o join pipeline_stages s on s.id = o.stage_id left join contacts ct on ct.id = o.contact_id
      where o.location_id = ${locationId} and o.status = 'open'
        and s.steady_stage in ('estimate_sent', 'follow_up_required', 'financing_pending')
        and o.stage_entered_at < ${now}::timestamptz - interval '3 days' and o.next_action_due is null`) {
      c.push({
        kind: "estimate_follow_up", dedupe: `estimate:${r.opportunity_id}:${new Date(r.stage_entered_at).getTime()}`,
        title: `Check in on ${name(r)}'s estimate`,
        action: "Ask whether they have questions about the recommendation; mention financing only if it is relevant.",
        dueAt: new Date(new Date(r.stage_entered_at).getTime() + 3 * 86400_000), contactId: r.id ?? null,
        opportunityId: r.opportunity_id, ownerGhlUserId: r.assigned_ghl_user_id, value: Number(r.monetary_value),
      });
    }

    // 9. Leads still unreached: call twice a day for 14 days, until they answer, reply, book, or the deal closes.
    const [{ timezone }] = await tx<{ timezone: string }[]>`select timezone from locations where id = ${locationId}`;
    const window = callWindow(now, timezone);
    if (window) {
      for (const r of await tx<Any[]>`
        select ct.id, ct.full_name, ct.email, ct.phone, ct.assigned_ghl_user_id, coalesce(ct.ghl_created_at, ct.created_at) as created,
          (select count(*)::int from contact_attempts t where t.contact_id = ct.id)
            + (select count(*)::int from messages m where m.contact_id = ct.id and m.channel = 'call' and m.direction = 'outbound') as calls
        from contacts ct
        where ct.location_id = ${locationId} and ct.lifecycle = 'lead' and not ct.dnd and ct.phone is not null
          and ct.first_contacted_at is not null
          and coalesce(ct.ghl_created_at, ct.created_at) > ${now}::timestamptz - make_interval(days => ${FOLLOW_UP_DAYS})
          and not exists (select 1 from contact_attempts t where t.contact_id = ct.id
            and (t.outcome = 'reached' or t.created_at >= ${window.start} or t.created_at > ${now}::timestamptz - interval '2 hours'))
          and not exists (select 1 from messages m where m.contact_id = ct.id
            and (m.direction = 'inbound' or (m.channel = 'call' and (coalesce(m.call_duration_seconds, 0) >= 60
              or m.sent_at >= ${window.start} or m.sent_at > ${now}::timestamptz - interval '2 hours'))))
          and not exists (select 1 from appointments a where a.contact_id = ct.id and a.status not in ('cancelled', 'invalid'))
          and not exists (select 1 from opportunities o where o.contact_id = ct.id and o.status <> 'open')`) {
        const day = Math.floor((now.getTime() - new Date(r.created).getTime()) / 86400_000) + 1;
        c.push({
          kind: "call_again", dedupe: `call_again:${r.id}:${window.key}`, title: `Call ${name(r)} again`,
          action: `Day ${day} of ${FOLLOW_UP_DAYS}, ${r.calls === 0 ? "no calls yet" : r.calls === 1 ? "1 call so far" : `${r.calls} calls so far`}. ${t("If there is no answer, send a short text offering a free in-home water test.")}`,
          dueAt: window.end, contactId: r.id, ownerGhlUserId: r.assigned_ghl_user_id, value: avg,
        });
      }
    }

    // 10. High-intent leads (lead score 70+) nobody has reached out to in the last 3 days.
    for (const r of await tx<Any[]>`
      select ct.id, ct.full_name, ct.email, ct.phone, ct.assigned_ghl_user_id, coalesce(ls.override_score, ls.score) as score,
        (select max(sent_at) from messages m where m.contact_id = ct.id and m.direction = 'inbound') as last_inbound
      from lead_scores ls join contacts ct on ct.id = ls.contact_id
      where ls.location_id = ${locationId} and coalesce(ls.override_score, ls.score) >= 70 and ct.lifecycle = 'lead' and not ct.dnd
        and not exists (select 1 from messages o where o.contact_id = ct.id and o.direction = 'outbound' and o.sent_at > ${now}::timestamptz - interval '3 days')
        and not exists (select 1 from contact_attempts t where t.contact_id = ct.id and t.created_at > ${now}::timestamptz - interval '3 days')
        and not exists (select 1 from appointments a where a.contact_id = ct.id and a.status in ('booked', 'confirmed') and a.starts_at > ${now})`) {
      if (c.some((t) => t.contactId === r.id && (t.kind === "new_lead" || t.kind === "call_again"))) continue; // already on the list to call
      c.push({
        kind: "hot_lead", dedupe: `hot:${r.id}`, title: `Reach out to ${name(r)} (lead score ${r.score})`,
        action: t("They look ready to buy. Call, answer their questions, and offer the next open water test time."),
        dueAt: r.last_inbound ? new Date(new Date(r.last_inbound).getTime() + 60 * 60_000) : now,
        contactId: r.id, ownerGhlUserId: r.assigned_ghl_user_id, value: avg,
      });
    }

    // 11. Jobs and visits waiting for a time.
    for (const r of await tx<Any[]>`
      select w.id as job_id, w.title, w.number, w.created_at, w.due_on::text, w.total, w.assigned_ghl_user_id, ct.id, ct.full_name, ct.email, ct.phone
      from work_orders w left join contacts ct on ct.id = w.contact_id where w.location_id = ${locationId} and w.status = 'unscheduled'`) {
      c.push({
        kind: "job_to_schedule", dedupe: `job_time:${r.job_id}`, title: `Schedule ${r.title} for ${name(r)}`,
        action: `Agree a day and time, then set it on job #${r.number}.`,
        dueAt: r.due_on ? new Date(`${r.due_on}T12:00:00Z`) : new Date(new Date(r.created_at).getTime() + 24 * 3600_000),
        contactId: r.id ?? null, ownerGhlUserId: r.assigned_ghl_user_id, value: Number(r.total),
      });
    }

    // 12. Invoices nobody has sent, and sent invoices past their due date.
    for (const r of await tx<Any[]>`
      select i.id as invoice_id, i.flyra_id is not null as flyra, i.title, i.number, i.status, i.created_at, i.due_on::text, (i.total - i.amount_paid)::float as balance, ct.id, ct.full_name, ct.email, ct.phone, ct.assigned_ghl_user_id
      from invoices i join locations l on l.id = i.location_id left join contacts ct on ct.id = i.contact_id
      where i.location_id = ${locationId} and ((i.status = 'draft' and i.flyra_id is null) or (i.status = 'sent' and i.due_on < (${now}::timestamptz at time zone l.timezone)::date))`) {
      const draft = r.status === "draft";
      c.push({
        kind: draft ? "invoice_to_send" : "invoice_overdue", dedupe: `invoice_${draft ? "send" : "late"}:${r.invoice_id}`,
        title: draft ? `Send ${name(r)} invoice #${r.number}` : `Collect ${r.flyra ? `on ${r.title}` : `on invoice #${r.number}`} from ${name(r)}`,
        action: draft ? "Check it over and send it to the customer." : "Call about the balance, or record the payment if it already came in.",
        dueAt: draft ? new Date(new Date(r.created_at).getTime() + 24 * 3600_000) : new Date(`${r.due_on}T21:00:00Z`),
        contactId: r.id ?? null, ownerGhlUserId: r.assigned_ghl_user_id, value: r.balance,
      });
    }

    const owners = new Map<string, string>();
    for (const g of await tx<{ ghl_id: string; profile_id: string }[]>`
      select ghl_id, profile_id from ghl_users where location_id = ${locationId} and profile_id is not null`) owners.set(g.ghl_id, g.profile_id);

    const keys: string[] = [];
    for (const t of c) {
      const { score, reasons } = scoreTask({ kind: t.kind, dueAt: t.dueAt, now, text: t.text, potentialValue: t.value });
      keys.push(t.dedupe);
      await tx`
        insert into tasks (location_id, kind, title, recommended_action, priority_score, priority_reasons, owner_id, owner_ghl_user_id,
          due_at, contact_id, opportunity_id, appointment_id, potential_value, dedupe_key)
        values (${locationId}, ${t.kind}, ${t.title}, ${t.action}, ${score}, ${reasons},
          ${t.ownerGhlUserId ? owners.get(t.ownerGhlUserId) ?? null : null}, ${t.ownerGhlUserId}, ${t.dueAt}, ${t.contactId},
          ${t.opportunityId ?? null}, ${t.appointmentId ?? null}, ${t.value ?? null}, ${t.dedupe})
        on conflict (location_id, dedupe_key) do update set
          title = excluded.title, recommended_action = excluded.recommended_action, priority_score = excluded.priority_score,
          priority_reasons = excluded.priority_reasons, owner_id = coalesce(tasks.owner_id, excluded.owner_id), due_at = excluded.due_at,
          status = case when tasks.status = 'resolved' then 'open'
                        when tasks.status = 'snoozed' and tasks.snoozed_until < ${now} then 'open' else tasks.status end`;
    }
    const resolved = await tx`
      update tasks set status = 'resolved', completed_at = ${now}
      where location_id = ${locationId} and status in ('open', 'snoozed') and kind <> 'custom' and not (dedupe_key = any(${keys}))
      returning id`;
    return { open: keys.length, resolved: resolved.length };
  });
}
