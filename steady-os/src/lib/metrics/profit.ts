/** Unit economics of a lead source. Pure, so the page, Steady AI and the tests share one definition. */
export type Economics = { leads: number; booked: number; sold: number; revenue: number; spend: number };

/** Contribution profit = booked revenue − ad spend − (systems sold × direct cost per install). Overhead is not included. */
export function economics(r: Economics, directCostPerInstall: number | null) {
  const per = (n: number) => (r.spend > 0 && n > 0 ? r.spend / n : null);
  return {
    costPerLead: per(r.leads),
    costPerTest: per(r.booked),
    cac: per(r.sold),
    profit: r.revenue - r.spend - r.sold * (directCostPerInstall ?? 0),
  };
}

export function totals(rows: Economics[]): Economics {
  const t = { leads: 0, booked: 0, sold: 0, revenue: 0, spend: 0 };
  for (const r of rows) for (const k of Object.keys(t) as (keyof Economics)[]) t[k] += r[k];
  return t;
}
