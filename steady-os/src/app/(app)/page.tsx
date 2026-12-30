import Link from "next/link";
import { ArrowRight, CalendarDays, MapPin, Navigation, TriangleAlert } from "lucide-react";
import { getAppContext, requirePage, type AppContext } from "@/lib/auth/context";
import { withUser, type Tx } from "@/lib/db";
import { AutoRefresh } from "@/components/shell/auto-refresh";
import { Badge, Card, EmptyState } from "@/components/ui/basic";
import { Button } from "@/components/ui/button";
import { CallButton } from "@/components/crm/contact-actions";
import { Checklist } from "@/components/backoffice/actions";
import { Figures, NeedsYou, Quiet, Section, TeamToday } from "@/components/home/parts";
import { OfficeNote, StopStep } from "@/components/home/stop";
import { localToday } from "@/lib/backoffice/flow";
import { agenda, dayName } from "@/lib/backoffice/schedule";
import { JOB_STATUS, shortDay, type JobStatus } from "@/lib/backoffice/types";
import { visitKinds } from "@/lib/company/profile";
import { isLive, myDay, needs, queue, type Stop } from "@/lib/home/data";
import { HOMES, homesFor, type HomeKind } from "@/lib/home/kinds";
import { COMPUTE } from "@/lib/metrics/registry";
import { resolveRange } from "@/lib/metrics/range";
import { leadSources, spendInRange } from "@/lib/metrics/sources";
import { displayName, inTz, money, requestNow } from "@/lib/server/format";
import { cn } from "@/lib/ui/cn";

// The layout's title template doesn't reach a page in its own folder.
export const generateMetadata = async () => ({ title: { absolute: `Home · ${(await getAppContext())?.company.product ?? "Steady CRM"}` } });

