import Link from "next/link";
import { ChevronLeft, ChevronRight, Plug, Trophy } from "lucide-react";
import { requirePage } from "@/lib/auth/context";
import { withUser } from "@/lib/db";
import { formatMetric } from "@/lib/metrics/definitions";
import { COMPUTE, previousRange } from "@/lib/metrics/registry";
import { resolveRange, PRESETS } from "@/lib/metrics/range";
import { localToday } from "@/lib/backoffice/flow";
import { leaders } from "@/lib/backoffice/leaderboard";
import { addDays, agenda, dayName } from "@/lib/backoffice/schedule";
import { Badge, Card } from "@/components/ui/basic";
import { cn } from "@/lib/ui/cn";
import { displayName, inTz, money, relative, requestNow } from "@/lib/server/format";
import { AutoRefresh } from "@/components/shell/auto-refresh";
import { HeroChart, type DayPoint } from "./hero-chart";
import { RangePicker } from "./range-picker";

export const metadata = { title: "Dashboard" };

export default async function DashboardPage({ searchParams }: { searchParams: Promise<{ range?: string; from?: string; to?: string; day?: string }> }) {
  const ctx = await requirePage("dashboard.view");
  const sp = await searchParams;
  const loc = ctx.location.id;
  const tz = ctx.location.timezone;
  const can = (p: Parameters<typeof ctx.permissions.has>[0]) => ctx.permissions.has(p);

  const d = await withUser(ctx.userId, async (tx) => {
    const { range, label, preset } = await resolveRange(tx, tz, sp.range, sp.from, sp.to);
    const prev = previousRange(range);
    const today = await localToday(tx, loc);
    const day = /^\d{4}-\d{2}-\d{2}$/.test(sp.day ?? "") && !Number.isNaN(Date.parse(sp.day!)) ? sp.day! : today;
    const both = async (id: string) => { const [now, before] = await Promise.all([COMPUTE[id](tx, loc, range), COMPUTE[id](tx, loc, prev)]); return { now: now ?? 0, prev: before }; };
    // Sent together on one connection, so the page waits for one round trip instead of one per number.
    const [won, collected, leads, owed, mrr, [late], days, [goal], items, inbox, tasks, board, [{ connected }]] = await Promise.all([
      both("won_value"), both("collected_revenue"), both("total_leads"), COMPUTE.outstanding_revenue(tx, loc, range), COMPUTE.mrr(tx, loc, range),
      tx<{ owed: number; n: number; drafts: number }[]>`select coalesce(sum(total - amount_paid) filter (where status = 'sent' and due_on < ${today}::date), 0)::float as owed,
        count(*) filter (where status = 'sent' and due_on < ${today}::date)::int as n, count(*) filter (where status = 'draft')::int as drafts from invoices where location_id = ${loc}`,
      // One row per local calendar day in the range.
      tx<DayPoint[]>`
        with d as (
          select day, day at time zone ${tz} as f, (day + interval '1 day') at time zone ${tz} as t
          from generate_series(date_trunc('day', ${range.from}::timestamptz at time zone ${tz}), date_trunc('day', (${range.to}::timestamptz - interval '1 second') at time zone ${tz}), interval '1 day') as day
        )
        select to_char(d.day, 'YYYY-MM-DD') as day,
          (select count(*) from contacts c where c.location_id = ${loc} and c.lifecycle not in ('archived', 'not_lead') and coalesce(c.ghl_created_at, c.created_at) >= d.f and coalesce(c.ghl_created_at, c.created_at) < d.t)::int as leads,
          (select coalesce(sum(o.monetary_value), 0) from opportunities o where o.location_id = ${loc} and o.status = 'won' and o.won_at >= d.f and o.won_at < d.t)::float as won,
          (select coalesce(sum(p.amount), 0) from payments p where p.location_id = ${loc} and p.received_at >= d.f and p.received_at < d.t)::float as collected
        from d order by d.day`,
      tx<{ target: number; sold: number }[]>`select t.target::float as target, (select coalesce(sum(o.monetary_value), 0) from opportunities o where o.location_id = ${loc} and o.status = 'won'
          and o.won_at >= date_trunc('month', now() at time zone ${tz}) at time zone ${tz})::float as sold
        from metric_targets t where t.location_id = ${loc} and t.metric_id = 'won_value' and t.period = 'month' and t.target > 0`,
      agenda(tx, loc, tz, day, 1),
      tx<{ id: string; last_message_preview: string | null; last_message_at: Date | null; unread_count: number; full_name: string | null; email: string | null; phone: string | null }[]>`
        select cv.id, cv.last_message_preview, cv.last_message_at, cv.unread_count, c.full_name, c.email::text, c.phone from conversations cv left join contacts c on c.id = cv.contact_id
        where cv.location_id = ${loc} and cv.status = 'open' and coalesce(c.lifecycle, '') <> 'not_lead' order by (cv.unread_count > 0) desc, cv.last_message_at desc nulls last limit 5`,
      tx<{ id: string; title: string; recommended_action: string; contact_id: string | null; total: number }[]>`
        select id, title, recommended_action, contact_id, count(*) over ()::int as total from tasks where location_id = ${loc} and status = 'open' order by priority_score desc, due_at nulls last limit 5`,
      leaders(tx, loc, tz, "month"),
      tx<{ connected: boolean }[]>`select exists (select 1 from locations where id = ${loc} and ghl_location_id is not null) as connected`,
    ]);
    return { range, label, preset, today, day, won, collected, leads, owed, mrr, late, days: [...days], goal: goal ? { ...goal } : null, items, inbox, tasks, board, connected };
  });

  const metric = (id: string) => `/dashboard/metric/${id}?from=${d.range.from.toISOString()}&to=${d.range.to.toISOString()}&label=${encodeURIComponent(d.label)}`;
  const keep = Object.entries({ range: sp.range, from: sp.from, to: sp.to }).filter((e): e is [string, string] => !!e[1]);
  const dayLink = (n: number) => `/dashboard?${new URLSearchParams([...keep, ["day", addDays(d.day, n)]])}`;
  const hour = Number(new Intl.DateTimeFormat("en-US", { hour: "numeric", hourCycle: "h23", timeZone: tz }).format(new Date(requestNow())));
  const greeting = hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening";
  const first = ctx.fullName?.trim().split(/\s+/)[0];
  const top = Math.max(1, ...d.board.sales.map((s) => s.sold));

  return (
    <div className="space-y-4 md:space-y-5">
      <AutoRefresh seconds={300} />
      <div className="flex flex-wrap items-end justify-between gap-4">
        <h1 className="text-[28px] font-semibold leading-[1.05] tracking-[-0.035em] md:text-[34px]">{greeting}{first ? `, ${first}` : ""}</h1>
        <RangePicker current={d.preset} presets={PRESETS} />
      </div>

      {!d.connected && !ctx.location.isDemo && ctx.company.features.gohighlevel && (
        <div className="flex flex-wrap items-center gap-3 rounded-2xl border bg-surface px-4 py-3 text-[13.5px] shadow-card">
          <span className="grid size-8 place-items-center rounded-lg bg-primary-soft text-primary"><Plug className="size-4" /></span>
          <span className="min-w-0 flex-1">GoHighLevel isn&apos;t connected for this location yet, so these numbers have no data behind them.</span>
          {can("integrations.manage") && <Link className="font-medium text-primary hover:underline" href="/integrations">Connect it</Link>}
        </div>
      )}

      <div className="grid gap-4 xl:grid-cols-3 [&>*]:min-w-0">
        <div className="xl:col-span-2"><HeroChart days={d.days} label={d.label} totals={{ won: d.won, collected: d.collected, leads: d.leads }} goal={d.goal} /></div>
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-1 xl:grid-rows-[auto_1fr] [&>*]:min-w-0">
          {can("billing.view") && (
            <Panel title="Payments" href="/invoices">
              <dl className="grid grid-cols-2 gap-x-4 gap-y-3.5 px-5 pb-5">
                <Stat label="Collected" value={money(d.collected.now)} href={metric("collected_revenue")} hint={d.label} />
                <Stat label="Owed to you" value={money(d.owed ?? 0)} href="/invoices?status=open" hint={d.late.drafts > 0 ? `${d.late.drafts} more to send` : "On sent invoices"} />
                <Stat label="Overdue" value={money(d.late.owed)} href="/invoices?status=overdue" hint={`${d.late.n} invoice${d.late.n === 1 ? "" : "s"}`} alert={d.late.owed > 0} />
                <Stat label="Recurring" value={`${formatMetric(d.mrr ?? 0, "currency")}/mo`} href="/plans" hint={`${formatMetric((d.mrr ?? 0) * 12, "currency")} a year`} />
              </dl>
            </Panel>
          )}
          {can("jobs.view") && (
            <Card className="flex flex-col">
              <div className="flex items-center justify-between px-5 pb-2 pt-4">
                <h2 className="text-[15px] font-semibold tracking-[-0.01em]"><Link href="/schedule" className="hover:text-primary">{d.day === d.today ? "Today" : dayName(d.day, { weekday: "short", month: "short", day: "numeric" })}</Link></h2>
                <div className="flex items-center gap-0.5 text-muted">
                  <Link href={dayLink(-1)} scroll={false} aria-label="Previous day" className="rounded-full p-1.5 hover:bg-surface-muted hover:text-foreground"><ChevronLeft className="size-4" /></Link>
                  <Link href={dayLink(1)} scroll={false} aria-label="Next day" className="rounded-full p-1.5 hover:bg-surface-muted hover:text-foreground"><ChevronRight className="size-4" /></Link>
                </div>
              </div>
              {d.items.length === 0 ? <Empty text="Nothing on the schedule." /> : (
                <ul className="px-2 pb-2">
                  {d.items.slice(0, 5).map((i) => (
                    <li key={i.id}><Link href={i.href} className="grid grid-cols-[4.25rem_minmax(0,1fr)_auto] items-center gap-2 rounded-xl px-3 py-2 text-[13px] hover:bg-surface-muted/70">
                      <span className="tabular text-muted">{inTz(i.startsAt, tz, { hour: "numeric", minute: "2-digit" })}</span>
                      <span className="min-w-0"><span className="block truncate font-medium">{i.who}</span><span className="block truncate text-[12px] text-muted">{i.title}{i.person && ` · ${i.person}`}</span></span>
                      <Badge tone={i.clash ? "danger" : i.tone}>{i.clash ? "Double booked" : i.status}</Badge>
                    </Link></li>
                  ))}
                  {d.items.length > 5 && <li><Link href="/schedule" className="block px-3 py-2 text-[12.5px] font-medium text-primary hover:underline">{d.items.length - 5} more on the schedule</Link></li>}
                </ul>
              )}
            </Card>
          )}
        </div>
      </div>

      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3 [&>*]:min-w-0">
        {can("conversations.view") && (
          <Panel title="Inbox" href="/conversations">
            {d.inbox.length === 0 ? <Empty text="No open conversations." /> : (
              <ul className="px-2 pb-2">{d.inbox.map((m) => (
                <li key={m.id}><Link href={`/conversations?c=${m.id}`} className="flex items-start gap-3 rounded-xl px-3 py-2.5 hover:bg-surface-muted/70">
                  <span className={cn("mt-1.5 size-2 shrink-0 rounded-full", m.unread_count > 0 ? "bg-primary" : "bg-border")} aria-hidden />
                  <span className="min-w-0 flex-1 text-[13px]"><span className="flex justify-between gap-2"><span className={cn("truncate", m.unread_count > 0 && "font-semibold")}>{displayName(m)}{m.unread_count > 0 && <span className="sr-only">, unread</span>}</span><span className="shrink-0 text-[12px] text-muted">{relative(m.last_message_at)}</span></span>
                    <span className="block truncate text-[12.5px] text-muted">{m.last_message_preview ?? "No messages yet"}</span></span>
                </Link></li>))}</ul>
            )}
          </Panel>
        )}
        <Panel title={`Tasks${d.tasks[0] ? ` (${d.tasks[0].total})` : ""}`} href="/actions?view=team">
          {d.tasks.length === 0 ? <Empty text="You are all caught up." /> : (
            <ul className="px-2 pb-2">{d.tasks.map((t) => (
              <li key={t.id}><Link href={t.contact_id ? `/customers/${t.contact_id}` : "/actions?view=team"} className="block rounded-xl px-3 py-2.5 text-[13px] hover:bg-surface-muted/70">
                <span className="block truncate font-medium">{t.title}</span><span className="block truncate text-[12.5px] text-muted">{t.recommended_action}</span></Link></li>))}</ul>
          )}
        </Panel>
        {can("pipeline.view") && (
          <Panel title="Leaderboard" href="/leaderboard">
            {d.board.sales.length === 0 ? <Empty text="No sales yet this month." /> : (
              <div className="px-5 pb-5">
                <div className="mb-3 flex items-baseline gap-2"><span className="tabular text-[24px] font-semibold tracking-[-0.03em]">{money(d.board.total)}</span>
                  <span className="text-[12.5px] text-muted">sold this month{d.board.change !== null && `, ${d.board.change >= 0 ? "up" : "down"} ${Math.abs(Math.round(d.board.change * 100))}% on the same days last month`}</span></div>
                <ol className="space-y-3">{d.board.sales.slice(0, 4).map((s, i) => (
                  <li key={s.id} className="text-[13px]"><div className="mb-1 flex items-center gap-1.5">{i === 0 && <Trophy className="size-3.5 text-primary" aria-hidden />}<span className="truncate font-medium">{s.name}</span><span className="tabular ml-auto">{money(s.sold)}</span></div>
                    <div className="h-2 overflow-hidden rounded-full bg-surface-muted"><div className="h-full rounded-full bg-primary" style={{ width: `${(s.sold / top) * 100}%` }} /></div></li>))}</ol>
              </div>
            )}
          </Panel>
        )}
      </div>
    </div>
  );
}

function Panel({ title, href, children }: { title: string; href: string; children: React.ReactNode }) {
  return (
    <Card>
      <div className="flex items-center justify-between px-5 pb-2 pt-4"><h2 className="text-[15px] font-semibold tracking-[-0.01em]">{title}</h2><Link href={href} aria-label={`Open ${title}`} className="text-[12.5px] font-medium text-primary hover:underline">View all</Link></div>
      {children}
    </Card>
  );
}

const Empty = ({ text }: { text: string }) => <p className="px-5 pb-5 pt-1 text-[13px] text-muted">{text}</p>;

function Stat({ label, value, hint, href, alert }: { label: string; value: string; hint: string; href: string; alert?: boolean }) {
  return (
    <div className="min-w-0"><dt className="text-[12px] text-muted">{label}</dt>
      <dd><Link href={href} className={cn("tabular block truncate text-[20px] font-semibold tracking-[-0.03em] hover:text-primary", alert && "text-danger")}>{value}</Link><span className="block truncate text-[12px] text-muted">{hint}</span></dd></div>
  );
}
