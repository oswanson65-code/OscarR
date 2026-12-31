import Link from "next/link";
import { redirect } from "next/navigation";
import { ArrowRight, Search } from "lucide-react";
import type { AppContext } from "@/lib/auth/context";
import type { Role } from "@/lib/auth/permissions";
import type { Tx } from "@/lib/db";
import { withUser } from "@/lib/db";
import { courses, here, myTasks, people, progress, toRead, waiting, work } from "@/lib/hq/data";
import { DEPTS, hrefFor, KINDS, type Dept, type Kind } from "@/lib/hq/types";
import { Bar, Block, day, longDay, None, Row, Rows } from "@/components/hq/parts";
import { NavIcon } from "@/components/shell/icons";
import { Button } from "@/components/ui/button";
import { localToday } from "@/lib/backoffice/flow";
import { StarterButton } from "@/components/hq/actions";

type Short = { id: string; slug: string; kind: Kind; title: string };
type Go = [label: string, href: string, icon: string];
/** What each kind of work reaches for most. One tap from home. */
const QUICK: [Role[], Go[]][] = [
  [["sales_rep", "appointment_setter"], [["Start a live call", "/sales", "PhoneCall"], ["Objections", "/library?kind=answer", "Quote"], ["Scripts and texts", "/library?kind=script&dept=sales", "MessagesSquare"], ["Products", "/library?kind=product", "Droplets"], ["Prices", "/sales?go=price", "Tags"]]],
  [["technician", "subcontractor"], [["Field sheet", "/field", "Wrench"], ["Install checklist", "/item/install-a-system", "ListChecks"], ["Troubleshooting", "/item/troubleshoot-a-system", "CircleHelp"], ["When to stop and call", "/item/when-to-stop-and-call", "PhoneCall"]]],
  [["customer_service"], [["Customer questions", "/library?kind=answer", "Quote"], ["Customer care procedures", "/library?dept=care", "ListChecks"], ["Troubleshooting", "/item/troubleshoot-a-system", "Wrench"]]],
  [["marketing_manager"], [["Marketing procedures", "/library?dept=marketing", "ListChecks"], ["What we can and can’t say", "/item/what-we-never-say", "ShieldCheck"]]],
  [["location_manager", "general_manager"], [["Team training", "/people", "GraduationCap"], ["Operations procedures", "/library?dept=operations", "ListChecks"], ["Hiring playbooks", "/library?dept=hiring", "UserPlus"]]],
  [["owner", "executive_admin"], [["Add a person", "/people?new=1", "UserPlus"], ["Add Resource", "/library/new", "Upload"], ["Add a location", "/launch?new=1", "MapPin"], ["Google Drive", "/review/drive", "Library"]]],
];
const BASIC: Go[] = [["Academy", "/learn", "GraduationCap"], ["How the company works", "/library?dept=company", "BookOpen"], ["Procedures", "/library?kind=sop", "ListChecks"], ["Ask a question", "/ask", "CircleHelp"]];

