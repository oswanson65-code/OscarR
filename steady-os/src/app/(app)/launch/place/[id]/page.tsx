import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { requirePage } from "@/lib/auth/context";
import { ROLE_LABELS } from "@/lib/auth/permissions";
import { withUser } from "@/lib/db";
import { people, roleName } from "@/lib/hq/data";
import type { ItemRow } from "@/lib/hq/types";
import type { PlaceInput } from "@/app/(app)/people/actions";
import { EditLocation } from "@/components/hq/people";
import { Unassign } from "@/components/hq/actions";
import { Block, day, ItemRows, None, Row, Rows } from "@/components/hq/parts";
import { PageHeader } from "@/components/ui/basic";

export const metadata = { title: "Location" };

export default async function Place({ params }: { params: Promise<{ id: string }> }) {
  const ctx = await requirePage("hq.manage"), { id } = await params;
  const at = ctx.locations.find((l) => l.id === id && l.organizationId === ctx.organization.id);
  if (!at) notFound();
  const d = await withUser(ctx.userId, async (tx) => ({
    l: (await tx<{ hq: Partial<PlaceInput>; manager: string | null; manage: boolean }[]>`select hq, hq_name(nullif(hq->>'manager_id', '')::uuid) as manager, ${id}::uuid = any(hq_where('hq.manage')) as manage from locations where id = ${id}`)[0], team: await people(tx, ctx),
    docs: await tx<ItemRow[]>`select id, slug, kind, title, summary, department, status, level, updated_at, reviewed_at, review_days, location_id, false as saved from hq_items where location_id = ${id} and status <> 'archived' order by status, title`,
    given: await tx<{ id: string; title: string; role: keyof typeof ROLE_LABELS; due_on: string | null }[]>`select a.id, i.title, a.role, a.due_on::text from hq_assignments a join hq_items i on i.id = a.item_id where a.location_id = ${id} and a.role is not null order by i.title`,
    company: (await tx<{ n: number }[]>`select count(*)::int as n from hq_items where organization_id = ${ctx.organization.id} and location_id is null and status = 'approved' and level = 'team'`)[0].n,
  }));
  const h = d.l.hq, team = d.team.map((p) => ({ id: p.id, name: p.name })), mine = d.team.filter((p) => p.location_ids?.includes(id));
  const facts: [string, string | null | undefined][] = [["City", [h.city, h.state].filter(Boolean).join(", ")], ["Manager", d.l.manager], ["Time zone", at.timezone.replace(/^.*\//, "").replace(/_/g, " ")], ["Territory", h.territory], ["Local water suppliers", h.water], ["Prices", h.pricing], ["Who to call for help", h.contacts]];
  return (
    <div className="mx-auto max-w-3xl space-y-9">
      <div><Link href="/launch" className="mb-3 inline-flex min-h-8 items-center gap-1.5 text-[13px] text-muted hover:text-foreground"><ArrowLeft className="size-3.5" /> Locations</Link>
        <PageHeader title={at.name} actions={d.l.manage && <EditLocation id={id} initial={h as PlaceInput} people={team} places={ctx.locations.filter((l) => l.id !== id && l.organizationId === ctx.organization.id).map((l) => ({ id: l.id, name: l.name }))} />} />
        <dl className="divide-y border-y text-[14px]">{facts.map(([l, v]) => <div key={l} className="grid gap-1 py-2.5 sm:grid-cols-[180px_1fr]"><dt className="text-muted">{l}</dt><dd className="whitespace-pre-wrap">{v || <span className="text-muted">Not set</span>}</dd></div>)}</dl></div>
      <Block title="People" href="/people" link="All people">{mine.length === 0 ? <None>Nobody is assigned here yet.</None> : <Rows>{mine.map((p) => <Row key={p.id} href={`/people/${p.id}`} title={p.name} detail={roleName(p)} />)}</Rows>}</Block>
      <Block title="Training and resources"><p className="mb-3 text-[14px] text-muted">{d.company} company resources apply here automatically. A change to one of them shows up here the same day.</p>
        {d.given.length > 0 && <ul className="mb-3 divide-y border-y">{d.given.map((g) => <li key={g.id} className="flex items-center justify-between py-1.5 text-[14px]"><span>{g.title} <span className="text-muted">for every {ROLE_LABELS[g.role].toLowerCase()}{g.due_on && `, due ${day(g.due_on)}`}</span></span>{d.l.manage && <Unassign id={g.id} label={g.title} />}</li>)}</ul>}</Block>
      <Block title="Only for this location" href="/library/new" link="Add resource">{d.docs.length === 0 ? <None>Nothing local yet. Open a company procedure and choose “Make a local version” when something works differently here.</None> : <ItemRows items={d.docs} />}</Block>
    </div>
  );
}
