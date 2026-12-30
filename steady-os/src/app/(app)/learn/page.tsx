import Link from "next/link";
import { requirePage } from "@/lib/auth/context";
import { ROLE_LABELS } from "@/lib/auth/permissions";
import { withUser } from "@/lib/db";
import { courses, type Course } from "@/lib/hq/data";
import { Bar, Block, day, Row, Rows, StatusBadge } from "@/components/hq/parts";
import { AssignForm } from "@/components/hq/actions";
import { people } from "@/lib/hq/data";
import { EmptyState, PageHeader } from "@/components/ui/basic";
import { Button } from "@/components/ui/button";

export const metadata = { title: "Academy" };

const CourseRow = ({ c }: { c: Course }) => (
  <li><Link href={`/learn/${c.slug}`} className="group block py-3 sm:px-2 hover:bg-surface-muted/60">
    <span className="flex items-baseline justify-between gap-3"><span className="text-[15px] font-medium group-hover:text-primary">{c.title}</span><span className="shrink-0 text-[13px] text-muted">{c.lessons.length ? c.done === c.lessons.length ? "Finished" : `${c.done} of ${c.lessons.length}` : "No lessons yet"}</span></span>
    <span className="mb-2 block truncate text-[13px] text-muted">{[c.summary, c.due && c.done < c.lessons.length && `Due ${day(c.due)}`].filter(Boolean).join(" · ")}</span>
    <Bar value={c.done} of={c.lessons.length} label={c.title} /></Link></li>
);

export default async function Academy() {
  const ctx = await requirePage("hq.view");
  const edit = ctx.permissions.has("hq.edit"), manage = ctx.permissions.has("hq.manage");
  const { all, drafts, team } = await withUser(ctx.userId, async (tx) => ({
    all: await courses(tx, ctx, { id: ctx.userId, roles: ctx.roles }), team: manage ? await people(tx, ctx) : [],
    drafts: edit ? await tx<{ id: string; slug: string; title: string; status: "draft" | "review" }[]>`select id, slug, title, status from hq_items where organization_id = ${ctx.organization.id} and kind = 'course' and status in ('draft', 'review') order by title` : [],
  }));
  const mine = all.filter((c) => c.required), rest = all.filter((c) => !c.required);
  return (
    <div className="mx-auto max-w-3xl space-y-8">
      <PageHeader title="Academy" actions={<div className="flex gap-2">{manage && all.length > 0 && <AssignForm items={all.map((c) => ({ id: c.id, title: c.title }))} people={team.map((p) => ({ id: p.id, name: p.name }))} roles={Object.entries(ROLE_LABELS).map(([id, name]) => ({ id, name }))} wide={ctx.permissions.has("hq.standards")} />}{edit && <Button asChild variant="secondary"><Link href="/library/new?kind=lesson">New lesson</Link></Button>}</div>} />
      {all.length === 0 && <EmptyState title="No courses are ready yet" body={drafts.length ? "Approve the ones below and people can start." : "They show up here once a manager approves them."} />}
      {mine.length > 0 && <Block title="Your training"><ul className="divide-y border-y">{mine.map((c) => <CourseRow key={c.id} c={c} />)}</ul></Block>}
      {rest.length > 0 && <Block title={mine.length ? "More courses" : "Courses"}><ul className="divide-y border-y">{rest.map((c) => <CourseRow key={c.id} c={c} />)}</ul></Block>}
      {drafts.length > 0 && <Block title="Not approved yet"><Rows>{drafts.map((c) => <Row key={c.id} href={`/learn/${c.slug}`} icon="GraduationCap" title={c.title} right={<StatusBadge status={c.status} />} />)}</Rows></Block>}
    </div>
  );
}
