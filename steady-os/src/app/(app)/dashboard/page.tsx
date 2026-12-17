import { requestNow } from "@/lib/server/format";
import Link from "next/link";
import { requirePage } from "@/lib/auth/context";
import { withUser } from "@/lib/db";
import { METRICS, formatMetric, type MetricDef } from "@/lib/metrics/definitions";
import { COMPUTE, previousRange } from "@/lib/metrics/registry";
import { resolveRange, PRESETS } from "@/lib/metrics/range";
import { Badge, Card, CardBody, CardHeader, CardTitle, PageHeader } from "@/components/ui/basic";
import { cn } from "@/lib/ui/cn";
import { TrendChart } from "./trend-chart";
import { GrowthSimulator } from "./simulator";
import { RangePicker } from "./range-picker";

export const metadata = { title: "Executive dashboard" };

type Value = { def: MetricDef; value: number | null; prev: number | null; target: number | null };

export default async function DashboardPage({ searchParams }: { searchParams: Promise<{ range?: string; from?: string; to?: string }> }) {
  const ctx = await requirePage("dashboard.view");
  const sp = await searchParams;
  const loc = ctx.location.id;

  const data = await withUser(ctx.userId, async (tx) => {
    const { range, label, preset } = await resolveRange(tx, ctx.location.timezone, sp.range, sp.from, sp.to);
    const prevR = previousRange(range);
    const targets = Object.fromEntries((await tx<{ metric_id: string; target: number }[]>`
      select metric_id, target::float from metric_targets where location_id = ${loc} and period = 'month'`).map((t) => [t.metric_id, t.target]));
    const values: Value[] = [];
    for (const def of METRICS.filter((m) => m.status === "live")) {
      const fn = COMPUTE[def.id];
      const value = await fn(tx, loc, range);
      const prev = def.snapshot ? null : await fn(tx, loc, prevR);
      values.push({ def, value, prev, target: targets[def.id] ?? null });
    }
    const weekly = await tx<{ week: string; leads: number; won: number; booked: number }[]>`
      with weeks as (
        select generate_series(date_trunc('week', now() at time zone ${ctx.location.timezone}) - interval '11 weeks',
                               date_trunc('week', now() at time zone ${ctx.location.timezone}), interval '1 week') as wk
      )
      select to_char(w.wk, 'Mon DD') as week,
        (select count(*) from contacts c where c.location_id = ${loc} and c.lifecycle <> 'archived'
           and (coalesce(c.ghl_created_at, c.created_at) at time zone ${ctx.location.timezone}) >= w.wk
           and (coalesce(c.ghl_created_at, c.created_at) at time zone ${ctx.location.timezone}) < w.wk + interval '1 week')::int as leads,
        (select coalesce(sum(o.monetary_value), 0) from opportunities o where o.location_id = ${loc} and o.status = 'won'
           and (o.won_at at time zone ${ctx.location.timezone}) >= w.wk and (o.won_at at time zone ${ctx.location.timezone}) < w.wk + interval '1 week')::float as won,
        (select count(*) from appointments a where a.location_id = ${loc} and a.status <> 'invalid' and a.kind not in ('installation', 'service')
           and (a.ghl_created_at at time zone ${ctx.location.timezone}) >= w.wk and (a.ghl_created_at at time zone ${ctx.location.timezone}) < w.wk + interval '1 week')::int as booked
      from weeks w order by w.wk`;
    // Actual 90-day rates to seed the growth simulator.
    const now = requestNow();
    const ninety = { from: new Date(now - 90 * 86400_000), to: new Date(now) };
    const actual = {
      bookingRate: await COMPUTE.booking_rate(tx, loc, ninety),
      showRate: await COMPUTE.show_rate(tx, loc, ninety),
      closeRate: await COMPUTE.close_rate(tx, loc, ninety),
      avgSale: await COMPUTE.avg_won_value(tx, loc, ninety),
    };
    const [{ n: openTasks }] = await tx<{ n: number }[]>`select count(*)::int as n from tasks where location_id = ${loc} and status = 'open'`;
    const [{ connected }] = await tx<{ connected: boolean }[]>`
      select exists (select 1 from locations where id = ${loc} and ghl_location_id is not null) as connected`;
    return { range, label, preset, values, weekly, actual, openTasks, connected };
  });

  const qs = (id: string) => `/dashboard/metric/${id}?from=${data.range.from.toISOString()}&to=${data.range.to.toISOString()}&label=${encodeURIComponent(data.label)}`;
  const groups = ["Leads", "Sales", "Revenue"] as const;
  const pending = METRICS.filter((m) => m.status === "needs_integration");

  return (
    <div className="space-y-5">
      <PageHeader title="Executive dashboard" description={`${ctx.location.name} · ${data.label}, compared with the previous period of the same length`}
        actions={<RangePicker current={data.preset} presets={PRESETS} />} />

      {!data.connected && !ctx.location.isDemo && (
        <div className="rounded-md border bg-surface px-3 py-2 text-[13px]">
          GoHighLevel is not connected for this location yet, so these numbers have no data behind them.{" "}
          {ctx.permissions.has("integrations.manage") && <Link className="text-primary hover:underline" href="/integrations">Connect it</Link>}
        </div>
      )}

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {groups.flatMap((g) => data.values.filter((v) => v.def.group === g)).map((v) => <MetricCard key={v.def.id} v={v} href={qs(v.def.id)} />)}
        <Link href="/actions?view=team" className="rounded-lg border bg-surface p-4 hover:border-ring">
          <div className="text-[12.5px] text-muted">Open actions (whole team)</div>
          <div className="tabular mt-1 text-2xl font-semibold">{data.openTasks}</div>
          <div className="mt-1 text-[12px] text-primary">Open the action center →</div>
        </Link>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card><CardHeader><CardTitle>New leads per week</CardTitle><span className="text-[12px] text-muted">Last 12 weeks</span></CardHeader>
          <CardBody><TrendChart data={data.weekly.map((w) => ({ x: w.week, y: w.leads, y2: w.booked }))} kind="count" label="Leads" label2="Appointments booked" /></CardBody></Card>
        <Card><CardHeader><CardTitle>Won value per week (booked, not collected)</CardTitle><span className="text-[12px] text-muted">Last 12 weeks</span></CardHeader>
          <CardBody><TrendChart data={data.weekly.map((w) => ({ x: w.week, y: w.won }))} kind="currency" label="Won value" /></CardBody></Card>
      </div>

      <GrowthSimulator actual={data.actual} />

      <Card>
        <CardHeader><CardTitle>Metrics waiting on integrations</CardTitle><span className="text-[12px] text-muted">Shown so nothing is mistaken for a real zero</span></CardHeader>
        <ul className="grid gap-px bg-border sm:grid-cols-2 lg:grid-cols-3">
          {pending.map((m) => (
            <li key={m.id} className="bg-surface p-3">
              <div className="flex items-center justify-between gap-2"><span className="text-[13px] font-medium">{m.label}</span><Badge>Needs {m.requires}</Badge></div>
              <p className="mt-1 text-[12px] text-muted">{m.formula}</p>
            </li>
          ))}
        </ul>
      </Card>
    </div>
  );
}

