import { requestNow } from "@/lib/server/format";
import Link from "next/link";
import { ArrowUpRight, Clock3, PhoneCall, Plug } from "lucide-react";
import { requirePage } from "@/lib/auth/context";
import { say } from "@/lib/company/profile";
import { withUser } from "@/lib/db";
import { METRICS, formatMetric, readable, type MetricDef } from "@/lib/metrics/definitions";
import { COMPUTE, previousRange } from "@/lib/metrics/registry";
import { resolveRange, PRESETS } from "@/lib/metrics/range";
import { Badge, Card, PageHeader } from "@/components/ui/basic";
import { cn } from "@/lib/ui/cn";
import { localToday } from "@/lib/backoffice/flow";
import { usd } from "@/lib/backoffice/types";
import { GrowthSimulator } from "./simulator";
import { RangePicker } from "../dashboard/range-picker";

export const metadata = { title: "Reports" };

type Value = { def: MetricDef; value: number | null; prev: number | null; target: number | null };

export default async function ReportsPage({ searchParams }: { searchParams: Promise<{ range?: string; from?: string; to?: string }> }) {
  const ctx = await requirePage("dashboard.view");
  const sales = ctx.permissions.has("pipeline.view");
  const sp = await searchParams;
  const loc = ctx.location.id;
  const tz = ctx.location.timezone;

  const data = await withUser(ctx.userId, async (tx) => {
    const { range, label, preset } = await resolveRange(tx, tz, sp.range, sp.from, sp.to);
    const prevR = previousRange(range);
    const targets = Object.fromEntries((await tx<{ metric_id: string; target: number }[]>`
      select metric_id, target::float from metric_targets where location_id = ${loc} and period = 'month'`).map((t) => [t.metric_id, t.target]));
    // Sent together on one connection, so the page waits for one round trip instead of one per number.
    const values: Value[] = await Promise.all(METRICS.filter((m) => m.status === "live" && readable(m.id, ctx.permissions)).map(async (def) => {
      const fn = COMPUTE[def.id];
      const [value, prev] = await Promise.all([fn(tx, loc, range), def.snapshot ? null : fn(tx, loc, prevR)]);
      return { def, value, prev, target: targets[def.id] ?? null };
    }));
    // Actual 90-day rates to seed the growth simulator.
    const now = requestNow();
    const ninety = { from: new Date(now - 90 * 86400_000), to: new Date(now) };
    const [bookingRate, showRate, closeRate, avgSale, costPerLead, [costs]] = await Promise.all([
      COMPUTE.booking_rate(tx, loc, ninety), COMPUTE.show_rate(tx, loc, ninety), COMPUTE.close_rate(tx, loc, ninety), COMPUTE.avg_won_value(tx, loc, ninety),
      COMPUTE.cost_per_lead(tx, loc, ninety), tx<{ install: number | null }[]>`select direct_cost_per_install::float as install from locations where id = ${loc}`,
    ]);
    const actual = { bookingRate, showRate, closeRate, avgSale, costPerLead, directCostPerInstall: costs.install };
    const today = await localToday(tx, loc);
    const aging = await tx<{ days: number; owed: number }[]>`
      select (${today}::date - due_on)::int as days, (total - amount_paid)::float as owed from invoices where location_id = ${loc} and status = 'sent' and total > amount_paid`;
    // Recurring revenue at the end of each of the last 12 months, from when plans started and were cancelled.
    const recurring = await tx<{ month: string; mrr: number }[]>`
      with m as (select generate_series(date_trunc('month', ${today}::date) - interval '11 months', date_trunc('month', ${today}::date), interval '1 month') as f)
      select to_char(m.f, 'YYYY-MM-DD') as month, coalesce((select sum(p.price / p.bill_every_months) from service_plans p where p.location_id = ${loc}
        and p.start_on <= least(${today}::date, (m.f + interval '1 month - 1 day')::date)
        and (p.cancelled_at is null or p.cancelled_at >= (m.f + interval '1 month') at time zone ${tz}))::float, 0) as mrr from m order by m.f`;
    return { range, label, preset, values, actual, aging: [...aging], recurring: [...recurring] };
  });

  const qs = (id: string) => `/dashboard/metric/${id}?from=${data.range.from.toISOString()}&to=${data.range.to.toISOString()}&label=${encodeURIComponent(data.label)}`;
  const v = Object.fromEntries(data.values.map((x) => [x.def.id, x])) as Record<string, Value>;
  const pending = METRICS.filter((m) => m.status === "needs_integration");

  return (
    <div className="space-y-5 md:space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4 [&>div:first-child]:mb-0">
        <PageHeader title="Reports" description={`${data.label}. Open any number to see the records behind it.`} />
        <RangePicker current={data.preset} presets={PRESETS} base="/reports" />
      </div>

      <div className="grid grid-cols-2 gap-3 md:gap-4 xl:grid-cols-4">
        {["won_value", "collected_revenue", "outstanding_revenue", "mrr"].filter((id) => v[id] && v[id].value !== null).map((id) => <MetricTile key={id} v={v[id]} href={qs(id)} />)}
      </div>

      <div className="grid grid-cols-2 gap-3 empty:hidden md:gap-4 xl:grid-cols-4">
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

      {sales && <div className="grid gap-4 lg:grid-cols-3">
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
            <p className="text-[12.5px] text-muted">{say("Fast replies win water tests", ctx.company)}</p>
          </div>
          <div className="flex flex-1 flex-col gap-2 px-3 pb-3">
            {v.lead_response_time && <SideStat icon={<Clock3 className="size-4" />} v={v.lead_response_time} href={qs("lead_response_time")} />}
            {v.lead_contact_rate && <SideStat icon={<PhoneCall className="size-4" />} v={v.lead_contact_rate} href={qs("lead_contact_rate")} />}
          </div>
        </Card>
      </div>}

      {ctx.permissions.has("billing.view") && (
        <div className="grid gap-4 lg:grid-cols-2">
          <Card className="p-5">
            <h2 className="text-[15px] font-semibold tracking-[-0.01em]">Money owed to you</h2>
            <p className="mb-4 text-[12.5px] text-muted">Unpaid invoices by how late they are</p>
            <BarList rows={buckets(data.aging)} />
            <Link href="/invoices?status=overdue" className="mt-4 inline-block text-[13px] font-medium text-primary hover:underline">Open overdue invoices</Link>
          </Card>
          <Card className="p-5">
            <h2 className="text-[15px] font-semibold tracking-[-0.01em]">Recurring revenue</h2>
            <p className="mb-4 text-[12.5px] text-muted">Per month from service plans, last 12 months</p>
            {data.recurring.every((r) => r.mrr === 0) ? <p className="text-[13.5px] text-muted">Start your first plan on the Service plans page and its growth shows here.</p> : <MonthBars rows={data.recurring} />}
          </Card>
        </div>
      )}

      {sales && <GrowthSimulator actual={data.actual} />}

      <details className="group rounded-2xl border bg-surface shadow-card">
        <summary className="flex cursor-pointer list-none items-center gap-3 px-5 py-4 [&::-webkit-details-marker]:hidden">
          <span className="grid size-8 place-items-center rounded-lg bg-surface-muted text-muted"><Plug className="size-4" /></span>
          <span className="min-w-0 flex-1">
            <span className="block text-[14px] font-medium">{pending.length} more metrics unlock with integrations</span>
            <span className="block text-[12.5px] text-muted">Return on ad spend, gross profit and net profit. Hidden until real data exists, so nothing reads as a fake zero.</span>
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
          <span className="block h-full rounded-full bg-primary" style={{ width: `${pct}%` }} />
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

function buckets(rows: { days: number; owed: number }[]) {
  const b: [string, (d: number) => boolean][] = [["Not due, or no date", (d) => d <= 0], ["1 to 30 days late", (d) => d > 0 && d <= 30], ["31 to 60 days late", (d) => d > 30 && d <= 60], ["61 to 90 days late", (d) => d > 60 && d <= 90], ["Over 90 days late", (d) => d > 90]];
  return b.map(([label, is]) => { const hit = rows.filter((r) => is(r.days)); return { label, value: hit.reduce((s, r) => s + r.owed, 0), n: hit.length }; });
}

function BarList({ rows }: { rows: { label: string; value: number; n: number }[] }) {
  const max = Math.max(1, ...rows.map((r) => r.value));
  return (
    <ul className="space-y-3">
      {rows.map((r) => (
        <li key={r.label} className="grid grid-cols-[8.5rem_minmax(0,1fr)_5.5rem] items-center gap-3 text-[13px]" title={`${r.n} invoice${r.n === 1 ? "" : "s"}`}>
          <span className="text-muted">{r.label}</span>
          <span className="h-3 rounded-r-[4px] bg-surface-muted"><span className="block h-full rounded-r-[4px] bg-primary" style={{ width: `${(r.value / max) * 100}%` }} /></span>
          <span className="tabular text-right font-medium">{usd(r.value)}</span>
        </li>
      ))}
    </ul>
  );
}

function MonthBars({ rows }: { rows: { month: string; mrr: number }[] }) {
  const max = Math.max(1, ...rows.map((r) => r.mrr));
  const name = (iso: string, long = false) => new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC", month: long ? "long" : "narrow", ...(long && { year: "numeric" }) });
  return (
    <ul className="flex h-44 items-stretch gap-1.5">
      {rows.map((r, i) => (
        <li key={r.month} className="group relative flex min-w-0 flex-1 flex-col justify-end" tabIndex={0} aria-label={`${name(r.month, true)}: ${usd(r.mrr)}`}>
          <span className={cn("tabular pointer-events-none mb-1 whitespace-nowrap text-center text-[11.5px] font-semibold", i === rows.length - 1 ? "self-end" : "self-center opacity-0 group-hover:opacity-100 group-focus:opacity-100")}>{formatMetric(r.mrr, "currency")}</span>
          <span className="block w-full max-w-10 self-center rounded-t-[4px] bg-primary" style={{ height: `${(r.mrr / max) * 72}%` }} />
          <span className="border-t pt-1.5 text-center text-[11px] text-muted" aria-hidden>{name(r.month)}</span>
        </li>
      ))}
    </ul>
  );
}
