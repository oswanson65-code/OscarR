import Link from "next/link";
import { ArrowRight, Search } from "lucide-react";
import type { AppContext } from "@/lib/auth/context";
import type { Role } from "@/lib/auth/permissions";
import type { Tx } from "@/lib/db";
import { withUser } from "@/lib/db";
import { courses, here, myTasks, people, toRead, waiting, work } from "@/lib/hq/data";
import { DEPT_IDS, DEPTS, hrefFor, KINDS, type Dept, type Kind } from "@/lib/hq/types";
import { Bar, Block, day, longDay, None, Row, Rows } from "@/components/hq/parts";
import { NavIcon } from "@/components/shell/icons";
import { Button } from "@/components/ui/button";
import { localToday } from "@/lib/backoffice/flow";
import { inTz, requestNow } from "@/lib/server/format";
import { StarterButton } from "@/components/hq/actions";

type Go = [label: string, href: string, icon: string];
/** What each kind of work reaches for most. One tap from home. */
const QUICK: [Role[], Go[]][] = [
  [["sales_rep", "appointment_setter"], [["Start a sales call", "/sales", "PhoneCall"], ["Customer questions", "/library?kind=answer", "Quote"], ["Scripts and texts", "/library?kind=script&dept=sales", "MessagesSquare"], ["Products", "/library?kind=product", "Droplets"], ["Prices", "/sales?go=price", "Tags"]]],
  [["technician", "subcontractor"], [["Install checklist", "/item/install-a-system", "ListChecks"], ["Equipment and manuals", "/library?kind=product", "Droplets"], ["Troubleshooting", "/item/troubleshoot-a-system", "Wrench"], ["All install procedures", "/library?dept=installations", "BookOpen"], ["When to stop and call", "/item/when-to-stop-and-call", "PhoneCall"]]],
  [["customer_service"], [["Customer questions", "/library?kind=answer", "Quote"], ["Customer care procedures", "/library?dept=care", "ListChecks"], ["Troubleshooting", "/item/troubleshoot-a-system", "Wrench"], ["Products", "/library?kind=product", "Droplets"]]],
  [["marketing_manager"], [["Marketing procedures", "/library?dept=marketing", "ListChecks"], ["What we can and can’t say", "/item/what-we-never-say", "ShieldCheck"], ["Products", "/library?kind=product", "Droplets"], ["Add a file", "/library/new?kind=file", "Upload"]]],
  [["location_manager", "general_manager"], [["Operations procedures", "/library?dept=operations", "ListChecks"], ["Hiring playbooks", "/library?dept=hiring", "UserPlus"], ["Team training", "/people", "GraduationCap"], ["Locations", "/launch", "MapPin"], ["Add knowledge", "/library/new", "Upload"]]],
  [["owner", "executive_admin"], [["Add knowledge", "/library/new", "Upload"], ["Procedures", "/library?kind=sop", "ListChecks"], ["Hiring playbooks", "/library?dept=hiring", "UserPlus"], ["Locations", "/launch", "MapPin"], ["Founder workspace", "/founder", "Lightbulb"]]],
];
const BASIC: Go[] = [["Academy", "/learn", "GraduationCap"], ["How the company works", "/library?dept=company", "BookOpen"], ["Procedures", "/library?kind=sop", "ListChecks"], ["Ask a question", "/ask", "CircleHelp"]];