function MetricCard({ v, href }: { v: Value; href: string }) {
  const { def, value, prev, target } = v;
  const change = value !== null && prev !== null && prev !== 0 ? (value - prev) / Math.abs(prev) : null;
  const good = change === null ? null : def.higherIsBetter ? change >= 0 : change <= 0;
  return (
    <Link href={href} className="group rounded-lg border bg-surface p-4 hover:border-ring" aria-label={`${def.label}: ${formatMetric(value, def.format)}. Open details`}>
      <div className="flex items-center justify-between gap-2">
        <span className="text-[12.5px] text-muted">{def.label}</span>
        <span className="text-[11px] text-muted opacity-0 group-hover:opacity-100">Details →</span>
      </div>
      <div className="tabular mt-1 text-2xl font-semibold">{formatMetric(value, def.format)}</div>
      <div className="mt-1 flex flex-wrap items-center gap-x-2 text-[12px]">
        {def.snapshot ? <span className="text-muted">Right now</span> : change === null ? (
          <span className="text-muted">No comparison{prev !== null ? ` (prev ${formatMetric(prev, def.format)})` : ""}</span>
        ) : (
          <span className={cn("tabular", good ? "text-success" : "text-danger")}>
            {change >= 0 ? "▲" : "▼"} {Math.abs(change * 100).toFixed(0)}% <span className="text-muted">vs {formatMetric(prev, def.format)}</span>
          </span>
        )}
        {target !== null && <span className="text-muted">Target {formatMetric(target, def.format)}/mo</span>}
      </div>
    </Link>
  );
}
