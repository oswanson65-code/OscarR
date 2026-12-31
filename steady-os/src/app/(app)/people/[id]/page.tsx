import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { requirePage } from "@/lib/auth/context";
import { ROLE_LABELS } from "@/lib/auth/permissions";
import { withUser } from "@/lib/db";
import { courses, people } from "@/lib/hq/data";
import { AssignForm, RedoButton, SignoffButtons, Unassign } from "@/components/hq/actions";
import { Block, day, None } from "@/components/hq/parts";
import { Badge, PageHeader } from "@/components/ui/basic";

export const metadata = { title: "Team member" };

export default async function Member({ params }: { params: Promise<{ id: string }> }) {
  const ctx = await requirePage("hq.manage"), { id } = await params;
  const d = await withUser(ctx.userId, async (tx) => {
    const p = (await people(tx, ctx)).find((x) => x.id === id);
    if (!p) return null;
    return { p, courses: await courses(tx, ctx, p), given: await tx<{ id: string; title: string; due_on: string | null }[]>`select a.id, i.title, a.due_on::text from hq_assignments a join hq_items i on i.id = a.item_id where a.profile_id = ${p.id} order by a.created_at`,
      reads: await tx<{ title: string; at: Date | null; late: boolean }[]>`select i.title, g.ack_at as at, coalesce(g.ack_version, 0) < i.ack_version as late from hq_items i left join hq_progress g on g.item_id = i.id and g.profile_id = ${p.id} where i.organization_id = ${ctx.organization.id} and i.status = 'approved' and i.level = 'team' and i.requires_ack and (i.location_id is null or i.location_id = any(${p.location_ids ?? []}::uuid[]))
        and case when cardinality(i.audience) = 0 then ${p.roles.some((r) => r !== "subcontractor")} else i.audience::text[] && ${p.roles}::text[] end order by i.title` };
  });
  if (!d) notFound();
  const mine = d.courses.filter((c) => c.required || c.lessons.some((l) => l.passed)), self = d.p.id === ctx.userId;
  return (
    <div className="mx-auto max-w-3xl space-y-8">
      <div><Link href="/people" className="mb-3 inline-flex min-h-8 items-center gap-1.5 text-[13px] text-muted hover:text-foreground"><ArrowLeft className="size-3.5" /> Team</Link>
        <PageHeader title={d.p.name} description={`${d.p.roles.map((r) => ROLE_LABELS[r]).join(", ")} · ${d.p.locations.join(", ")}`} actions={d.courses.length > 0 && <AssignForm person={d.p.id} items={d.courses.map((c) => ({ id: c.id, title: c.title }))} people={[]} roles={[]} wide={false} />} /></div>
      {mine.length === 0 && <None>No training yet.</None>}
      {mine.map((c) => <Block key={c.id} title={`${c.title}: ${c.done} of ${c.lessons.length}`}><ul className="divide-y border-y">{c.lessons.map((l) => (
        <li key={l.id} className="flex min-h-11 flex-wrap items-center justify-between gap-2 py-1.5 text-[14px]"><span>{l.title}</span><span className="flex items-center gap-2">{l.done ? <Badge tone="success">Done{l.expires_on ? `, until ${day(l.expires_on)}` : ""}</Badge> : l.waiting ? <Badge tone="warning">Needs sign-off</Badge> : l.passed ? <Badge tone="danger">Expired</Badge> : <Badge>Not done</Badge>}{!self && l.waiting && <SignoffButtons item={l.id} person={d.p.id} title={l.title} />}{!self && l.done && <RedoButton item={l.id} person={d.p.id} />}</span></li>))}</ul></Block>)}
      {d.given.length > 0 && <Block title="Assigned to them"><ul className="divide-y border-y">{d.given.map((g) => <li key={g.id} className="flex items-center justify-between py-1.5 text-[14px]"><span>{g.title}{g.due_on && <span className="text-muted">, due {day(g.due_on)}</span>}</span><Unassign id={g.id} label={g.title} /></li>)}</ul></Block>}
      {d.reads.length > 0 && <Block title="Policies to confirm"><ul className="divide-y border-y">{d.reads.map((r) => <li key={r.title} className="flex justify-between gap-3 py-2.5 text-[14px]"><span>{r.title}</span><Badge tone={r.late ? "warning" : "success"}>{r.late ? (r.at ? "Needs to read the change" : "Not read") : "Confirmed"}</Badge></li>)}</ul></Block>}
    </div>
  );
}
