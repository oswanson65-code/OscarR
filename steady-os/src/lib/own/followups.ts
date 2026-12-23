import "server-only";
import { loadCompany } from "@/lib/company/load";
import { words, type Company } from "@/lib/company/profile";
import { withSystem, type Tx } from "@/lib/db";
import { createSystemApproval } from "@/lib/ai/approvals";
import { notifyTeam, publicUrl } from "@/lib/backoffice/flow";
import { queueMessage } from "@/lib/backoffice/run";
import { fillTemplate, inQuietHours, pickChannel, type ContactReach } from "@/lib/followup/compliance";
import { loadReach } from "@/lib/followup/recommend";
import { dueStep, dueVisitStep, schedules, STEP_DAYS, type ScheduleId } from "@/lib/own/schedules";
import { activeSchedules, loadChannels, type ChannelSettings } from "@/lib/own/settings";

type Any = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
type Loc = { id: string; organization_id: string; timezone: string; is_demo: boolean; qs: string; qe: string; company: Company };
type Due = { schedule: ScheduleId; step: number; key: string; contactId: string; vars: Record<string, string>; reason: string };
type Missed = Pick<Due, "schedule" | "step" | "key" | "contactId">;

/** Every location with follow-ups on. The cron calls this, so schedules keep time while nobody has the app open. */
export async function runAllFollowups(now = new Date()) {
  const locs = await withSystem((tx) => tx<{ location_id: string }[]>`select location_id from channel_settings where followup_mode <> 'off'`);
  for (const l of locs) await runFollowups(l.location_id, now).catch((e) => console.error("follow-ups failed for a location", e));
}

/**
 * Sends (or asks to send) every follow-up step that is due. Nothing is planned ahead: each run looks at where the
 * customer is now, so a reply, a booking or an opt-out stops a schedule by itself. Only people who came in after a
 * schedule was turned on are included.
 */
export async function runFollowups(locationId: string, now = new Date()): Promise<number> {
  return withSystem(async (tx) => {
    await tx`select pg_advisory_xact_lock(hashtextextended(${"followups:" + locationId}, 0))`;
    const s = await loadChannels(tx, locationId);
    const on = activeSchedules(s);
    if (on.size === 0) return 0;
    const [loc] = await tx<Omit<Loc, "company">[]>`select l.id, l.organization_id, l.timezone, l.is_demo, l.quiet_hours_start::text as qs, l.quiet_hours_end::text as qe from locations l where l.id = ${locationId}`;
    const company = await loadCompany(tx, locationId), plan = schedules(company);
    // Wait for morning rather than queue: by then the customer may have replied or cancelled.
    if (inQuietHours(now, loc.timezone, loc.qs, loc.qe)) return 0;

    const { due, missed } = await findDue(tx, { ...loc, company }, s, on, now);
    const log = (d: Missed, outcome: string, reason: string) => tx`insert into followup_sends (location_id, contact_id, schedule, step, dedupe_key, outcome, reason)
      values (${loc.id}, ${d.contactId}, ${d.schedule}, ${d.step}, ${d.key}, ${outcome}, ${reason}) on conflict do nothing`;
    for (const m of missed) await log(m, "skipped", "A later step was already due.");
    const reach = await loadReach(tx, due.map((d) => d.contactId));
    let made = 0, waiting = 0;
    for (const d of due.slice(0, 100)) {
      const r = reach.get(d.contactId)!;
      // They booked the visit, so its reminders don't count against the limit on unanswered messages.
      const limited: ContactReach = d.schedule === "water_test" ? { ...r, outboundSinceReply: [] } : r;
      // Asked on the booking page and left unticked: email only.
      const { channel, check } = pickChannel(r.consent.sms === "unknown" ? { ...limited, phone: null } : limited, now);
      if (!check.ok) {
        // Messaged recently: this step waits for a later run. An opt-out or no way to reach them ends it.
        if (!pickChannel({ ...limited, outboundSinceReply: [] }, now).check.ok) await log(d, "skipped", check.reason);
        continue;
      }
      const body = fillTemplate(s.followups[d.schedule].texts[d.step], { company: company.name, ...d.vars });
      const subject = channel === "email" ? `${d.schedule === "quote" ? "Your estimate" : `Your ${words(company).visit}`} with ${company.name}` : undefined;
      if (s.followupMode === "approve") {
        await createSystemApproval(tx, { id: loc.id, organizationId: loc.organization_id }, {
          kind: "send_message", source: "automation", contactId: d.contactId, title: `${plan[d.schedule].name}: ${d.vars.first_name}`, summary: d.reason, payload: { contactId: d.contactId, channel, body, subject },
        });
        waiting++;
      } else await queueMessage(tx, loc, { contactId: d.contactId, channel, body, subject, sentBy: null, sendAt: now, now });
      await log(d, s.followupMode === "approve" ? "needs_approval" : "sent", d.reason);
      // One message per person per run, whatever they are part of.
      reach.set(d.contactId, { ...r, outboundSinceReply: [now, ...r.outboundSinceReply] });
      made++;
    }
    if (waiting > 0) await notifyTeam(tx, loc.id, "ai.approve", "approval", `${waiting} follow-up${waiting === 1 ? "" : "s"} waiting for approval`, "From your follow-up schedules.", "/approvals");
    return made;
  });
}