export async function Headquarters({ ctx }: { ctx: AppContext }) {
  const first = ctx.fullName?.trim().split(/\s+/)[0], leads = ctx.permissions.has("hq.manage");
  const quick = (QUICK.find(([r]) => r.some((x) => ctx.roles.includes(x) && (x !== "sales_rep" || !leads))) ?? [[], BASIC])[1];
  const d = await withUser(ctx.userId, async (tx) => {
    const mine = (await courses(tx, ctx, { id: ctx.userId, roles: ctx.roles })).filter((c) => c.required && c.lessons.length > 0 && c.done < c.lessons.length).sort((a, b) => Number(b.assigned) - Number(a.assigned));
    // Someone's first visit opens their training, so a new hire never has to look for it.
    const [{ w }] = await tx<{ w: boolean }[]>`select hq_welcome(${ctx.organization.id}) as w`;
    const [today, read, tasks, changes, used, saved, [n]] = await Promise.all([
      localToday(tx, ctx.location.id), toRead(tx, ctx), myTasks(tx, ctx),
      tx<{ id: string; slug: string; kind: Kind; title: string; summary: string; department: Dept; at: Date; version: number }[]>`
        select i.id, i.slug, i.kind, i.title, i.summary, i.department, greatest(i.reviewed_at, i.updated_at) as at, i.version from hq_items i
        where ${here(tx, ctx)} and i.status = 'approved' and (i.kind = 'news' or i.updated_at > now() - interval '45 days') order by (i.kind = 'news' and i.updated_at > now() - interval '14 days') desc, at desc limit 5`,
      tx<Short[]>`select i.id, i.slug, i.kind, i.title from hq_shelf s join hq_items i on i.id = s.item_id where s.profile_id = ${ctx.userId} and s.views > 1 and i.kind not in ('lesson', 'course') and i.status = 'approved' and ${here(tx, ctx)} order by s.views desc, s.viewed_at desc limit 5`,
      tx<Short[]>`select i.id, i.slug, i.kind, i.title from hq_shelf s join hq_items i on i.id = s.item_id where s.profile_id = ${ctx.userId} and s.saved and i.status <> 'archived' and ${here(tx, ctx)} order by i.title limit 5`,
      tx<{ n: number }[]>`select count(*)::int as n from hq_items where organization_id = ${ctx.organization.id}`,
    ]);
    return { w, today, read, courses: mine, tasks, changes, used, saved, empty: n.n === 0, lead: leads ? await leadership(tx, ctx) : null };
  });
  const next = d.courses[0], up = next?.lessons.find((l) => !l.done && !l.waiting), held = next?.lessons.filter((l) => l.waiting).length;
  if (d.w && next) redirect(`/learn/${next.slug}`);
  const simple = (l: Short[]) => <Rows>{l.map((i) => <Row key={i.id} href={hrefFor(i)} icon={KINDS[i.kind].icon} title={i.title} />)}</Rows>;
  return (
    <div className="mx-auto max-w-5xl space-y-9">
      <div>
        <h1 className="text-[22px] font-semibold tracking-[-0.02em]">{first ? `Hi, ${first}` : "Home"}</h1>
        <form action="/ask" className="relative mt-3"><Search className="absolute left-4 top-1/2 size-[18px] -translate-y-1/2 text-muted" aria-hidden />
          <input name="q" required minLength={2} aria-label="Ask a question or search" placeholder="Ask a question or search" className="h-12 w-full rounded-xl border bg-surface pl-11 pr-4 text-[15px] placeholder:text-muted focus-visible:border-primary focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-primary/15" /></form>
        <nav aria-label="Used most" className="mt-3 flex flex-wrap gap-2">{quick.map(([label, href, icon]) => (
          <Button key={href} asChild variant="secondary"><Link href={href}><NavIcon name={icon} /> {label}</Link></Button>))}</nav>
      </div>
      {next && <section aria-label="Your training" className="rounded-xl border p-5"><div className="flex flex-wrap items-center justify-between gap-4"><div className="min-w-0 flex-1 basis-64"><h2 className="text-[13px] font-medium text-muted">{next.title}{next.due && <span className={next.due < d.today ? "text-danger" : ""}>, due {day(next.due)}</span>}</h2><p className="mt-0.5 text-[18px] font-semibold tracking-[-0.01em]">{up ? up.title : "Waiting for your manager to sign off"}</p></div>
        <Button asChild><Link href={up ? `/item/${up.slug}?course=${next.slug}` : `/learn/${next.slug}`}>{!up ? "Open the course" : next.done || held ? "Continue training" : "Start training"} <ArrowRight /></Link></Button></div>
        <div className="mt-4"><Bar value={next.done} of={next.lessons.length} label={next.title} /></div><p className="mt-1.5 text-[13px] text-muted">{next.done} of {next.lessons.length} lessons done{!!held && `, ${held} waiting for sign-off`}{d.courses.length > 1 && <>. <Link href="/learn" className="text-primary hover:underline">{d.courses.length - 1} more {d.courses.length === 2 ? "course" : "courses"}</Link></>}</p></section>}
      {d.empty && ctx.permissions.has("hq.founder") && <div className="rounded-xl border p-5"><h2 className="text-[15px] font-semibold">The library is empty</h2><p className="mb-3 mt-1 text-[14px] text-muted">Start with ready-made training, procedures and sales answers. Everything arrives as a draft for you to publish.</p><StarterButton /></div>}
      <div className="grid gap-9 lg:grid-cols-2 [&>*]:min-w-0">
        {d.read.length + d.tasks.length > 0 && <Block title="Needs you" href={d.tasks.length > 5 ? "/work" : undefined}><Rows>
          {d.read.slice(0, 5).map((i) => <Row key={i.id} href={hrefFor(i)} icon="ShieldCheck" title={i.title} detail={i.again ? "Changed. Read it and confirm." : "Read it and confirm"} />)}
          {d.tasks.slice(0, 5).map((t) => <Row key={t.id} href={t.parent_id && t.kind === "step" ? `/launch/${t.parent_id}` : `/work#${t.id}`} icon="ListChecks" title={t.title} alert={!!t.due_on && t.due_on < d.today} detail={[t.parent, t.status === "blocked" && "Blocked", t.due_on && `${t.due_on < d.today ? "Was due" : "Due"} ${day(t.due_on)}`].filter(Boolean).join(" · ")} />)}</Rows></Block>}
        {d.lead}
        {d.used.length > 0 && <Block title="You use these most">{simple(d.used)}</Block>}
        {d.saved.length > 0 && <Block title="Saved" href="/library?show=saved">{simple(d.saved)}</Block>}
        {d.changes.length > 0 && <Block title="Recently updated" href="/library?show=new"><Rows>{d.changes.map((c) => <Row key={c.id} href={hrefFor(c)} icon={KINDS[c.kind].icon} title={c.title} detail={`${c.version > 1 ? "Updated" : "New"} ${longDay(c.at)} · ${c.kind === "news" ? c.summary || "Announcement" : `${KINDS[c.kind].label}, ${DEPTS[c.department]}`}`} />)}</Rows></Block>}
      </div>
    </div>
  );
}

