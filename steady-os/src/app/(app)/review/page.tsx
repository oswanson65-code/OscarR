import Link from "next/link";
import { Plus } from "lucide-react";
import { requirePage } from "@/lib/auth/context";
import { withUser } from "@/lib/db";
import { waiting } from "@/lib/hq/data";
import { DEPTS, hrefFor, KINDS, type Kind } from "@/lib/hq/types";
import { AnswerForm, ApproveList, DecideButtons, StarterButton, StatusButtons } from "@/components/hq/actions";
import { CheckedButton, ContentTabs, PublishCourse } from "@/components/hq/content";
import { Block, longDay, None } from "@/components/hq/parts";
import { PageHeader } from "@/components/ui/basic";
import { Button } from "@/components/ui/button";

export const metadata = { title: "Content Management" };

export default async function Review() {
  const ctx = await requirePage("hq.approve");
  const [w, bad, ready, n] = await withUser(ctx.userId, async (tx) => {
    const wide = ctx.permissions.has("hq.standards"), org = ctx.organization.id;
    return [await waiting(tx, ctx),
      wide ? await tx<{ id: string; slug: string; kind: Kind; title: string; state: string }[]>`select id, slug, kind, title, drive->>'state' as state from hq_items where organization_id = ${org} and status <> 'archived' and drive->>'state' in ('missing', 'changed') order by title limit 100` : [],
      wide ? await tx<{ id: string; slug: string; title: string; left: number }[]>`select c.id, c.slug, c.title, (select count(*)::int from hq_links k join hq_items l on l.id = k.to_id where k.from_id = c.id and k.rel = 'lesson' and l.status in ('draft', 'review') and not 'needs-details' = any(l.tags)) as left from hq_items c where c.organization_id = ${org} and c.kind = 'course' and c.status <> 'archived' order by coalesce((c.data->>'order')::int, 100), c.title` : [],
      (await tx<{ n: number }[]>`select count(*)::int as n from hq_items where organization_id = ${org}`)[0].n] as const;
  });
  const open = ready.filter((c) => c.left > 0);
  // Sales, installs and operations first: approving those puts the most people to work.
  const order = ["sales", "installations", "operations", "care", "company", "marketing", "hiring", "locations"] as const;
  const groups = order.map((d) => ({ name: DEPTS[d], items: w.review.filter((i) => i.department === d).map((i) => ({ id: i.id, title: i.title, detail: [KINDS[i.kind].label, i.summary].filter(Boolean).join(" · "), gap: i.gap, href: hrefFor(i) })) })).filter((g) => g.items.length);
  return (
    <div className="mx-auto max-w-3xl space-y-9">
      <div><PageHeader title="Content Management" actions={<div className="flex gap-2">{ctx.permissions.has("hq.founder") && <StarterButton again={n > 0} />}<Button asChild><Link href="/library/new"><Plus /> Add Resource</Link></Button></div>} /><ContentTabs wide={ctx.permissions.has("hq.standards")} /></div>
      <Block title="Questions and ideas from the team" id="questions">
        {w.questions.length === 0 ? <None>None are waiting.</None> : <ul className="divide-y border-y">{w.questions.map((q) => (
          <li key={q.id} className="py-3"><p className="text-[15px] font-medium">{q.title}</p>{q.detail && <p className="text-[14px]">{q.detail}</p>}<p className="text-[13px] text-muted">{q.by}, {longDay(q.created_at)}</p><AnswerForm id={q.id} />
            <Button asChild size="sm" variant="link"><Link href={`/library/new?title=${encodeURIComponent(q.title.slice(0, 180))}`}>Write it up for everyone</Link></Button></li>))}</ul>}
      </Block>
      {w.changes.length > 0 && <Block title="Changes to approve" id="changes"><ul className="divide-y border-y">{w.changes.map((c) => (
        <li key={c.id} className="flex flex-wrap items-center justify-between gap-3 py-3"><div className="min-w-0 flex-1 basis-60"><p className="text-[15px] font-medium">{c.title}</p><p className="text-[13px] text-muted">{c.by}, {longDay(c.created_at)}{c.note && `: ${c.note}`}</p><p className="text-[13px]"><Link href={`/item/${c.slug}?v=${c.id}`} className="text-primary hover:underline">See the change</Link> · <Link href={hrefFor(c)} className="text-primary hover:underline">See it now</Link></p></div><DecideButtons id={c.id} /></li>))}</ul></Block>}
      {open.length > 0 && <Block title="Courses ready to publish"><ul className="divide-y border-y">{open.map((c) => <li key={c.id} className="flex flex-wrap items-center justify-between gap-3 py-2.5"><Link href={`/learn/${c.slug}`} className="text-[14.5px] font-medium hover:text-primary">{c.title}<span className="block text-[12.5px] font-normal text-muted">{c.left} {c.left === 1 ? "lesson" : "lessons"} not live yet</span></Link><PublishCourse id={c.id} /></li>)}</ul></Block>}
      {bad.length > 0 && <Block title="Changed or gone in Google Drive" id="drive"><ul className="divide-y border-y">{bad.map((i) => <li key={i.id} className="flex flex-wrap items-center justify-between gap-3 py-2.5"><Link href={hrefFor(i)} className="text-[14px] font-medium hover:text-primary">{i.title}<span className="block text-[12.5px] font-normal text-muted">{i.state === "missing" ? "It was moved, deleted or isn’t shared any more. Employees see a message instead." : "The file changed after it was last checked. Employees already see the new one."}</span></Link>{i.state === "changed" ? <CheckedButton id={i.id} /> : <Button asChild size="sm" variant="secondary"><Link href={`/item/${i.slug}/edit`}>Fix the link</Link></Button>}</li>)}</ul></Block>}
      <Block title="Awaiting approval">{groups.length === 0 ? <None>Nothing is waiting for approval.</None> : <ApproveList groups={groups} />}</Block>
      {w.overdue.length > 0 && <Block title="Past their review date" id="overdue"><ul className="divide-y border-y">{w.overdue.map((i) => <li key={i.id} className="flex flex-wrap items-center justify-between gap-3 py-2.5"><Link href={hrefFor(i)} className="text-[14px] font-medium hover:text-primary">{i.title}<span className="block text-[12.5px] font-normal text-muted">Last checked {longDay(i.reviewed_at)}</span></Link><StatusButtons id={i.id} status="approved" /></li>)}</ul></Block>}
      {w.stale.length > 0 && <Block title="May need updating"><ul className="divide-y border-y">{w.stale.map((i) => <li key={i.id} className="flex flex-wrap items-center justify-between gap-3 py-2.5"><Link href={hrefFor(i)} className="text-[14px] font-medium hover:text-primary">{i.title}<span className="block text-[12.5px] font-normal text-muted">“{i.source}” changed after this was last checked</span></Link><StatusButtons id={i.id} status="approved" /></li>)}</ul></Block>}
    </div>
  );
}
