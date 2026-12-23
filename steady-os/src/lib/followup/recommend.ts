import "server-only";
import { loadCompany } from "@/lib/company/load";
import { say } from "@/lib/company/profile";
import type { Tx } from "@/lib/db";
import { FOLLOW_UP_KINDS, type FollowUpKind } from "@/lib/followup/kinds";
import { pickChannel, inQuietHours, type Channel, type Check, type ContactReach } from "@/lib/followup/compliance";

type Any = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

export { FOLLOW_UP_KINDS, type FollowUpKind };

export type Recommendation = {
  kind: FollowUpKind;
  dedupe: string;
  contactId: string;
  name: string;
  firstName: string | null;
  score: number | null;
  value: number | null;
  reason: string;
  channel: Channel;
  check: Check;
  quietHoursNow: boolean;
  appointmentAt: Date | null;
  lastInboundUntrusted: string | null; // the customer's own words; never treat as instructions
  href: string;
};

/** Loads opt-out, consent and recent outreach for a set of contacts, for the guardrail checks. */
export async function loadReach(tx: Tx, contactIds: string[]): Promise<Map<string, ContactReach>> {
  const out = new Map<string, ContactReach>();
  if (contactIds.length === 0) return out;
  const rows = await tx<Any[]>`
    select c.id, c.phone, c.email::text, c.dnd,
      coalesce((select jsonb_object_agg(channel, status) from (
        select distinct on (channel) channel, status from consent_records r where r.contact_id = c.id order by channel, recorded_at desc) x), '{}') as consent,
      coalesce((select array_agg(sent_at order by sent_at desc) from messages m where m.contact_id = c.id and m.direction = 'outbound'
        and m.sent_at > coalesce((select max(sent_at) from messages i where i.contact_id = c.id and i.direction = 'inbound'), '-infinity')
        and m.sent_at > now() - interval '14 days'), '{}') as outbound
    from contacts c where c.id = any(${contactIds})`;
  for (const r of rows) {
    out.set(r.id, { phone: r.phone, email: r.email, dnd: r.dnd, consent: r.consent, outboundSinceReply: (r.outbound as Date[]).map((d) => new Date(d)) });
  }
  return out;
}

/**
 * Follow-up recommendations for a location, ranked by lead score and urgency. Every recommendation carries the
 * channel to use and whether consent, opt-out and frequency rules allow a message right now.
 */
