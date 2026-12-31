import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { requirePage } from "@/lib/auth/context";
import { EXTRAS, giveable } from "@/lib/auth/permissions";
import { withUser } from "@/lib/db";
import { courses, people, roleName } from "@/lib/hq/data";
import { AssignForm, RedoButton, SignoffButtons, Unassign } from "@/components/hq/actions";
import { Block, day, None } from "@/components/hq/parts";
import { ActiveButton, EditPerson, LinkButton, RestartButton } from "@/components/hq/people";
import { Badge, PageHeader } from "@/components/ui/basic";

export const metadata = { title: "Team member" };

export default async function Member({ params }: { params: Promise<{ id: string }> }) {
  const ctx = await requirePage("hq.manage"), { id } = await params;
  const d = await withUser(ctx.userId, async (tx) => {
    const all = await people(tx, ctx, true), p = all.find((x) => x.id === id);
    if (!p) return null;
    return { p, team: all.filter((x) => x.active && x.id !== id).map((x) => ({ id: x.id, name: x.name })), courses: await courses(tx, ctx, p), given: await tx<{ id: string; title: string; due_on: string | null; kind: string; done: boolean }[]>`select a.id, i.title, i.kind, a.due_on::text, exists (select 1 from hq_progress g where g.item_id = i.id and g.profile_id = a.profile_id and g.passed_at is not null) as done from hq_assignments a join hq_items i on i.id = a.item_id where a.profile_id = ${p.id} order by a.created_at`,
      reads: await tx<{ title: string; at: Date | null; late: boolean }[]>`select i.title, g.ack_at as at, coalesce(g.ack_version, 0) < i.ack_version as late from hq_items i left join hq_progress g on g.item_id = i.id and g.profile_id = ${p.id} where i.organization_id = ${ctx.organization.id} and i.status = 'approved' and i.level = 'team' and i.requires_ack and (i.location_id is null or i.location_id = any(${p.location_ids ?? []}::uuid[]))
        and case when cardinality(i.audience) = 0 then ${p.roles.some((r) => r !== "subcontractor")} else i.audience::text[] && ${p.roles}::text[] end order by i.title` };
  });
  if (!d) notFound();
  const mine = d.courses.filter((c) => c.required || c.lessons.some((l) => l.passed)), self = d.p.id === ctx.userId, p = d.p;
  const give = giveable(ctx.roles), change = !self && ctx.permissions.has("hq.people") && p.roles.every((r) => ctx.roles.includes("owner") || !(["owner", "executive_admin"].includes(r) || (r === "general_manager" && !ctx.roles.includes("executive_admin"))));
  const places = ctx.locations.filter((l) => l.organizationId === ctx.organization.id).map((l) => ({ id: l.id, name: l.name }));
  const facts = [p.phone && ["Phone", p.phone], ["Email", p.email], p.manager && ["Manager", d.team.find((t) => t.id === p.manager)?.name], p.started_on && ["Started", day(p.started_on)], p.access_until && ["Access ends after", day(p.access_until)], ["Last active", p.last_seen ? day(p.last_seen) : "Not yet"], p.extra.length > 0 && ["Extra permissions", p.extra.map((x) => EXTRAS[x]).join(", ")]].filter((x): x is string[] => !!x && !!x[1]);
  return (
    <div className="mx-auto max-w-3xl space-y-8">
      <div><Link href="/people" className="mb-3 inline-flex min-h-8 items-center gap-1.5 text-[13px] text-muted hover:text-foreground"><ArrowLeft className="size-3.5" /> People</Link>
        <PageHeader title={d.p.name} description={`${roleName(p)} · ${p.locations.join(", ")}${p.active ? "" : " · Access ended"}`} actions={d.courses.length > 0 && <AssignForm person={d.p.id} items={d.courses.map((c) => ({ id: c.id, title: c.title }))} people={[]} roles={[]} wide={false} />} />
        <dl className="grid gap-x-6 gap-y-1 border-y py-3 text-[14px] sm:grid-cols-2">{facts.map(([l, v]) => <div key={l} className="flex justify-between gap-3"><dt className="text-muted">{l}</dt><dd className="min-w-0 truncate">{v}</dd></div>)}</dl>
        {change && <div className="mt-3 flex flex-wrap gap-2"><EditPerson id={p.id} name={p.name} places={places} people={d.team} give={give} initial={{ role: p.roles[0], location_id: p.locations.includes("All locations") ? "" : p.location_ids?.[0] ?? "", extra: p.extra, title: p.title, phone: p.phone, manager_id: p.manager ?? "", started_on: p.started_on ?? "", access_until: p.access_until ?? "" }} />{ctx.roles.includes("owner") && !p.roles.includes("owner") && p.active && <LinkButton id={p.id} kind="reset" label="Can’t sign in?" email={p.email} name={p.name.split(" ")[0]} />}<ActiveButton id={p.id} name={p.name} active={p.active} /></div>}</div>
      {mine.length === 0 && <None>No training yet.</None>}
      {mine.map((c) => <Block key={c.id} title={`${c.title}: ${c.done} of ${c.lessons.length}`}>{!self && c.lessons.some((l) => l.passed) && <div className="-mt-9 mb-1 flex justify-end"><RestartButton course={c.id} person={p.id} /></div>}<ul className="divide-y border-y">{c.lessons.map((l) => (
        <li key={l.id} className="flex min-h-11 flex-wrap items-center justify-between gap-2 py-1.5 text-[14px]"><span>{l.title}</span><span className="flex items-center gap-2">{l.done ? <Badge tone="success">Done{l.expires_on ? `, until ${day(l.expires_on)}` : ""}</Badge> : l.waiting ? <Badge tone="warning">Needs sign-off</Badge> : l.passed ? <Badge tone="danger">Expired</Badge> : <Badge>Not done</Badge>}{!self && l.waiting && <SignoffButtons item={l.id} person={d.p.id} title={l.title} />}{!self && l.done && <RedoButton item={l.id} person={d.p.id} />}</span></li>))}</ul></Block>)}
      {d.given.length > 0 && <Block title="Assigned to them"><ul className="divide-y border-y">{d.given.map((g) => <li key={g.id} className="flex items-center justify-between py-1.5 text-[14px]"><span>{g.title}{g.due_on && <span className="text-muted">, due {day(g.due_on)}</span>}{g.kind !== "course" && g.done && <Badge tone="success" className="ml-2">Done</Badge>}</span><Unassign id={g.id} label={g.title} /></li>)}</ul></Block>}
      {d.reads.length > 0 && <Block title="Policies to confirm"><ul className="divide-y border-y">{d.reads.map((r) => <li key={r.title} className="flex justify-between gap-3 py-2.5 text-[14px]"><span>{r.title}</span><Badge tone={r.late ? "warning" : "success"}>{r.late ? (r.at ? "Needs to read the change" : "Not read") : "Confirmed"}</Badge></li>)}</ul></Block>}
    </div>
  );
}
