import "server-only";
import type { Tx } from "@/lib/db";
import type { Range } from "@/lib/metrics/registry";

export type SourceRow = {
  source: string;
  campaign: string | null;
  leads: number;
  booked: number;
  sold: number;
  revenue: number;
  spend: number;
};

export type SpendRow = { source: string; campaign: string; amount: number };

/**
 * Spend that falls in the range, by source and campaign. A month's spend is spread evenly over its days; for the
 * current month over the days so far, because people enter what they have spent up to today.
 */
export async function spendInRange(tx: Tx, locationId: string, r: Range): Promise<SpendRow[]> {
  return tx<SpendRow[]>`
    with s as (
      select s.source, s.campaign, s.amount, s.month,
        greatest(s.month + 1, least((s.month + interval '1 month')::date, (now() at time zone l.timezone)::date + 1)) as until,
        (${r.from}::timestamptz at time zone l.timezone)::date as d0, (${r.to}::timestamptz at time zone l.timezone)::date as d1
      from marketing_spend s join locations l on l.id = s.location_id where s.location_id = ${locationId}
    )
    select min(source) as source, min(campaign) as campaign, sum(amount * (least(d1, until) - greatest(d0, month)) / (until - month))::float as amount
    from s where least(d1, until) > greatest(d0, month) group by lower(source), lower(campaign)`;
}

/** Leads created in the range, what became of them, and what their source cost. Grouped by source, or by source and campaign. */
export async function leadSources(tx: Tx, locationId: string, r: Range, byCampaign = false): Promise<SourceRow[]> {
  const leads = await tx<Omit<SourceRow, "spend">[]>`
    select min(source) as source, min(campaign) as campaign, count(*)::int as leads, sum(booked)::int as booked, sum(sold)::int as sold, sum(revenue)::float as revenue
    from (
      select coalesce(nullif(trim(coalesce(la.first_source, c.source)), ''), 'Unknown') as source,
        ${byCampaign ? tx`coalesce(trim(la.first_campaign), '')` : tx`''`} as campaign,
        (exists (select 1 from appointments a where a.contact_id = c.id and a.status <> 'invalid' and a.kind not in ('installation', 'service')))::int as booked,
        (select count(*) from opportunities o where o.contact_id = c.id and o.status = 'won') as sold,
        (select coalesce(sum(o.monetary_value), 0) from opportunities o where o.contact_id = c.id and o.status = 'won') as revenue
      from contacts c left join lead_attribution la on la.contact_id = c.id
      where c.location_id = ${locationId} and c.lifecycle not in ('archived', 'not_lead')
        and coalesce(c.ghl_created_at, c.created_at) >= ${r.from} and coalesce(c.ghl_created_at, c.created_at) < ${r.to}
    ) x group by lower(source), lower(campaign)`;
  return mergeSpend(leads, await spendInRange(tx, locationId, r), byCampaign);
}

/** Adds spend to the lead rows. A source with spend but no leads still gets a row: that is money with nothing to show. */
export function mergeSpend(leads: Omit<SourceRow, "spend">[], spend: SpendRow[], byCampaign: boolean): SourceRow[] {
  const key = (source: string, campaign: string | null) => `${source.toLowerCase()}|${byCampaign ? (campaign ?? "").toLowerCase() : ""}`;
  const out = new Map<string, SourceRow>();
  for (const l of leads) out.set(key(l.source, l.campaign), { ...l, campaign: byCampaign ? l.campaign || null : null, spend: 0 });
  for (const s of spend) {
    const k = key(s.source, s.campaign);
    const row = out.get(k) ?? { source: s.source, campaign: byCampaign ? s.campaign || null : null, leads: 0, booked: 0, sold: 0, revenue: 0, spend: 0 };
    row.spend += s.amount;
    out.set(k, row);
  }
  return [...out.values()];
}
