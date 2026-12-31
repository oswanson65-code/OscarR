import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, Check, Pencil } from "lucide-react";
import { requirePage } from "@/lib/auth/context";
import { withUser } from "@/lib/db";
import { courses, people } from "@/lib/hq/data";
import { PublishCourse } from "@/components/hq/content";
import { AssignForm } from "@/components/hq/actions";
import { Bar, day, StatusBadge } from "@/components/hq/parts";
import { ROLE_LABELS } from "@/lib/auth/permissions";
import { Badge } from "@/components/ui/basic";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/ui/cn";

export const metadata = { title: "Course" };

export default async function CoursePage({ params }: { params: Promise<{ slug: string }> }) {
  const ctx = await requirePage("hq.view"), { slug } = await params;
  const { c, team } = await withUser(ctx.userId, async (tx) => ({ c: (await courses(tx, ctx, { id: ctx.userId, roles: ctx.roles }, slug))[0], team: ctx.permissions.has("hq.manage") ? await people(tx, ctx) : [] }));
  if (!c) notFound();
  const gaps = !ctx.permissions.has("hq.edit") ? [] : await withUser(ctx.userId, (tx) => tx<{ id: string; slug: string; title: string }[]>`select l.id, l.slug, l.title from hq_links k join hq_items l on l.id = k.to_id where k.from_id = ${c.id} and k.rel = 'lesson' and l.status in ('draft', 'review') and 'needs-details' = any(l.tags) order by k.position`);
  const sections = [...new Set(c.lessons.map((l) => l.section))], next = c.lessons.find((l) => !l.done && !l.waiting), minutes = c.lessons.filter((l) => !l.done).reduce((s, l) => s + (l.minutes ?? 0), 0);
  return (
    <div className="mx-auto max-w-3xl space-y-7">
      <header>
        <Link href="/learn" className="mb-3 inline-flex min-h-8 items-center gap-1.5 text-[13px] text-muted hover:text-foreground"><ArrowLeft className="size-3.5" /> Academy</Link>
        <div className="flex flex-wrap items-start justify-between gap-3"><div className="min-w-0 flex-1 basis-72"><h1 className="text-[26px] font-semibold leading-tight tracking-[-0.03em] md:text-[30px]">{c.title}</h1>{c.summary && <p className="mt-1.5 text-[15px] text-muted">{c.summary}</p>}</div>
          <div className="flex gap-2">{team.length > 0 && c.status === "approved" && <AssignForm item={c.id} people={team.map((p) => ({ id: p.id, name: p.name }))} roles={Object.entries(ROLE_LABELS).map(([id, name]) => ({ id, name }))} wide={ctx.permissions.has("hq.standards")} />}{ctx.permissions.has("hq.edit") && <Button asChild variant="secondary"><Link href={`/item/${c.slug}/edit`}><Pencil /> Edit</Link></Button>}</div></div>
        <div className="mt-4 space-y-2"><Bar value={c.done} of={c.lessons.length} label="Your progress" /><p className="text-[13px] text-muted">{c.done} of {c.lessons.length} done{minutes > 0 && `, about ${minutes < 90 ? `${minutes} minutes` : `${Math.round(minutes / 60)} hours`} left`}{c.due && `, due ${day(c.due)}`}</p></div>
        {next && c.status === "approved" && <Button asChild className="mt-4"><Link href={`/item/${next.slug}?course=${c.slug}`}>{c.done ? "Continue" : "Start"}: {next.title}</Link></Button>}
      </header>
      {c.status !== "approved" && <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-warning/40 bg-warning/5 px-4 py-3"><span className="flex items-center gap-2 text-[14px]"><StatusBadge status={c.status} /> Employees can’t see this course yet.</span>{ctx.permissions.has("hq.standards") && <PublishCourse id={c.id} />}</div>}
      {gaps.length > 0 && <div className="rounded-xl border px-4 py-3 text-[14px]"><p className="font-medium">Still missing, and hidden from employees</p><ul className="mt-1 space-y-0.5">{gaps.map((g) => <li key={g.id}><Link href={`/item/${g.slug}`} className="text-primary hover:underline">{g.title}</Link></li>)}</ul></div>}
      {sections.map((s) => (
        <section key={s}>{s && <h2 className="mb-1.5 text-[15px] font-semibold">{s}</h2>}
          <ol className="divide-y border-y">{c.lessons.filter((l) => l.section === s).map((l) => (
            <li key={l.id}><Link href={`/item/${l.slug}?course=${c.slug}`} className="flex min-h-12 items-center gap-3 py-2 text-[14.5px] hover:text-primary sm:px-2">
              <span className={cn("grid size-5 shrink-0 place-items-center rounded-full border", l.done && "border-primary bg-primary text-primary-foreground")}>{l.done && <Check className="size-3" />}<span className="sr-only">{l.done ? "Done" : "Not done"}</span></span>
              <span className="min-w-0 flex-1">{l.title}</span>
              {l.waiting ? <Badge tone="warning">Needs sign-off</Badge> : l.passed && !l.done ? <Badge tone="danger">Expired</Badge> : l.practical && !l.done ? <Badge>Manager signs off</Badge> : null}{l.minutes && <span className="shrink-0 text-[13px] text-muted">{l.minutes} min</span>}
            </Link></li>))}</ol></section>))}
      <p className="text-[13px] text-muted">Finishing a course here shows you know how Steady works. It isn’t a license or an outside certification.</p>
    </div>
  );
}