async function findDue(tx: Tx, loc: Loc, s: ChannelSettings, on: Set<ScheduleId>, now: Date) {
  const due: Due[] = [], missed: Missed[] = [], plan = schedules(loc.company);
  const doneFor = async (keys: string[]) => new Set((await tx<{ k: string }[]>`select dedupe_key as k from followup_sends where location_id = ${loc.id} and dedupe_key = any(${keys})`).map((r) => r.k));
  const first = (r: Any) => r.first_name ?? "there";
  const byDays = async (schedule: "new_lead" | "quote", rows: Any[], vars: (r: Any) => Record<string, string>) => {
    const days = STEP_DAYS[schedule];
    const key = (r: Any, i: number) => `${schedule}:${r.key}:${i}`;
    const done = await doneFor(rows.flatMap((r) => days.map((_, i) => key(r, i))));
    for (const r of rows) {
      const next = dueStep(days, r.start, now, (i) => done.has(key(r, i)));
      if (!next) continue;
      for (const i of next.missed) missed.push({ schedule, step: i, key: key(r, i), contactId: r.contact_id });
      if (next.step >= 0) due.push({ schedule, step: next.step, key: key(r, next.step), contactId: r.contact_id, vars: { first_name: first(r), ...vars(r) }, reason: `${plan[schedule].name}, ${plan[schedule].steps[next.step].label.toLowerCase()}.` });
    }
  };

  if (on.has("water_test")) {
    const rows = await tx<Any[]>`select a.id, a.contact_id, a.starts_at, coalesce(a.ghl_created_at, a.created_at) as booked_at, c.first_name from appointments a join contacts c on c.id = a.contact_id
      where a.location_id = ${loc.id} and a.kind = 'water_test' and a.status in ('booked', 'confirmed') and a.starts_at > ${now} and coalesce(a.ghl_created_at, a.created_at) >= ${s.followups.water_test.since}`;
    const key = (r: Any, i: number) => `water_test:${r.id}:${r.starts_at.getTime()}:${i}`;
    const done = await doneFor(rows.flatMap((r) => [0, 1, 2].map((i) => key(r, i))));
    const fmt = (d: Date, o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-US", { timeZone: loc.timezone, ...o }).format(d);
    for (const r of rows) {
      const step = dueVisitStep(r.booked_at, r.starts_at, now, (i) => done.has(key(r, i)));
      if (step === null) continue;
      due.push({ schedule: "water_test", step, key: key(r, step), contactId: r.contact_id, reason: `${words(loc.company).Visit} ${fmt(r.starts_at, { weekday: "long", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}.`,
        vars: { first_name: first(r), time: fmt(r.starts_at, { weekday: "long", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }), clock: fmt(r.starts_at, { hour: "numeric", minute: "2-digit" }) } });
    }
  }
  if (on.has("quote")) {
    await byDays("quote", await tx<Any[]>`select e.id as key, e.contact_id, e.sent_at as start, e.public_token, c.first_name from estimates e join contacts c on c.id = e.contact_id
      where e.location_id = ${loc.id} and e.status in ('sent', 'viewed') and e.sent_at >= ${s.followups.quote.since} and e.sent_at > ${now}::timestamptz - interval '17 days'
        and not exists (select 1 from messages m where m.contact_id = c.id and m.direction = 'inbound' and m.sent_at > e.sent_at)
        -- Two open estimates: follow up on the newest one only.
        and not exists (select 1 from estimates n where n.contact_id = e.contact_id and n.status in ('sent', 'viewed', 'accepted') and n.sent_at > e.sent_at)`, (r) => ({ link: publicUrl("e", r.public_token) }));
  }
  if (on.has("new_lead")) {
    await byDays("new_lead", await tx<Any[]>`select c.id as key, c.id as contact_id, c.first_name, coalesce(c.ghl_created_at, c.created_at) as start from contacts c
      where c.location_id = ${loc.id} and c.lifecycle = 'lead' and coalesce(c.ghl_created_at, c.created_at) >= ${s.followups.new_lead.since} and coalesce(c.ghl_created_at, c.created_at) > ${now}::timestamptz - interval '17 days'
        -- The form that made them a lead is not a reply.
        and not exists (select 1 from messages m where m.contact_id = c.id and m.direction = 'inbound'
          and not (coalesce(m.provider, '') in ('website', 'meta') and m.sent_at < coalesce(c.ghl_created_at, c.created_at) + interval '10 minutes'))
        and not exists (select 1 from contact_attempts t where t.contact_id = c.id and t.outcome = 'reached')
        and not exists (select 1 from appointments a where a.contact_id = c.id and a.status <> 'invalid')
        and not exists (select 1 from estimates e where e.contact_id = c.id and e.status <> 'draft')
        and not exists (select 1 from opportunities o where o.contact_id = c.id and o.status in ('won', 'lost'))`, () => ({}));
  }
  return { due, missed };
}
