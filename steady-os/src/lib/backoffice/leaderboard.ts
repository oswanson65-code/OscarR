import "server-only";
import type { Tx } from "@/lib/db";

export const PERIODS = { today: "Today", week: "This week", month: "This month", year: "This year" } as const;
export type Period = keyof typeof PERIODS;
export type Leader = { id: string; name: string; deals: number; sold: number; prev: number };
const UNIT = { today: "day", week: "week", month: "month", year: "year" } as const;

/** Who sold what in the period, next to the same stretch of the period before (the first 12 days of last month, on the 12th). */
export async function leaders(tx: Tx, loc: string, tz: string, period: Period) {
  const u = UNIT[period];
  const step = `1 ${u}`;
  const [b] = await tx<{ f: Date; pf: Date; pt: Date }[]>`with n as (select now() at time zone ${tz} as l)
    select date_trunc(${u}, l) at time zone ${tz} as f, (date_trunc(${u}, l) - ${step}::interval) at time zone ${tz} as pf,
      least(l - ${step}::interval, date_trunc(${u}, l)) at time zone ${tz} as pt from n`;
  const sales = await tx<Leader[]>`
    select coalesce(o.assigned_ghl_user_id, '') as id, coalesce(max(g.name), 'Nobody assigned') as name, count(*) filter (where o.won_at >= ${b.f})::int as deals,
      coalesce(sum(o.monetary_value) filter (where o.won_at >= ${b.f}), 0)::float as sold, coalesce(sum(o.monetary_value) filter (where o.won_at < ${b.pt}), 0)::float as prev
    from opportunities o left join ghl_users g on g.location_id = o.location_id and g.ghl_id = o.assigned_ghl_user_id
    where o.location_id = ${loc} and o.status = 'won' and (o.won_at >= ${b.f} or (o.won_at >= ${b.pf} and o.won_at < ${b.pt}))
    group by 1 order by sold desc, deals desc, name`;
  const total = sales.reduce((s, r) => s + r.sold, 0);
  const prev = sales.reduce((s, r) => s + r.prev, 0);
  return { from: b.f, sales: sales.filter((r) => r.deals > 0), total, prev, change: prev > 0 ? (total - prev) / prev : null };
}

export async function technicians(tx: Tx, loc: string, from: Date) {
  return tx<{ id: string; name: string; jobs: number; installs: number }[]>`
    select coalesce(w.assigned_ghl_user_id, '') as id, coalesce(max(g.name), 'Nobody assigned') as name, count(*)::int as jobs, count(*) filter (where w.kind = 'installation')::int as installs
    from work_orders w left join ghl_users g on g.location_id = w.location_id and g.ghl_id = w.assigned_ghl_user_id
    where w.location_id = ${loc} and w.status = 'completed' and w.completed_at >= ${from} group by 1 order by jobs desc, name`;
}