export async function Headquarters({ ctx }: { ctx: AppContext }) {
  const tz = ctx.location.timezone, now = new Date(requestNow());
  const hour = Number(inTz(now, tz, { hour: "numeric", hourCycle: "h23" })), first = ctx.fullName?.trim().split(/\s+/)[0];
  const quick = (QUICK.find(([r]) => r.some((x) => ctx.roles.includes(x) && (x !== "sales_rep" || !ctx.permissions.has("hq.manage")))) ?? [[], BASIC])[1].filter(([, h]) => h !== "/founder" || ctx.permissions.has("hq.founder"));
  const leads = ctx.permissions.has("hq.manage");
  const d = await withUser(ctx.userId, async (tx) => {
    const [today, read, mine, tasks, changes, [n]] = await Promise.all([
      localToday(tx, ctx.location.id), toRead(tx, ctx), courses(tx, ctx, { id: ctx.userId, roles: ctx.roles }), myTasks(tx, ctx),
      tx<{ id: string; slug: string; kind: Kind; title: string; summary: string; department: Dept; at: Date; version: number }[]>`
        select i.id, i.slug, i.kind, i.title, i.summary, i.department, greatest(i.reviewed_at, i.updated_at) as at, i.version from hq_items i
        where ${here(tx, ctx)} and i.status = 'approved' and (i.kind = 'news' or i.updated_at > now() - interval '45 days') order by (i.kind = 'news' and i.updated_at > now() - interval '14 days') desc, at desc limit 6`,
      tx<{ n: number }[]>`select count(*)::int as n from hq_items where organization_id = ${ctx.organization.id}`,
    ]);
    return { today, read, courses: mine.filter((c) => c.required && c.lessons.length > 0 && c.done < c.lessons.length), tasks, changes, empty: n.n === 0, lead: leads ? await leadership(tx, ctx) : null };
  });
  const next = d.courses[0], up = next?.lessons.find((l) => !l.done && !l.waiting);
  const todo = d.read.length + d.tasks.length + (next ? 1 : 0);
  return (
    <div className="mx-auto max-w-5xl space-y-9">
      <div>
        <h1 className="text-[26px] font-semibold leading-tight tracking-[-0.03em] md:text-[30px]">{hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening"}{first ? `, ${first}` : ""}</h1>
        <form action="/ask" className="relative mt-4"><Search className="absolute left-4 top-1/2 size-[18px] -translate-y-1/2 text-muted" aria-hidden />
          <input name="q" required minLength={2} aria-label="Ask a question or search" placeholder="Ask a question or search" className="h-12 w-full rounded-xl border bg-surface pl-11 pr-4 text-[15px] placeholder:text-muted focus-visible:border-primary focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-primary/15" /></form>
        <nav aria-label="Used most" className="mt-3 flex flex-wrap gap-2">{quick.map(([label, href, icon], i) => (
          <Button key={href} asChild variant={i === 0 ? "primary" : "secondary"}><Link href={href}><NavIcon name={icon} /> {label}</Link></Button>))}</nav>
      </div>
      {d.empty && ctx.permissions.has("hq.founder") && <div className="rounded-xl border p-5"><h2 className="text-[15px] font-semibold">Your headquarters is empty</h2><p className="mb-3 mt-1 text-[14px] text-muted">Add the starter library: procedures, training, sales answers, products, hiring playbooks and a launch plan. Everything arrives as a draft for you to approve.</p><StarterButton /></div>}
      <div className="grid gap-9 lg:grid-cols-2 [&>*]:min-w-0">
        <Block title="What you need to do" href="/work" link="My work">
          {todo === 0 ? <None>Nothing is waiting on you.</None> : <Rows>
            {d.read.slice(0, 4).map((i) => <Row key={i.id} href={hrefFor(i)} icon="ShieldCheck" title={i.title} detail={i.again ? "Changed. Read it and confirm." : "Read it and confirm"} />)}
            {next && <Row href={up ? `/item/${up.slug}?course=${next.slug}` : `/learn/${next.slug}`} icon="GraduationCap" title={`${next.done ? "Continue" : "Start"}: ${next.title}`} alert={!!next.due && next.due < d.today} detail={[`${next.done} of ${next.lessons.length} done`, next.due && `due ${day(next.due)}`, d.courses.length > 1 && `${d.courses.length - 1} more to do`].filter(Boolean).join(" · ")} />}
            {d.tasks.slice(0, 5).map((t) => <Row key={t.id} href={t.parent_id && t.kind === "step" ? `/launch/${t.parent_id}` : `/work#${t.id}`} icon="ListChecks" title={t.title} alert={!!t.due_on && t.due_on < d.today} detail={[t.parent, t.status === "blocked" && "Blocked", t.due_on && `${t.due_on < d.today ? "Was due" : "Due"} ${day(t.due_on)}`].filter(Boolean).join(" · ")} />)}
          </Rows>}
        </Block>
        <Block title="What changed" href="/library?show=new">
          {d.changes.length === 0 ? <None>Nothing new yet.</None> : <Rows>{d.changes.map((c) => <Row key={c.id} href={hrefFor(c)} icon={KINDS[c.kind].icon} title={c.title} detail={`${c.version > 1 ? "Updated" : "New"} ${longDay(c.at)} · ${c.kind === "news" ? c.summary || "Announcement" : `${KINDS[c.kind].label}, ${DEPTS[c.department]}`}`} />)}</Rows>}
        </Block>
        {d.lead}
      </div>
    </div>
  );
}

/** For managers and the owner: what is holding the company back, not how much it sold. */
async function leadership(tx: Tx, ctx: AppContext) {
  const [w, team, launches, cover, decisions] = await Promise.all([
    waiting(tx, ctx), people(tx, ctx), work(tx, ctx, tx`w.kind = 'launch' and w.status not in ('done', 'dropped')`),
    tx<{ department: Dept; ok: number; all: number }[]>`select i.department, count(*) filter (where i.status = 'approved')::int as ok, count(*)::int as all from hq_items i where ${here(tx, ctx)} and i.kind in ('sop', 'policy') and i.status <> 'archived' group by 1`,
    ctx.permissions.has("hq.founder") ? work(tx, ctx, tx`w.kind = 'decision' and w.status in ('open', 'doing', 'blocked')`) : Promise.resolve([]),
  ]);
  const steps = launches.length ? await work(tx, ctx, tx`w.parent_id = any(${launches.map((l) => l.id)}::uuid[])`, 1000) : [];
  const others = team.filter((p) => p.id !== ctx.userId).slice(0, 40);
  const training = [];
  for (const p of others) { const c = (await courses(tx, ctx, p)).filter((x) => x.required); const all = c.reduce((s, x) => s + x.lessons.length, 0); if (all) training.push({ p, done: c.reduce((s, x) => s + x.done, 0), all }); }
  training.sort((a, b) => a.done / a.all - b.done / b.all);
  const need: [number, string, string][] = [[w.questions.length, "Questions and ideas from the team", "/review#questions"], [w.changes.length, "Changes to approve", "/review#changes"], [w.review.length, "Documents awaiting approval", "/review"], [w.overdue.length, "Documents past their review date", "/review#overdue"], [decisions.length, "Open decisions", "/founder?kind=decision"]];
  const open = need.filter(([n]) => n > 0);
  return (
    <>
      <Block title="Waiting on management">
        {open.length === 0 ? <None>Nothing is waiting.</None> : <Rows>{open.map(([n, label, href]) => <Row key={label} href={href} title={label} right={<span className="tabular text-[14px] font-semibold">{n}</span>} />)}</Rows>}
      </Block>
      <Block title="Location launches" href="/launch">
        {launches.length === 0 ? <None>No launches are running.</None> : <Rows>{launches.map((l) => {
          const mine = steps.filter((s) => s.parent_id === l.id), must = mine.filter((s) => s.critical && !(s.status === "done" && (!s.needs_approval || s.approved_at))).length, stuck = mine.filter((s) => s.status === "blocked").length;
          return <Row key={l.id} href={`/launch/${l.id}`} title={l.title} alert={stuck > 0} detail={`${must ? `Not ready: ${must} must-do ${must === 1 ? "item" : "items"} left` : "Every must-do is finished"}${stuck ? `, ${stuck} blocked` : ""}`} />;
        })}</Rows>}
      </Block>
      <Block title="Team training" href="/people">
        {training.length === 0 ? <None>{others.length ? "No required training has been approved yet." : "Nobody else has joined yet. Invite people in Settings."}</None> : <ul className="space-y-3 border-y py-3">{training.slice(0, 5).map(({ p, done, all }) => (
          <li key={p.id}><Link href={`/people/${p.id}`} className="block text-[13.5px] hover:text-primary"><span className="mb-1 flex justify-between gap-3"><span className="truncate font-medium">{p.name}</span><span className="shrink-0 text-muted">{done} of {all}</span></span><Bar value={done} of={all} label={`${p.name}’s training`} /></Link></li>))}</ul>}
      </Block>
      <Block title="Procedures by department">
        <ul className="border-y">{DEPT_IDS.map((k) => { const c = cover.find((x) => x.department === k); return (
          <li key={k}><Link href={`/library?dept=${k}`} className="flex min-h-9 items-center justify-between gap-3 py-1 text-[13.5px] hover:text-primary"><span>{DEPTS[k]}</span><span className="text-muted">{!c ? "None written" : `${c.ok} of ${c.all} approved`}</span></Link></li>); })}</ul>
        <Link href="/item/what-only-oscar-knows" className="mt-2 inline-flex items-center gap-1 text-[13px] font-medium text-primary hover:underline">What still depends on the founder <ArrowRight className="size-3.5" /></Link>
      </Block>
    </>
  );
}
