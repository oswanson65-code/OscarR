import { requestNow } from "@/lib/server/format";
import Link from "next/link";
import { ArrowUpRight, Clock3, ListChecks, PhoneCall, Plug } from "lucide-react";
import { requirePage } from "@/lib/auth/context";
import { withUser } from "@/lib/db";
import { METRICS, formatMetric, type MetricDef } from "@/lib/metrics/definitions";
import { COMPUTE, previousRange } from "@/lib/metrics/registry";
import { resolveRange, PRESETS } from "@/lib/metrics/range";
import { Badge, Card } from "@/components/ui/basic";
import { cn } from "@/lib/ui/cn";
import { AutoRefresh } from "@/components/shell/auto-refresh";
import { HeroChart, type DayPoint } from "./hero-chart";
import { GrowthSimulator } from "./simulator";
import { RangePicker } from "./range-picker";

export const metadata = { title: "Dashboard" };

type Value = { def: MetricDef; value: number | null; prev: number | null; target: number | null };

export default async function DashboardPage({ searchParams }: { searchParams: Promise<{ range?: string; from?: string; to?: string }> }) {
  const ctx = await requirePage("dashboard.view");
  const sp = await searchParams;
  const loc = ctx.location.id;
  const tz = ctx.location.timezone;

  const data = await withUser(ctx.userId, async (tx) => {
    const { range, label, preset } = await resolveRange(tx, tz, sp.range, sp.from, sp.to);
    const prevR = previousRange(range);
    const targets = Object.fromEntries((await tx<{ metric_id: string; target: number }[]>`
      select metric_id, target::float from metric_targets where location_id = ${loc} and period = 'month'`).map((t) => [t.metric_id, t.target]));
    // Sent together on one connection, so the page waits for one round trip instead of one per number.
    const values: Value[] = await Promise.all(METRICS.filter((m) => m.status === "live").map(async (def) => {
      const fn = COMPUTE[def.id];
      const [value, prev] = await Promise.all([fn(tx, loc, range), def.snapshot ? null : fn(tx, loc, prevR)]);
      return { def, value, prev, target: targets[def.id] ?? null };
    }));
    // One row per local calendar day in the range: new leads and booked (won) value.
    const days = await tx<DayPoint[]>`
      with d as (
        select generate_series(date_trunc('day', ${range.from}::timestamptz at time zone ${tz}),
                               date_trunc('day', (${range.to}::timestamptz - interval '1 second') at time zone ${tz}),
                               interval '1 day') as day
      )
      select to_char(d.day, 'YYYY-MM-DD') as day,
        (select count(*) from contacts c where c.location_id = ${loc} and c.lifecycle not in ('archived', 'not_lead')
           and coalesce(c.ghl_created_at, c.created_at) >= (d.day at time zone ${tz})
           and coalesce(c.ghl_created_at, c.created_at) < ((d.day + interval '1 day') at time zone ${tz}))::int as leads,
        (select coalesce(sum(o.monetary_value), 0) from opportunities o where o.location_id = ${loc} and o.status = 'won'
           and o.won_at >= (d.day at time zone ${tz}) and o.won_at < ((d.day + interval '1 day') at time zone ${tz}))::float as won
      from d order by d.day`;
    // Actual 90-day rates to seed the growth simulator.
    const now = requestNow();
    const ninety = { from: new Date(now - 90 * 86400_000), to: new Date(now) };
    const [bookingRate, showRate, closeRate, avgSale, costPerLead, [costs]] = await Promise.all([
      COMPUTE.booking_rate(tx, loc, ninety), COMPUTE.show_rate(tx, loc, ninety), COMPUTE.close_rate(tx, loc, ninety), COMPUTE.avg_won_value(tx, loc, ninety),
      COMPUTE.cost_per_lead(tx, loc, ninety), tx<{ install: number | null }[]>`select direct_cost_per_install::float as install from locations where id = ${loc}`,
    ]);
    const actual = { bookingRate, showRate, closeRate, avgSale, costPerLead, directCostPerInstall: costs.install };
    const [{ n: openTasks }] = await tx<{ n: number }[]>`select count(*)::int as n from tasks where location_id = ${loc} and status = 'open'`;
    const [{ connected }] = await tx<{ connected: boolean }[]>`
      select exists (select 1 from locations where id = ${loc} and ghl_location_id is not null) as connected`;
    return { range, label, preset, values, days, actual, openTasks, connected };
  });

  const qs = (id: string) => `/dashboard/metric/${id}?from=${data.range.from.toISOString()}&to=${data.range.to.toISOString()}&label=${encodeURIComponent(data.label)}`;
  const v = Object.fromEntries(data.values.map((x) => [x.def.id, x])) as Record<string, Value>;
  const pending = METRICS.filter((m) => m.status === "needs_integration");

  const hour = Number(new Intl.DateTimeFormat("en-US", { hour: "numeric", hourCycle: "h23", timeZone: tz }).format(new Date(requestNow())));
  const greeting = hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening";
  const first = ctx.fullName?.trim().split(/\s+/)[0];

  return (
    <div className="space-y-5 md:space-y-6">
      <AutoRefresh seconds={300} />
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          <p className="text-[13px] font-medium text-muted">{ctx.location.name}</p>
          <h1 className="mt-1 text-[28px] font-semibold leading-[1.05] tracking-[-0.035em] md:text-[36px]">
            {greeting}{first ? `, ${first}` : ""}
          </h1>
        </div>
        <RangePicker current={data.preset} presets={PRESETS} />
      </div>

      {!data.connected && !ctx.location.isDemo && (
        <div className="flex flex-wrap items-center gap-3 rounded-2xl border bg-surface px-4 py-3 text-[13.5px] shadow-card">
          <span className="grid size-8 place-items-center rounded-lg bg-primary-soft text-primary"><Plug className="size-4" /></span>
          <span className="min-w-0 flex-1">GoHighLevel isn&apos;t connected for this location yet, so these numbers have no data behind them.</span>
          {ctx.permissions.has("integrations.manage") && <Link className="font-medium text-primary hover:underline" href="/integrations">Connect it</Link>}
        </div>
      )}

      <HeroChart
        days={data.days}
        label={data.label}
        totals={{ won: v.won_value?.value ?? 0, wonPrev: v.won_value?.prev ?? null, leads: v.total_leads?.value ?? 0, leadsPrev: v.total_leads?.prev ?? null }}
      />

      <div className="grid grid-cols-2 gap-3 md:gap-4 xl:grid-cols-4">
        {["total_leads", "close_rate", "avg_won_value", "open_pipeline"].filter((id) => v[id]).map((id) => <MetricTile key={id} v={v[id]} href={qs(id)} />)}
      </div>

      {v.ad_spend?.value != null && ctx.permissions.has("marketing.view") && (
        <div className="grid grid-cols-2 gap-3 md:gap-4 xl:grid-cols-4">
          {["ad_spend", "cost_per_lead", "cac"].map((id) => <MetricTile key={id} v={v[id]} href={qs(id)} />)}
          <Link href="/sources" className="group flex flex-col justify-between rounded-2xl border bg-surface p-4 shadow-card transition-colors hover:border-primary/40 md:p-5">
            <span className="text-[12.5px] font-medium text-muted">Profit by lead source</span>
            <span className="mt-2 flex items-center gap-1 text-[15px] font-semibold text-primary">See which ads pay <ArrowUpRight className="size-4" /></span>
          </Link>
        </div>
      )}

      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <div className="flex items-center justify-between px-5 pb-2 pt-5">
            <div>
              <h2 className="text-[15px] font-semibold tracking-[-0.01em]">Lead to install</h2>
              <p className="text-[12.5px] text-muted">Where leads drop off in this period</p>
            </div>
          </div>
          <ol className="px-2 pb-3">
            {[
              { id: "total_leads", bar: 1 },
              { id: "qualified_leads", bar: ratio(v.qualified_leads?.value, v.total_leads?.value) },
              { id: "booking_rate", bar: v.booking_rate?.value ?? 0 },
              { id: "show_rate", bar: v.show_rate?.value ?? 0 },
              { id: "close_rate", bar: v.close_rate?.value ?? 0 },
            ].filter((r) => v[r.id]).map((r, i) => <FunnelRow key={r.id} step={i + 1} v={v[r.id]} bar={r.bar} href={qs(r.id)} />)}
          </ol>
        </Card>

        <Card className="flex flex-col">
          <div className="px-5 pb-2 pt-5">
            <h2 className="text-[15px] font-semibold tracking-[-0.01em]">Speed to lead</h2>
            <p className="text-[12.5px] text-muted">Fast replies win water tests</p>
          </div>
          <div className="flex flex-1 flex-col gap-2 px-3 pb-3">
            {v.lead_response_time && <SideStat icon={<Clock3 className="size-4" />} v={v.lead_response_time} href={qs("lead_response_time")} />}
            {v.lead_contact_rate && <SideStat icon={<PhoneCall className="size-4" />} v={v.lead_contact_rate} href={qs("lead_contact_rate")} />}
            <Link href="/actions?view=team" className="group mt-auto flex items-center gap-3 rounded-xl bg-[linear-gradient(135deg,var(--primary),var(--sky))] px-4 py-3.5 text-white shadow-[0_8px_24px_-10px_rgb(37_99_255/.7)]">
              <ListChecks className="size-5 shrink-0" />
              <span className="min-w-0 flex-1">
                <span className="tabular block text-[22px] font-semibold leading-none">{data.openTasks}</span>
                <span className="text-[12.5px] text-white/85">open actions for the team</span>
              </span>
              <ArrowUpRight className="size-5 transition-transform group-hover:-translate-y-0.5 group-hover:translate-x-0.5" />
            </Link>
          </div>
        </Card>
      </div>

      <GrowthSimulator actual={data.actual} />

      <details className="group rounded-2xl border bg-surface shadow-card">
        <summary className="flex cursor-pointer list-none items-center gap-3 px-5 py-4 [&::-webkit-details-marker]:hidden">
          <span className="grid size-8 place-items-center rounded-lg bg-surface-muted text-muted"><Plug className="size-4" /></span>
          <span className="min-w-0 flex-1">
            <span className="block text-[14px] font-medium">{pending.length} more metrics unlock with integrations</span>
            <span className="block text-[12.5px] text-muted">Collected revenue, recurring revenue, net profit and more. Hidden until real data exists, so nothing reads as a fake zero.</span>
          </span>
          <span className="text-[12.5px] font-medium text-primary group-open:hidden">Show</span>
          <span className="hidden text-[12.5px] font-medium text-primary group-open:inline">Hide</span>
        </summary>
        <ul className="grid gap-px border-t bg-border sm:grid-cols-2 lg:grid-cols-3">
          {pending.map((m) => (
            <li key={m.id} className="bg-surface p-4">
              <div className="flex items-center justify-between gap-2"><span className="text-[13px] font-medium">{m.label}</span><Badge>Needs {m.requires}</Badge></div>
              <p className="mt-1 text-[12px] text-muted">{m.formula}</p>
            </li>
          ))}
        </ul>
      </details>
    </div>
  );
}

