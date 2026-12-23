import Link from "next/link";
import { ChevronLeft, ChevronRight, Plus, TriangleAlert } from "lucide-react";
import { requirePage } from "@/lib/auth/context";
import { say } from "@/lib/company/profile";
import { withUser } from "@/lib/db";
import { Badge, Card, PageHeader } from "@/components/ui/basic";
import { Button } from "@/components/ui/button";
import { AutoRefresh } from "@/components/shell/auto-refresh";
import { localToday } from "@/lib/backoffice/flow";
import { team } from "@/lib/backoffice/queries";
import { addDays, agenda, dayName, type AgendaItem } from "@/lib/backoffice/schedule";
import { displayName, inTz } from "@/lib/server/format";
import { cn } from "@/lib/ui/cn";
import { TechFilter } from "./tech-filter";

export const metadata = { title: "Schedule" };

export default async function SchedulePage({ searchParams }: { searchParams: Promise<{ w?: string; who?: string }> }) {
  const ctx = await requirePage("jobs.view");
  const sp = await searchParams;
  const week = Math.max(-104, Math.min(104, Math.trunc(Number(sp.w ?? 0)) || 0));
  const who = sp.who ?? "";
  const loc = ctx.location.id;
  const tz = ctx.location.timezone;
  const d = await withUser(ctx.userId, async (tx) => {
    const today = await localToday(tx, loc);
    const monday = addDays(today, -((new Date(`${today}T00:00:00Z`).getUTCDay() + 6) % 7) + week * 7);
    return {
      today, monday, items: await agenda(tx, loc, tz, monday, 7, who), people: await team(tx, loc),
      waiting: await tx<{ id: string; title: string; due_on: string | null; full_name: string | null; email: string | null; phone: string | null }[]>`
        select w.id, w.title, w.due_on::text, c.full_name, c.email::text, c.phone from work_orders w left join contacts c on c.id = w.contact_id
        where w.location_id = ${loc} and w.status = 'unscheduled' order by w.due_on nulls first, w.created_at limit 50`,
    };
  });
  const days = Array.from({ length: 7 }, (_, i) => addDays(d.monday, i));
  const q = (w: number) => `/schedule?w=${w}${who ? `&who=${encodeURIComponent(who)}` : ""}`;
  const canEdit = ctx.permissions.has("jobs.edit");
  const time = (x: Date) => inTz(x, tz, { hour: "numeric", minute: "2-digit" });
  const clashes = d.items.filter((i) => i.clash).length;
  return (
    <div>
      <AutoRefresh seconds={120} />
      <PageHeader title="Schedule" description={`${dayName(d.monday, { month: "long", day: "numeric" })} to ${dayName(days[6], { month: "long", day: "numeric" })}`}
        actions={canEdit && <Button asChild><Link href="/jobs/new"><Plus /> New job</Link></Button>} />
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <Button asChild variant="secondary" size="icon"><Link href={q(week - 1)} aria-label="Previous week"><ChevronLeft /></Link></Button>
        <Button asChild variant="secondary" size="sm"><Link href={q(0)}>This week</Link></Button>
        <Button asChild variant="secondary" size="icon"><Link href={q(week + 1)} aria-label="Next week"><ChevronRight /></Link></Button>
        <TechFilter people={d.people} value={who} week={week} />
        {ctx.permissions.has("appointments.view") && <Link href="/appointments" className="ml-auto text-[13px] font-medium text-primary hover:underline">{say("Confirm water tests", ctx.company)}</Link>}
      </div>
      {clashes > 0 && <p role="alert" className="mb-4 flex items-center gap-2 rounded-xl border border-danger/30 bg-danger/8 px-3.5 py-2 text-[13.5px]"><TriangleAlert className="size-4 text-danger" /> Someone is booked for two things at the same time. They are marked below.</p>}
      {d.waiting.length > 0 && (
        <Card className="mb-4 p-4">
          <h2 className="mb-2.5 text-[14px] font-semibold">Needs a time ({d.waiting.length})</h2>
          <ul className="no-scrollbar flex gap-2 overflow-x-auto">
            {d.waiting.map((w) => (
              <li key={w.id} className="w-60 shrink-0"><Link href={canEdit ? `/jobs/${w.id}?edit=1` : `/jobs/${w.id}`} className="block rounded-xl border border-dashed px-3 py-2.5 hover:border-primary/50 hover:bg-primary-soft/40">
                <div className="truncate text-[13.5px] font-medium">{displayName(w)}</div><div className="truncate text-[12.5px] text-muted">{w.title}</div>
                <div className="mt-1 text-[12px] font-medium text-primary">{w.due_on ? `Due ${dayName(w.due_on, { month: "short", day: "numeric" })}, pick a time` : "Pick a time"}</div></Link></li>
            ))}
          </ul>
        </Card>
      )}
      <div className="grid gap-3 lg:grid-cols-7 lg:gap-0 lg:overflow-hidden lg:rounded-2xl lg:border lg:bg-surface lg:shadow-card">
        {days.map((day) => {
          const items = d.items.filter((i) => i.day === day);
          const isToday = day === d.today;
          return (
            <section key={day} aria-label={dayName(day, { weekday: "long", month: "long", day: "numeric" })} className={cn("group min-w-0 rounded-2xl border bg-surface p-3 lg:min-h-[420px] lg:rounded-none lg:border-0 lg:border-r lg:p-2 lg:last:border-r-0", isToday && "lg:bg-primary-soft/40")}>
              <div className="mb-2 flex items-center justify-between px-1">
                <h2 className={cn("text-[13px] font-medium text-muted", isToday && "text-primary")}>{dayName(day, { weekday: "short" })} <span className={cn("tabular text-[15px] font-semibold", !isToday && "text-foreground")}>{dayName(day, { day: "numeric" })}</span></h2>
                {canEdit && <Link href={`/jobs/new?date=${day}`} aria-label={`New job on ${dayName(day, { month: "long", day: "numeric" })}`} className="rounded-full p-1.5 text-muted hover:bg-surface-muted hover:text-primary"><Plus className="size-4" /></Link>}
              </div>
              {items.length === 0 ? <p className="px-1 text-[12.5px] text-muted lg:hidden">Nothing booked</p> : <ul className="space-y-1.5">{items.map((i) => <Item key={i.id} i={i} time={time} />)}</ul>}
            </section>
          );
        })}
      </div>
    </div>
  );
}

function Item({ i, time }: { i: AgendaItem; time: (d: Date) => string }) {
  return (
    <li><Link href={i.href} className={cn("block rounded-xl border px-2.5 py-2 text-[12.5px] leading-snug transition-colors hover:border-primary/50", i.job ? "border-primary/20 bg-primary-soft" : "bg-surface", i.clash && "border-danger")}>
      <div className="tabular text-[11.5px] text-muted">{time(i.startsAt)}{i.endsAt && <span className="lg:hidden xl:inline"> – {time(i.endsAt)}</span>}</div>
      <div className="truncate text-[13px] font-semibold">{i.who}</div>
      <div className="truncate">{i.title}</div>
      <div className="truncate text-muted">{i.person ?? "Nobody assigned"}</div>
      <div className="mt-1.5 flex flex-wrap gap-1">{i.clash && <Badge tone="danger">Double booked</Badge>}<Badge tone={i.tone}>{i.status}</Badge></div>
    </Link></li>
  );
}
