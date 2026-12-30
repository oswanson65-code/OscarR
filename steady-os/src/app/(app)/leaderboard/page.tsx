import { requirePage } from "@/lib/auth/context";
import { withUser } from "@/lib/db";
import { Card, CardHeader, CardTitle, EmptyState, PageHeader } from "@/components/ui/basic";
import { Pills, StatRow } from "@/components/backoffice/page-parts";
import { leaders, PERIODS, technicians, type Period } from "@/lib/backoffice/leaderboard";
import { money } from "@/lib/server/format";

export const metadata = { title: "Leaderboard" };
const BEFORE: Record<Period, string> = { today: "yesterday by this time", week: "last week by this day", month: "the same days last month", year: "the same days last year" };

export default async function LeaderboardPage({ searchParams }: { searchParams: Promise<{ period?: string }> }) {
  const ctx = await requirePage("pipeline.view");
  const p = (await searchParams).period ?? "month";
  const period: Period = p in PERIODS ? (p as Period) : "month";
  const { b, today, techs } = await withUser(ctx.userId, async (tx) => {
    const b = await leaders(tx, ctx.location.id, ctx.location.timezone, period);
    return { b, today: period === "today" ? b : await leaders(tx, ctx.location.id, ctx.location.timezone, "today"), techs: await technicians(tx, ctx.location.id, b.from) };
  });
  const top = Math.max(1, ...b.sales.map((s) => s.sold));
  const star = today.sales[0];
  return (
    <div>
      <PageHeader title="Leaderboard" description="Who is selling and who is installing." />
      <Pills base="/leaderboard" param="period" current={period} options={PERIODS} />
      <StatRow stats={[
        ["Total sold", money(b.total), b.change === null ? "Nothing to compare yet" : `${b.change >= 0 ? "Up" : "Down"} ${Math.abs(Math.round(b.change * 100))}% on ${BEFORE[period]}`],
        ["Deals won", String(b.sales.reduce((s, x) => s + x.deals, 0))],
        ["Top seller today", star ? star.name : "Nobody yet", star ? money(star.sold) : undefined],
      ]} />
      <div className="grid items-start gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader><CardTitle>Sales</CardTitle></CardHeader>
          {b.sales.length === 0 ? <div className="p-4"><EmptyState title="No sales in this period yet" body="A deal counts here when it is won, which happens on its own when a customer approves an estimate." /></div> : (
            <ol className="divide-y">{b.sales.map((s, i) => (
              <li key={s.id} className="grid grid-cols-[2rem_minmax(0,1fr)_auto] items-center gap-3 px-5 py-3.5">
                <Rank n={i + 1} />
                <div className="min-w-0"><div className="truncate text-[14.5px] font-medium">{s.name}</div>
                  <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-surface-muted"><div className="h-full rounded-full bg-primary" style={{ width: `${(s.sold / top) * 100}%` }} /></div></div>
                <div className="text-right"><div className="tabular text-[16px] font-semibold">{money(s.sold)}</div><div className="text-[12px] text-muted">{s.deals} deal{s.deals === 1 ? "" : "s"}</div></div>
              </li>))}</ol>
          )}
        </Card>
        <Card>
          <CardHeader><CardTitle>Technicians</CardTitle></CardHeader>
          {techs.length === 0 ? <p className="p-5 text-[13.5px] text-muted">Finished jobs show up here.</p> : (
            <ol className="divide-y">{techs.map((t, i) => (
              <li key={t.id} className="flex items-center gap-3 px-5 py-3.5"><Rank n={i + 1} /><span className="min-w-0 flex-1 truncate text-[14px] font-medium">{t.name}</span>
                <span className="text-right text-[13px]"><span className="tabular font-semibold">{t.jobs}</span> job{t.jobs === 1 ? "" : "s"}<span className="block text-[12px] text-muted">{t.installs} install{t.installs === 1 ? "" : "s"}</span></span></li>))}</ol>
          )}
        </Card>
      </div>
    </div>
  );
}

function Rank({ n }: { n: number }) {
  return <span className={`tabular grid size-7 shrink-0 place-items-center rounded-full text-[12.5px] font-semibold ${n === 1 ? "bg-primary text-primary-foreground" : "bg-primary-soft text-primary"}`}>{n}</span>;
}
