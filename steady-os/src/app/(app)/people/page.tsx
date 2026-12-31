import Link from "next/link";
import { requirePage } from "@/lib/auth/context";
import { giveable, ROLE_LABELS } from "@/lib/auth/permissions";
import { requestNow } from "@/lib/server/format";
import { withUser } from "@/lib/db";
import { courses, here, invites, people, progress, roleName } from "@/lib/hq/data";
import type { Data } from "@/lib/hq/types";
import { AssignForm, SignoffButtons } from "@/components/hq/actions";
import { Block, day, None } from "@/components/hq/parts";
import { AddPerson, CancelInvite, LinkButton, TeamTable, type TeamRow } from "@/components/hq/people";
import { Badge, PageHeader } from "@/components/ui/basic";

export const metadata = { title: "People" };
type RoleDoc = { slug: string; title: string; data: Data };

export default async function Team({ searchParams }: { searchParams: Promise<{ new?: string }> }) {
  const ctx = await requirePage("hq.manage"), add = ctx.permissions.has("hq.people");
  const d = await withUser(ctx.userId, async (tx) => {
    const team = await people(tx, ctx, true), rows: TeamRow[] = [];
    const scores = new Map((await tx<{ id: string; score: number }[]>`select profile_id as id, round(avg(score))::int as score from hq_progress where score is not null group by 1`).map((x) => [x.id, x.score]));
    const prog = await progress(tx, ctx, team);
    for (const p of team) {
      const x = prog.get(p.id) ?? { all: 0, done: 0, waiting: 0, late: false };
      rows.push({ id: p.id, name: p.name, role: roleName(p), roles: p.roles, places: p.locations, all: x.all, done: x.done, waiting: x.waiting, late: x.late, score: scores.get(p.id) ?? null, seen: p.last_seen ? `Active ${day(p.last_seen)}` : "Not started", active: p.active });
    }
    return {
      rows, team, all: await courses(tx, ctx, { id: ctx.userId, roles: ctx.roles }), open: add ? await invites(tx, ctx) : [],
      sign: await tx<{ item: string; title: string; person: string; name: string; practice: string | null }[]>`select i.id as item, i.title, g.profile_id as person, hq_name(g.profile_id) as name, i.data->>'practice' as practice from hq_progress g join hq_items i on i.id = g.item_id
        where ${here(tx, ctx)} and (i.data->>'practical')::boolean and g.passed_at is not null and g.signoff_at is null and g.profile_id <> ${ctx.userId} order by g.passed_at`,
      roles: await tx<RoleDoc[]>`select i.slug, i.title, i.data from hq_items i where ${here(tx, ctx)} and i.kind = 'role' and i.status <> 'archived' order by (i.data->>'order')::int`,
    };
  });
  const who = (r?: string) => d.rows.filter((x) => x.active && x.roles.includes(r as never)).map((x) => x.name);
  const team = d.team.filter((p) => p.active).map((p) => ({ id: p.id, name: p.name })), mine = ctx.locations.filter((l) => l.organizationId === ctx.organization.id).map((l) => ({ id: l.id, name: l.name }));
  const Branch = ({ boss }: { boss: string | null }) => { const kids = d.roles.filter((r) => (boss ? r.data.reports_to === boss : !d.roles.some((x) => x.title === r.data.reports_to))); return kids.length ? <ul className={boss ? "ml-3 border-l pl-4" : ""}>{kids.map((r) => <li key={r.slug} className="py-1.5"><Link href={`/item/${r.slug}`} className="text-[14.5px] font-medium hover:text-primary">{r.title}</Link><span className="ml-2 text-[13px] text-muted">{who(r.data.for).join(", ") || "Open"}</span><Branch boss={r.title} /></li>)}</ul> : null; };
  return (
    <div className="mx-auto max-w-3xl space-y-9">
      <PageHeader title="People" actions={<div className="flex gap-2">{d.all.length > 0 && <AssignForm items={d.all.map((c) => ({ id: c.id, title: c.title }))} people={team} roles={Object.entries(ROLE_LABELS).map(([id, name]) => ({ id, name }))} wide={ctx.permissions.has("hq.standards")} />}{add && <AddPerson places={mine} here={ctx.location.id} people={team} courses={d.all.map((c) => ({ id: c.id, title: c.title }))} give={giveable(ctx.roles)} start={(await searchParams).new === "1"} />}</div>} />
      {d.sign.length > 0 && <Block title="Waiting for your sign-off"><ul className="divide-y border-y">{d.sign.map((s) => <li key={s.item + s.person} className="flex items-center justify-between gap-3 py-2.5"><span className="min-w-0"><span className="block text-[14.5px] font-medium">{s.name}</span><span className="block text-[13px] text-muted">{s.title}</span></span><SignoffButtons item={s.item} person={s.person} title={s.title} expects={s.practice ?? undefined} /></li>)}</ul></Block>}
      {d.open.length > 0 && <Block title="Invited, not started"><ul className="divide-y border-y">{d.open.map((i) => { const old = !!i.expires_at && i.expires_at.getTime() < requestNow(); return (
        <li key={i.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5"><span className="min-w-0"><span className="flex items-center gap-2 text-[14.5px] font-medium">{i.full_name || i.email}{old && <Badge tone="warning">Link expired</Badge>}</span><span className="block text-[13px] text-muted">{[ROLE_LABELS[i.role], i.location, i.full_name && i.email].filter(Boolean).join(" · ")}</span></span><span className="flex gap-1"><LinkButton id={i.id} kind="invite" label="New link" email={i.email} name={i.full_name.split(" ")[0]} /><CancelInvite id={i.id} /></span></li>); })}</ul></Block>}
      <Block title="Team and training"><TeamTable rows={d.rows} places={[...new Set(d.rows.flatMap((r) => r.places))].filter((p) => p !== "All locations")} /></Block>
      <Block title="Who reports to whom">{d.roles.length === 0 ? <None>Add role guides to the library and the chart draws itself.</None> : <Branch boss={null} />}</Block>
    </div>
  );
}