/** For managers and the owner: what is waiting on them, and who is stuck in training. */
async function leadership(tx: Tx, ctx: AppContext) {
  const wide = ctx.permissions.has("hq.standards"), approve = ctx.permissions.has("hq.approve");
  const [w, team, launches, [n]] = await Promise.all([
    waiting(tx, ctx), people(tx, ctx), work(tx, ctx, tx`w.kind = 'launch' and w.status not in ('done', 'dropped')`),
    tx<{ broken: number; gaps: number }[]>`select count(*) filter (where drive->>'state' in ('missing', 'changed'))::int as broken, count(*) filter (where 'needs-details' = any(tags))::int as gaps from hq_items where organization_id = ${ctx.organization.id} and status <> 'archived'`,
  ]);
  const others = team.filter((p) => p.id !== ctx.userId), prog = await progress(tx, ctx, others);
  const training = others.flatMap((p) => { const x = prog.get(p.id); return x?.all ? [{ p, ...x }] : []; }).sort((a, b) => a.done / a.all - b.done / b.all);
  const need: [number, string, string][] = [[w.questions.length, "Questions and problems from the team", "/review#questions"], [w.changes.length, "Changes to approve", "/review#changes"], [w.review.length, "Documents to review", "/review"], ...(wide ? [[n.broken, "Changed or gone in Google Drive", "/review#drive"], [n.gaps, "Documents with something missing", "/review/all?show=gaps"]] as [number, string, string][] : []), [w.overdue.length, "Past their review date", "/review#overdue"]];
  const open = approve ? need.filter(([n]) => n > 0) : [];
  return (
    <>
      {approve && <Block title="Content to look at" href="/review">{open.length === 0 ? <None>Nothing is waiting.</None> : <Rows>{open.map(([n, label, href]) => <Row key={label} href={href} title={label} right={<span className="tabular text-[14px] font-semibold">{n}</span>} />)}</Rows>}</Block>}
      <Block title="Team training" href="/people">
        {training.length === 0 ? <None>{others.length ? "No required training has been published yet." : "Nobody else has joined yet."}{!others.length && ctx.permissions.has("hq.people") && <> <Link href="/people?new=1" className="text-primary hover:underline">Add a person</Link></>}</None> : <ul className="space-y-3 border-y py-3">{training.slice(0, 5).map(({ p, done, all }) => (
          <li key={p.id}><Link href={`/people/${p.id}`} className="block text-[13.5px] hover:text-primary"><span className="mb-1 flex justify-between gap-3"><span className="truncate font-medium">{p.name}</span><span className="shrink-0 text-muted">{done} of {all}</span></span><Bar value={done} of={all} label={`${p.name}’s training`} /></Link></li>))}</ul>}
      </Block>
      {launches.length > 0 && <Block title="Location launches" href="/launch"><Rows>{launches.map((l) => <Row key={l.id} href={`/launch/${l.id}`} title={l.title} />)}</Rows></Block>}
    </>
  );
}