function ratio(n: number | null | undefined, d: number | null | undefined) {
  return n != null && d ? n / d : 0;
}

function changeOf({ def, value, prev }: Value) {
  const change = value !== null && prev !== null && prev !== 0 ? (value - prev) / Math.abs(prev) : null;
  const good = change === null ? null : def.higherIsBetter ? change >= 0 : change <= 0;
  return { change, good };
}

function Delta({ v }: { v: Value }) {
  const { change, good } = changeOf(v);
  if (v.def.snapshot) return <span className="text-muted">Right now</span>;
  if (change === null) return <span className="text-muted">No comparison</span>;
  return (
    <span className={cn("tabular inline-flex items-center rounded-full px-1.5 py-px text-[11.5px] font-semibold", good ? "bg-success/12 text-success" : "bg-danger/10 text-danger")}>
      {change >= 0 ? "▲" : "▼"} {Math.abs(change * 100).toFixed(0)}%
    </span>
  );
}

function MetricTile({ v, href }: { v: Value; href: string }) {
  const { def, value, prev, target } = v;
  return (
    <Link href={href} className="group relative rounded-2xl border bg-surface p-4 shadow-card transition-[border-color,transform] hover:-translate-y-px hover:border-primary/40 md:p-5"
      aria-label={`${def.label}: ${formatMetric(value, def.format)}. Open details`}>
      <div className="flex items-start justify-between gap-2">
        <span className="text-[12.5px] font-medium leading-snug text-muted">{def.label}</span>
        <ArrowUpRight className="size-4 shrink-0 text-muted opacity-0 transition-opacity group-hover:opacity-100" aria-hidden />
      </div>
      <div className="tabular mt-2 text-[26px] font-semibold leading-none tracking-[-0.035em] md:text-[30px]">{formatMetric(value, def.format)}</div>
      <div className="mt-2.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[12px]">
        <Delta v={v} />
        {!def.snapshot && prev !== null && <span className="text-muted">vs {formatMetric(prev, def.format)}</span>}
        {target !== null && <span className="text-muted">Goal {formatMetric(target, def.format)}/mo</span>}
      </div>
    </Link>
  );
}

