import "server-only";
import { loadCompany } from "@/lib/company/load";
import { say } from "@/lib/company/profile";
import { withSystem } from "@/lib/db";
import { sanitizeWeights, scoreLead, serviceWords, type ScoreSignals } from "@/lib/scoring/lead-score";

type Any = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

/**
 * Recomputes lead scores for every non-archived contact in a location from current data. Employee overrides are
 * kept: the computed score and its reasons are refreshed underneath them, so removing an override shows the
 * up-to-date rules-based score.
 */
export async function recomputeLeadScores(locationId: string, now = new Date()) {
  return withSystem(async (tx) => {
    const [loc] = await tx<{ service_zip_codes: string[] }[]>`select service_zip_codes from locations where id = ${locationId}`;
    if (!loc) return { scored: 0 };
    const [cfg] = await tx<{ weights: unknown }[]>`select weights from lead_scoring_config where location_id = ${locationId}`;
    const weights = sanitizeWeights(cfg?.weights);
    const company = await loadCompany(tx, locationId);
    // Without its own list, a company that is not in water treatment gets no points for water words.
    const service = serviceWords(company.profile.serviceWords) ?? (company.template === "water_treatment" ? undefined : /(?!)/);

    const rows = await tx<Any[]>`
      select c.id, c.postal_code, c.customer_concerns, c.lifecycle, c.dnd,
        coalesce((select array_agg(m.body order by m.sent_at desc) from (
            select body, sent_at from messages m where m.contact_id = c.id and m.direction = 'inbound' and m.body is not null
              and m.sent_at > ${now}::timestamptz - interval '30 days' order by m.sent_at desc limit 10) m), '{}') as inbound_texts,
        (select count(*) from messages m where m.contact_id = c.id and m.direction = 'inbound'
            and m.sent_at > ${now}::timestamptz - interval '30 days')::int as inbound_30d,
        (select max(sent_at) from messages m where m.contact_id = c.id and m.direction = 'inbound') as last_inbound,
        (select min(sent_at) from messages m where m.contact_id = c.id and m.direction = 'outbound') as first_outbound,
        (select count(*) from messages m where m.contact_id = c.id and m.direction = 'outbound'
            and m.sent_at > coalesce((select max(sent_at) from messages i where i.contact_id = c.id and i.direction = 'inbound'), '-infinity'))::int as unanswered_outbound,
        exists (select 1 from appointments a where a.contact_id = c.id and a.status in ('booked', 'confirmed') and a.starts_at > ${now}) as upcoming,
        exists (select 1 from appointments a where a.contact_id = c.id and a.status = 'showed') as showed,
        exists (select 1 from appointments a where a.contact_id = c.id and a.status = 'noshow'
            and not exists (select 1 from appointments b where b.contact_id = c.id and b.starts_at > a.starts_at and b.status in ('booked', 'confirmed', 'showed'))) as noshow,
        exists (select 1 from opportunities o join pipeline_stages s on s.id = o.stage_id where o.contact_id = c.id and o.status = 'open'
            and s.steady_stage in ('estimate_sent', 'follow_up_required', 'financing_pending')) as estimate,
        coalesce((select o.status = 'lost' from opportunities o where o.contact_id = c.id order by coalesce(o.ghl_updated_at, o.updated_at) desc limit 1), false) as lost,
        exists (select 1 from opportunities o where o.contact_id = c.id and o.status = 'won') as won,
        coalesce((select bool_and(r.status = 'revoked') from (
            select distinct on (channel) channel, status from consent_records r where r.contact_id = c.id order by channel, recorded_at desc) r
          where r.channel = 'all' or r.channel in ('sms', 'email')), false)
          and exists (select 1 from consent_records r where r.contact_id = c.id) as all_revoked
      from contacts c
      where c.location_id = ${locationId} and c.lifecycle not in ('archived', 'not_lead')`;

    for (const r of rows) {
      const lastInbound = r.last_inbound ? new Date(r.last_inbound) : null;
      const signals: ScoreSignals = {
        inboundTexts: r.inbound_texts ?? [],
        concerns: r.customer_concerns,
        postalCode: r.postal_code,
        serviceZips: loc.service_zip_codes ?? [],
        inboundLast30d: r.inbound_30d,
        repliedAfterOutreach: !!(r.first_outbound && lastInbound && lastInbound > new Date(r.first_outbound)),
        outboundAttemptsNoReply: r.unanswered_outbound,
        upcomingAppointment: r.upcoming,
        showedAppointment: r.showed,
        noShowWithoutRebook: r.noshow,
        estimateStage: r.estimate,
        lostOpportunity: r.lost,
        previousCustomer: r.lifecycle === "customer" || r.won,
        daysSinceLastInbound: lastInbound ? (now.getTime() - lastInbound.getTime()) / 86400_000 : null,
        optedOut: r.dnd || r.all_revoked,
      };
      const { score, factors } = scoreLead(signals, weights, service, (l) => say(l, company));
      await tx`
        insert into lead_scores (contact_id, location_id, score, factors, computed_at)
        values (${r.id}, ${locationId}, ${score}, ${tx.json(factors as never)}, ${now})
        on conflict (contact_id) do update set score = excluded.score, factors = excluded.factors, computed_at = excluded.computed_at`;
    }
    return { scored: rows.length };
  });
}
