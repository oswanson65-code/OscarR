import Link from "next/link";
import { requirePage } from "@/lib/auth/context";
import { withUser } from "@/lib/db";
import { waiting } from "@/lib/hq/data";
import { DEPTS, hrefFor, KINDS } from "@/lib/hq/types";
import { AnswerForm, ApproveList, DecideButtons, StarterButton, StatusButtons } from "@/components/hq/actions";
import { Block, longDay, None } from "@/components/hq/parts";
import { PageHeader } from "@/components/ui/basic";
import { Button } from "@/components/ui/button";

export const metadata = { title: "Review" };

export default async function Review() {
  const ctx = await requirePage("hq.approve");
  const w = await withUser(ctx.userId, (tx) => waiting(tx, ctx));
  // Sales, installs and operations first: approving those puts the most people to work.
  const order = ["sales", "installations", "operations", "care", "company", "marketing", "hiring", "locations"] as const;
  const groups = order.map((d) => ({ name: DEPTS[d], items: w.review.filter((i) => i.department === d).map((i) => ({ id: i.id, title: i.title, detail: [KINDS[i.kind].label, i.summary].filter(Boolean).join(" · "), gap: i.gap, href: hrefFor(i) })) })).filter((g) => g.items.length);
  return (
    <div className="mx-auto max-w-3xl space-y-9">
      <PageHeader title="Review" actions={ctx.permissions.has("hq.founder") && w.review.length === 0 ? <StarterButton /> : undefined} />
      <Block title="Questions and ideas from the team" id="questions">
        {w.questions.length === 0 ? <None>None are waiting.</None> : <ul className="divide-y border-y">{w.questions.map((q) => (
          <li key={q.id} className="py-3"><p className="text-[15px] font-medium">{q.title}</p>{q.detail && <p className="text-[14px]">{q.detail}</p>}<p className="text-[13px] text-muted">{q.by}, {longDay(q.created_at)}</p><AnswerForm id={q.id} />
            <Button asChild size="sm" variant="link"><Link href={`/library/new?title=${encodeURIComponent(q.title.slice(0, 180))}`}>Write it up for everyone</Link></Button></li>))}</ul>}
      </Block>
      {w.changes.length > 0 && <Block title="Changes to approve" id="changes"><ul className="divide-y border-y">{w.changes.map((c) => (
        <li key={c.id} className="flex flex-wrap items-center justify-between gap-3 py-3"><div className="min-w-0 flex-1 basis-60"><p className="text-[15px] font-medium">{c.title}</p><p className="text-[13px] text-muted">{c.by}, {longDay(c.created_at)}{c.note && `: ${c.note}`}</p><p className="text-[13px]"><Link href={`/item/${c.slug}?v=${c.id}`} className="text-primary hover:underline">See the change</Link> · <Link href={hrefFor(c)} className="text-primary hover:underline">See it now</Link></p></div><DecideButtons id={c.id} /></li>))}</ul></Block>}
      <Block title="Awaiting approval">{groups.length === 0 ? <None>Nothing is waiting for approval.</None> : <ApproveList groups={groups} />}</Block>
      {w.overdue.length > 0 && <Block title="Past their review date" id="overdue"><ul className="divide-y border-y">{w.overdue.map((i) => <li key={i.id} className="flex flex-wrap items-center justify-between gap-3 py-2.5"><Link href={hrefFor(i)} className="text-[14px] font-medium hover:text-primary">{i.title}<span className="block text-[12.5px] font-normal text-muted">Last checked {longDay(i.reviewed_at)}</span></Link><StatusButtons id={i.id} status="approved" /></li>)}</ul></Block>}
      {w.stale.length > 0 && <Block title="May need updating"><ul className="divide-y border-y">{w.stale.map((i) => <li key={i.id} className="flex flex-wrap items-center justify-between gap-3 py-2.5"><Link href={hrefFor(i)} className="text-[14px] font-medium hover:text-primary">{i.title}<span className="block text-[12.5px] font-normal text-muted">“{i.source}” changed after this was last checked</span></Link><StatusButtons id={i.id} status="approved" /></li>)}</ul></Block>}
    </div>
  );
}