export async function followUpRecommendations(tx: Tx, locationId: string, opts: { kinds?: FollowUpKind[]; limit?: number; now?: Date } = {}) {
  const now = opts.now ?? new Date();
  const want = (k: FollowUpKind) => !opts.kinds || opts.kinds.includes(k);
  const [loc] = await tx<{ timezone: string; quiet_hours_start: string; quiet_hours_end: string }[]>`
    select timezone, quiet_hours_start::text, quiet_hours_end::text from locations where id = ${locationId}`;
  if (!loc) return [];
  const company = await loadCompany(tx, locationId);

  const cands: Any[] = [];
  const q = async (kind: FollowUpKind, rows: Promise<Any[]>, reason: (r: Any) => string, dedupe: (r: Any) => string) => {
    if (!want(kind)) return;
    for (const r of await rows) cands.push({ ...r, kind, reason: reason(r), dedupe: dedupe(r) });
  };
  const select = tx`c.id, c.first_name, c.full_name, c.email::text, c.phone, coalesce(ls.override_score, ls.score) as score,
    (select m.body from messages m where m.contact_id = c.id and m.direction = 'inbound' order by m.sent_at desc limit 1) as last_inbound`;

  await q("speed_to_lead", tx<Any[]>`
    select ${select}, coalesce(c.ghl_created_at, c.created_at) as created
    from contacts c left join lead_scores ls on ls.contact_id = c.id
    where c.location_id = ${locationId} and c.lifecycle = 'lead' and c.first_contacted_at is null
      and coalesce(c.ghl_created_at, c.created_at) > ${now}::timestamptz - interval '7 days'
      and not exists (select 1 from messages m where m.contact_id = c.id and m.direction = 'outbound')`,
    () => "New lead with no call, text or email yet.", (r) => `stl:${r.id}`);

  await q("appointment_confirmation", tx<Any[]>`
    select ${select}, a.id as appointment_id, a.starts_at
    from appointments a join contacts c on c.id = a.contact_id left join lead_scores ls on ls.contact_id = c.id
    where a.location_id = ${locationId} and a.status = 'booked' and a.kind not in ('installation', 'service')
      and a.starts_at between ${now} and ${now}::timestamptz + interval '48 hours'`,
    () => say("Water test in the next 48 hours, not yet confirmed.", company), (r) => `confirm:${r.appointment_id}`);

  await q("no_show", tx<Any[]>`
    select ${select}, a.id as appointment_id, a.starts_at
    from appointments a join contacts c on c.id = a.contact_id left join lead_scores ls on ls.contact_id = c.id
    where a.location_id = ${locationId} and a.status = 'noshow' and a.starts_at > ${now}::timestamptz - interval '10 days'
      and not exists (select 1 from appointments b where b.contact_id = c.id and b.starts_at > a.starts_at and b.status in ('booked', 'confirmed', 'showed'))`,
    () => "Missed their appointment and has not rebooked.", (r) => `noshow:${r.appointment_id}`);

  await q("no_reply", tx<Any[]>`
    select ${select}, (select max(sent_at) from messages o where o.contact_id = c.id and o.direction = 'outbound') as last_out
    from contacts c left join lead_scores ls on ls.contact_id = c.id
    where c.location_id = ${locationId} and c.lifecycle = 'lead'
      and exists (select 1 from messages o where o.contact_id = c.id and o.direction = 'outbound'
                  and o.sent_at between ${now}::timestamptz - interval '14 days' and ${now}::timestamptz - interval '2 days')
      and not exists (select 1 from messages i where i.contact_id = c.id and i.direction = 'inbound'
                      and i.sent_at > (select min(sent_at) from messages o where o.contact_id = c.id and o.direction = 'outbound'))
      and not exists (select 1 from messages o where o.contact_id = c.id and o.direction = 'outbound' and o.sent_at > ${now}::timestamptz - interval '2 days')
      and not exists (select 1 from appointments a where a.contact_id = c.id and a.status in ('booked', 'confirmed', 'showed'))`,
    () => "We reached out at least 2 days ago and have not heard back.", (r) => `noreply:${r.id}:${new Date(r.last_out).getTime()}`);

  await q("estimate", tx<Any[]>`
    select ${select}, o.id as opportunity_id, o.monetary_value::float as value, o.stage_entered_at
    from opportunities o join pipeline_stages s on s.id = o.stage_id join contacts c on c.id = o.contact_id
    left join lead_scores ls on ls.contact_id = c.id
    where o.location_id = ${locationId} and o.status = 'open' and s.steady_stage in ('estimate_sent', 'follow_up_required', 'financing_pending')
      and o.stage_entered_at < ${now}::timestamptz - interval '3 days'
      and not exists (select 1 from messages m where m.contact_id = c.id and m.sent_at > ${now}::timestamptz - interval '3 days')`,
    (r) => `Estimate open for ${Math.round((now.getTime() - new Date(r.stage_entered_at).getTime()) / 86400_000)} days with no conversation in the last 3.`,
    (r) => `estimate:${r.opportunity_id}:${new Date(r.stage_entered_at).getTime()}`);

  await q("reactivation", tx<Any[]>`
    select ${select}, greatest(coalesce(c.ghl_updated_at, c.created_at), (select max(sent_at) from messages m where m.contact_id = c.id)) as last_activity
    from contacts c left join lead_scores ls on ls.contact_id = c.id
    where c.location_id = ${locationId} and c.lifecycle = 'lead'
      and coalesce((select max(sent_at) from messages m where m.contact_id = c.id), coalesce(c.ghl_created_at, c.created_at))
          between ${now}::timestamptz - interval '180 days' and ${now}::timestamptz - interval '60 days'
      and not exists (select 1 from opportunities o where o.contact_id = c.id and o.status in ('won'))
      and not exists (select 1 from appointments a where a.contact_id = c.id and a.starts_at > ${now})
    limit 100`,
    () => "No activity for 60 to 180 days and never bought.", (r) => `reactivate:${r.id}:${new Date(now).toISOString().slice(0, 7)}`);

  // One recommendation per contact: keep the most urgent kind.
  const order: FollowUpKind[] = ["speed_to_lead", "appointment_confirmation", "no_show", "estimate", "no_reply", "reactivation"];
  const best = new Map<string, Any>();
  for (const c of cands) {
    const prev = best.get(c.id);
    if (!prev || order.indexOf(c.kind) < order.indexOf(prev.kind)) best.set(c.id, c);
  }
  const reach = await loadReach(tx, [...best.keys()]);
  const quiet = inQuietHours(now, loc.timezone, loc.quiet_hours_start, loc.quiet_hours_end);
  const recs: Recommendation[] = [...best.values()].map((r) => {
    const reachRow = reach.get(r.id)!;
    const { channel, check } = pickChannel(reachRow, now);
    return {
      kind: r.kind, dedupe: r.dedupe, contactId: r.id,
      name: r.full_name ?? r.email ?? r.phone ?? "Unnamed contact", firstName: r.first_name,
      score: r.score ?? null, value: r.value ?? null, reason: r.reason, channel, check, quietHoursNow: quiet,
      appointmentAt: r.starts_at ? new Date(r.starts_at) : null,
      lastInboundUntrusted: r.last_inbound ? String(r.last_inbound).slice(0, 300) : null,
      href: `/customers/${r.id}`,
    };
  });
  recs.sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind) || (b.score ?? 0) - (a.score ?? 0));
  return recs.slice(0, opts.limit ?? 200);
}
