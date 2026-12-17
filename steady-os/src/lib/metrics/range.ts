import "server-only";
import type { Tx } from "@/lib/db";
import type { Range } from "@/lib/metrics/registry";

export const PRESETS = {
  "7d": "Last 7 days",
  "30d": "Last 30 days",
  mtd: "Month to date",
  last_month: "Last month",
  qtd: "Quarter to date",
  ytd: "Year to date",
} as const;
export type Preset = keyof typeof PRESETS;

/** Resolves a preset (or custom from/to dates) into exact instants using the location's time zone. */
export async function resolveRange(tx: Tx, tz: string, preset: string | undefined, from?: string, to?: string): Promise<{ range: Range; label: string; preset: Preset | "custom" }> {
  const iso = /^\d{4}-\d{2}-\d{2}$/;
  if (from && to && iso.test(from) && iso.test(to) && from <= to) {
    const [r] = await tx<{ f: Date; t: Date }[]>`
      select (${from}::date)::timestamp at time zone ${tz} as f, ((${to}::date) + 1)::timestamp at time zone ${tz} as t`;
    return { range: { from: r.f, to: r.t }, label: `${from} to ${to}`, preset: "custom" };
  }
  const p: Preset = preset && preset in PRESETS ? (preset as Preset) : "30d";
  const [r] = await tx<{ f: Date; t: Date }[]>`
    with n as (select now() at time zone ${tz} as local)
    select
      case ${p}
        when '7d' then (date_trunc('day', local) - interval '6 days')
        when '30d' then (date_trunc('day', local) - interval '29 days')
        when 'mtd' then date_trunc('month', local)
        when 'last_month' then date_trunc('month', local) - interval '1 month'
        when 'qtd' then date_trunc('quarter', local)
        else date_trunc('year', local)
      end at time zone ${tz} as f,
      case ${p}
        when 'last_month' then date_trunc('month', local) at time zone ${tz}
        else (date_trunc('day', local) + interval '1 day') at time zone ${tz}
      end as t
    from n`;
  return { range: { from: r.f, to: r.t }, label: PRESETS[p], preset: p };
}