export default async function Home({ searchParams }: { searchParams: Promise<{ as?: string }> }) {
  const ctx = await requirePage();
  const mine = homesFor(ctx.roles);
  const { as } = await searchParams;
  const kind: HomeKind = mine.find((k) => k === as) ?? mine[0] ?? "service";
  const tz = ctx.location.timezone;
  const hour = Number(inTz(new Date(requestNow()), tz, { hour: "numeric", hourCycle: "h23" }));
  const first = ctx.fullName?.trim().split(/\s+/)[0];
  const body = await withUser(ctx.userId, async (tx) => {
    const today = await localToday(tx, ctx.location.id);
    if (kind === "tech") return <Tech day={await myDay(tx, ctx.location.id, tz, today, visitKinds(ctx.company).water_test)} today={today} tz={tz} email={ctx.email} />;
    if (kind === "money") return moneyDesk(tx, ctx, today);
    if (kind === "marketing") return marketing(tx, ctx);
    if (kind === "ops") return ops(tx, ctx, today);
    if (kind === "lead") return lead(tx, ctx, today);
    return desk(tx, ctx, today, kind);
  });
  return (
    <div className={cn("space-y-4 md:space-y-5", kind === "tech" && "mx-auto max-w-2xl")}>
      <AutoRefresh seconds={60} />
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div><h1 className="text-[26px] font-semibold leading-tight tracking-[-0.03em] md:text-[32px]">{hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening"}{first ? `, ${first}` : ""}</h1>
          <p className="mt-0.5 text-[14px] text-muted">{inTz(new Date(requestNow()), tz, { weekday: "long", month: "long", day: "numeric" })}</p></div>
        {mine.length > 1 && <nav aria-label="Your roles" className="flex flex-wrap gap-1.5">{mine.map((k) => <Link key={k} href={`/?as=${k}`} aria-current={k === kind ? "page" : undefined} className={cn("rounded-full border px-3 py-1.5 text-[13px] font-medium", k === kind ? "border-primary bg-primary text-primary-foreground" : "bg-surface text-muted hover:text-foreground")}>{HOMES[k].label}</Link>)}</nav>}
      </div>
      {body}
    </div>
  );
}

// ---------------------------------------------------------------- technician
function Tech({ day, today, tz, email }: { day: Awaited<ReturnType<typeof myDay>>; today: string; tz: string; email: string }) {
  if (!day.linked) return <EmptyState title="Your jobs can't show yet" body={`Your sign-in isn't matched to anyone on the team list. Ask your manager to put ${email} next to your name there, and your jobs appear here.`} />;
  const [now, ...later] = day.open;
  const total = day.open.length + day.done.length;
  const at = (s: Stop) => (s.startsAt ? inTz(s.startsAt, tz, { hour: "numeric", minute: "2-digit" }) : "No time set");
  const late = (s: Stop) => (s.day && s.day < today ? `From ${dayName(s.day, { weekday: "long" })}` : null);
  return (
    <>
      {total > 0 && <div><div className="mb-1.5 text-[13px] text-muted">{day.done.length} of {total} done today</div>
        <div role="progressbar" aria-label="Jobs done today" aria-valuemin={0} aria-valuemax={total} aria-valuenow={day.done.length} className="h-2 overflow-hidden rounded-full bg-surface-muted"><div className="h-full rounded-full bg-primary" style={{ width: `${(day.done.length / total) * 100}%` }} /></div></div>}
      {!now ? <EmptyState title={day.done.length ? "That's everything for today" : "No jobs today"} body={day.next ? `Next up: ${day.next.title}, ${inTz(day.next.starts_at, tz, { weekday: "long", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}.` : "New jobs show here as soon as they are booked for you."} action={<Button asChild variant="secondary"><Link href="/schedule"><CalendarDays /> See my schedule</Link></Button>} /> : (
        <Card className="overflow-hidden">
          <div className="flex items-center justify-between gap-2 bg-primary-soft px-5 py-2.5 text-[13px] font-medium text-primary"><span>{isLive(now.status) ? "Right now" : "Next stop"} · {at(now)}{late(now) && ` · ${late(now)}`}</span>{now.job && <Badge tone={JOB_STATUS[now.status as JobStatus].tone}>{JOB_STATUS[now.status as JobStatus].label}</Badge>}</div>
          <div className="space-y-4 p-5">
            <div><h2 className="text-[22px] font-semibold leading-tight tracking-[-0.02em]">{now.who}</h2><p className="text-[15px] text-muted">{now.title}</p></div>
            {now.mustRead && <div role="note" className="flex items-start gap-2.5 rounded-xl border border-warning/40 bg-warning/10 px-3.5 py-2.5 text-[14px]"><TriangleAlert className="mt-0.5 size-4 shrink-0 text-warning" /><span><strong>Read first:</strong> {now.mustRead}</span></div>}
            {now.address && <p className="flex items-start gap-1.5 text-[14px]"><MapPin className="mt-0.5 size-4 shrink-0 text-muted" />{now.address}</p>}
            <div className="grid grid-cols-2 gap-2 empty:hidden">
              {now.address && <Button asChild variant="secondary" className="h-12"><a target="_blank" rel="noreferrer" href={`https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(now.address)}`}><Navigation /> Directions</a></Button>}
              {now.phone && <CallButton phone={now.phone} name={now.who} variant="secondary" size="md" className="h-12" />}
            </div>
            {(now.description || now.notes) && <div className="text-[14px]"><div className="text-[12.5px] text-muted">What to do</div><p className="whitespace-pre-wrap">{[now.description, now.notes].filter(Boolean).join("\n\n")}</p></div>}
            {now.job && now.status === "in_progress" && now.checklist.length > 0 && <div><div className="mb-1 text-[12.5px] text-muted">Checklist</div><Checklist jobId={now.id} items={now.checklist} canEdit /></div>}
            {now.job && <StopStep id={now.id} status={now.status} left={now.checklist.filter((c) => !c.done).map((c) => c.label)} />}
            {now.contactId && <OfficeNote key={now.id} contactId={now.contactId} />}
            {now.job && <Link href={`/jobs/${now.id}`} className="block text-[13px] text-muted hover:text-foreground hover:underline">See everything about this job</Link>}
          </div>
        </Card>
      )}
      {later.length > 0 && <Section title="After that"><ol className="px-2 pb-2">{later.map((s) => (
        <li key={s.id}><Link href={s.job ? `/jobs/${s.id}` : s.contactId ? `/customers/${s.contactId}` : "/schedule"} className="grid grid-cols-[4.75rem_minmax(0,1fr)] gap-2 rounded-xl px-3 py-2.5 text-[14px] hover:bg-surface-muted/70">
          <span className="tabular text-muted">{at(s)}</span><span className="min-w-0"><span className="block truncate font-medium">{s.who}</span><span className="block truncate text-[13px] text-muted">{[late(s), s.title, s.address].filter(Boolean).join(" · ")}</span></span></Link></li>))}</ol></Section>}
    </>
  );
}

// ---------------------------------------------------------------- sales and customer care
async function desk(tx: Tx, ctx: AppContext, today: string, kind: "sales" | "service") {
  const loc = ctx.location.id, tz = ctx.location.timezone;
  const [todo, visits, waiting, office] = await Promise.all([
    queue(tx, ctx, HOMES[kind].queue),
    ctx.permissions.has("jobs.view") ? agenda(tx, loc, tz, today, 1) : [],
    ctx.permissions.has("billing.view") ? tx<{ id: string; title: string; total: number; viewed_at: Date | null; full_name: string | null; email: string | null; phone: string | null }[]>`
      select e.id, e.title, e.total::float as total, e.viewed_at, c.full_name, c.email::text, c.phone from estimates e left join contacts c on c.id = e.contact_id
      where e.location_id = ${loc} and e.status in ('sent', 'viewed') order by e.viewed_at desc nulls last, e.sent_at desc limit 6` : [],
    kind === "service" ? needs(tx, ctx, today) : [],
  ]);
  const top = todo[0];
  return (
    <>
      <Card className="flex flex-wrap items-center gap-4 p-5 md:p-6">
        <div className="min-w-0 flex-1 basis-64">
          <h2 className="text-[20px] font-semibold tracking-[-0.02em]">{top ? `${todo.length === 200 ? "200 or more" : todo.length} ${todo.length === 1 ? "thing" : "things"} to do` : "You're all caught up"}</h2>
          <p className="mt-0.5 text-[14px] text-muted">{top ? <>First: {top.title}. {top.recommended_action}</> : "New leads, missed calls and messages show up here as they come in."}</p>
        </div>
        {top ? <Button asChild className="h-12 w-full px-6 text-[15px] sm:w-auto"><Link href={`/next?for=${kind}`}>Start <ArrowRight /></Link></Button> : ctx.permissions.has("leads.edit") && <Button asChild variant="secondary"><Link href="/leads?new=1">Add a lead</Link></Button>}
      </Card>
      {kind === "service" && <NeedsYou items={office} />}
      <div className="grid gap-4 lg:grid-cols-2 [&>*]:min-w-0">
        <TeamToday items={visits} tz={tz} />
        {ctx.permissions.has("billing.view") && <Section title="Estimates waiting on an answer" href="/estimates">
          {waiting.length === 0 ? <Quiet>No estimates are out right now.</Quiet> : <ul className="px-2 pb-2">{waiting.map((e) => (
            <li key={e.id}><Link href={`/estimates/${e.id}`} className="flex items-center gap-3 rounded-xl px-3 py-2 text-[13.5px] hover:bg-surface-muted/70"><span className="min-w-0 flex-1"><span className="block truncate font-medium">{displayName(e)}</span><span className="block truncate text-[12.5px] text-muted">{e.title}{e.viewed_at && " · opened"}</span></span><span className="tabular">{money(e.total)}</span></Link></li>))}</ul>}
        </Section>}
      </div>
    </>
  );
}

/** No figure is shown as a dash, never as a zero. */
const figure = (n: number | null) => (n === null ? "—" : money(n));

// ---------------------------------------------------------------- owner
async function lead(tx: Tx, ctx: AppContext, today: string) {
  const loc = ctx.location.id, tz = ctx.location.timezone;
  const { range } = await resolveRange(tx, tz, "mtd");
  const jobs = ctx.permissions.has("jobs.view"), bills = ctx.permissions.has("billing.view");
  const [items, visits, sold, got, leads, owed] = await Promise.all([needs(tx, ctx, today), jobs ? agenda(tx, loc, tz, today, 1) : [], COMPUTE.won_value(tx, loc, range), bills ? COMPUTE.collected_revenue(tx, loc, range) : null, COMPUTE.total_leads(tx, loc, range), bills ? COMPUTE.outstanding_revenue(tx, loc, range) : null]);
  return (
    <>
      <div className="grid gap-4 lg:grid-cols-2 [&>*]:min-w-0"><NeedsYou items={items} />{jobs && <TeamToday items={visits} tz={tz} />}</div>
      <Figures items={[
        { label: "Sold this month", value: money(sold ?? 0), href: "/pipeline" }, ...(bills ? [{ label: "Collected this month", value: figure(got), href: "/invoices" }, { label: "Owed to you", value: figure(owed), href: "/invoices?status=open" }] : []),
        { label: "New leads this month", value: String(leads ?? 0), href: "/leads" }]} />
      <Link href="/dashboard" className="inline-flex items-center gap-1 text-[13.5px] font-medium text-primary hover:underline">All the numbers <ArrowRight className="size-3.5" /></Link>
    </>
  );
}

// ---------------------------------------------------------------- operations manager
async function ops(tx: Tx, ctx: AppContext, today: string) {
  const loc = ctx.location.id, tz = ctx.location.timezone;
  const [items, week] = await Promise.all([needs(tx, ctx, today), agenda(tx, loc, tz, today, 7)]);
  const days = [...new Set(week.map((i) => i.day))].filter((d) => d > today);
  const closed = (s: string) => s === "Completed" || s === "Showed";
  const now = week.filter((i) => i.day === today);
  // Running the day comes before the money, which stays one tap away under Invoices.
  const work = items.filter((i) => !["late", "quotes"].includes(i.id));
  return (
    <>
      <Figures items={[
        { label: "Visits today", value: String(now.length), hint: now.length ? `${now.filter((i) => closed(i.status)).length} done` : undefined, href: "/schedule" },
        { label: "Nobody assigned, next 7 days", value: String(week.filter((i) => !i.personId && !closed(i.status)).length), href: "/schedule", alert: week.some((i) => !i.personId && !closed(i.status)) },
        { label: "Double booked, next 7 days", value: String(week.filter((i) => i.clash).length), href: "/schedule", alert: week.some((i) => i.clash) },
        { label: "Visits after today, next 6 days", value: String(week.length - now.length), href: "/schedule" }]} />
      <div className="grid gap-4 lg:grid-cols-2 [&>*]:min-w-0"><TeamToday items={now} tz={tz} /><NeedsYou items={work} /></div>
      <Section title="Coming up" href="/schedule" link="Open schedule">
        {days.length === 0 ? <Quiet>Nothing is booked for the next 6 days.</Quiet> : <ul className="grid gap-x-6 px-5 pb-4 md:grid-cols-2">{days.map((d) => { const v = week.filter((i) => i.day === d), open = v.filter((i) => !i.personId).length; return (
          <li key={d} className="border-t py-2.5 text-[13.5px]"><div className="flex justify-between gap-3"><span className="font-medium">{dayName(d, { weekday: "long", month: "short", day: "numeric" })}</span><span className="text-muted">{v.length} visit{v.length === 1 ? "" : "s"}{open > 0 && <span className="text-danger"> · {open} unassigned</span>}</span></div>
            <p className="truncate text-[12.5px] text-muted">{v.slice(0, 3).map((i) => i.who).join(", ")}{v.length > 3 && ` and ${v.length - 3} more`}</p></li>); })}</ul>}
      </Section>
    </>
  );
}

// ---------------------------------------------------------------- accountant
async function moneyDesk(tx: Tx, ctx: AppContext, today: string) {
  const loc = ctx.location.id;
  if (!ctx.permissions.has("billing.view")) return <NeedsYou items={await needs(tx, ctx, today)} />;
  const { range } = await resolveRange(tx, ctx.location.timezone, "mtd");
  const [items, got, owed, late, paid] = await Promise.all([needs(tx, ctx, today), COMPUTE.collected_revenue(tx, loc, range), COMPUTE.outstanding_revenue(tx, loc, range),
    tx<{ id: string; number: number; title: string; left: number; due_on: string; phone: string | null; full_name: string | null; email: string | null }[]>`
      select i.id, case when i.flyra_id is null then i.number else 0 end as number, i.title, (i.total - i.amount_paid)::float as left, i.due_on::text, c.phone, c.full_name, c.email::text from invoices i left join contacts c on c.id = i.contact_id
      where i.location_id = ${loc} and i.status = 'sent' and i.due_on < ${today}::date order by i.due_on limit 10`,
    tx<{ id: string; invoice_id: string; amount: number; received_at: Date; full_name: string | null; email: string | null; phone: string | null }[]>`
      select p.id, p.invoice_id, p.amount::float as amount, p.received_at, c.full_name, c.email::text, c.phone from payments p join invoices i on i.id = p.invoice_id left join contacts c on c.id = i.contact_id
      where p.location_id = ${loc} order by p.received_at desc limit 6`]);
  return (
    <>
      <Figures items={[{ label: "Collected this month", value: figure(got), href: "/invoices?status=paid" }, { label: "Owed to you", value: figure(owed), href: "/invoices?status=open" }]} />
      <NeedsYou items={items} />
      <div className="grid gap-4 lg:grid-cols-2 [&>*]:min-w-0">
        <Section title="Overdue, oldest first" href="/invoices?status=overdue">{late.length === 0 ? <Quiet>Nothing is overdue.</Quiet> : <ul className="px-2 pb-2">{late.map((i) => (
          <li key={i.id} className="flex items-center gap-2 rounded-xl px-3 py-2 text-[13.5px]"><Link href={`/invoices/${i.id}`} className="min-w-0 flex-1 hover:text-primary"><span className="block truncate font-medium">{displayName(i)}</span><span className="block truncate text-[12.5px] text-muted">{i.number > 0 && `#${i.number} `}{i.title} · due {shortDay(i.due_on)}</span></Link><span className="tabular font-medium text-danger">{money(i.left)}</span>{i.phone && <CallButton phone={i.phone} name={displayName(i)} variant="secondary" />}</li>))}</ul>}</Section>
        <Section title="Latest payments" href="/invoices?status=paid">{paid.length === 0 ? <Quiet>{got === null && owed !== null ? "Payments are listed in Flyra." : "No payments recorded yet."}</Quiet> : <ul className="px-2 pb-2">{paid.map((p) => (
          <li key={p.id}><Link href={`/invoices/${p.invoice_id}`} className="flex justify-between gap-3 rounded-xl px-3 py-2 text-[13.5px] hover:bg-surface-muted/70"><span className="min-w-0 truncate">{displayName(p)}</span><span className="shrink-0 text-muted">{inTz(p.received_at, ctx.location.timezone, { month: "short", day: "numeric" })} · <span className="tabular font-medium text-foreground">{money(p.amount)}</span></span></Link></li>))}</ul>}</Section>
      </div>
    </>
  );
}

// ---------------------------------------------------------------- marketing
async function marketing(tx: Tx, ctx: AppContext) {
  const loc = ctx.location.id;
  const { range } = await resolveRange(tx, ctx.location.timezone, "mtd");
  const on = ctx.permissions.has("marketing.view");
  const [rows, spend] = await Promise.all([leadSources(tx, loc, range), on ? spendInRange(tx, loc, range) : []]);
  const leads = rows.reduce((s, r) => s + r.leads, 0), spent = spend.reduce((s, r) => s + r.amount, 0);
  return (
    <>
      <Figures items={[{ label: "New leads this month", value: String(leads), href: "/leads" }, { label: "Booked", value: String(rows.reduce((s, r) => s + r.booked, 0)), href: "/leads" }, { label: "Sold", value: String(rows.reduce((s, r) => s + r.sold, 0)), href: "/leads" },
        ...(on ? [{ label: "Cost per lead", value: spent > 0 && leads > 0 ? money(spent / leads) : "—", hint: spent > 0 ? `${money(spent)} spent` : "Add what you spent to see this", href: "/sources" }] : [])]} />
      <Section title="Where this month's leads came from" href={on ? "/sources" : undefined}>{rows.length === 0 ? <Quiet>No new leads yet this month.</Quiet> : <ul className="space-y-3 px-5 pb-5">{[...rows].sort((a, b) => b.leads - a.leads).slice(0, 8).map((r) => (
        <li key={r.source} className="text-[13.5px]"><div className="mb-1 flex justify-between gap-3"><span className="truncate font-medium">{r.source}</span><span className="shrink-0 text-muted">{r.leads} lead{r.leads === 1 ? "" : "s"}, {r.booked} booked, {r.sold} sold</span></div>
          <div className="h-2 overflow-hidden rounded-full bg-surface-muted"><div className="h-full rounded-full bg-primary" style={{ width: `${(r.leads / Math.max(...rows.map((x) => x.leads))) * 100}%` }} /></div></li>))}</ul>}</Section>
    </>
  );
}