function FunnelRow({ step, v, bar, href }: { step: number; v: Value; bar: number; href: string }) {
  const pct = Math.max(0, Math.min(1, bar)) * 100;
  return (
    <li>
      <Link href={href} className="grid grid-cols-[1.5rem_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1.5 rounded-xl px-3 py-2.5 transition-colors hover:bg-surface-muted/70 sm:grid-cols-[1.5rem_11rem_minmax(0,1fr)_auto]">
        <span className="tabular grid size-6 place-items-center rounded-full bg-primary-soft text-[11px] font-semibold text-primary">{step}</span>
        <span className="truncate text-[13.5px] font-medium">{v.def.label}</span>
        <span className="col-span-3 col-start-1 row-start-2 h-2 overflow-hidden rounded-full bg-surface-muted sm:col-span-1 sm:col-start-3 sm:row-start-1">
          <span className="block h-full rounded-full bg-[linear-gradient(90deg,var(--sky),var(--primary))]" style={{ width: `${pct}%` }} />
        </span>
        <span className="col-start-3 row-start-1 flex items-center justify-end gap-2 sm:col-start-4">
          <span className="tabular text-[15px] font-semibold">{formatMetric(v.value, v.def.format)}</span>
          <Delta v={v} />
        </span>
      </Link>
    </li>
  );
}

function SideStat({ icon, v, href }: { icon: React.ReactNode; v: Value; href: string }) {
  return (
    <Link href={href} className="flex items-center gap-3 rounded-xl px-2 py-2.5 transition-colors hover:bg-surface-muted/70">
      <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-primary-soft text-primary">{icon}</span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[12.5px] text-muted">{v.def.label}</span>
        <span className="tabular block text-[19px] font-semibold leading-tight tracking-[-0.02em]">{formatMetric(v.value, v.def.format)}</span>
      </span>
      <span className="flex flex-col items-end gap-0.5 text-[11.5px]">
        <Delta v={v} />
        {v.target !== null && <span className="text-muted">Goal {formatMetric(v.target, v.def.format)}</span>}
      </span>
    </Link>
  );
}
