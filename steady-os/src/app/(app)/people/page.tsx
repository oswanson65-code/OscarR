import Link from "next/link";
import { requirePage } from "@/lib/auth/context";
import { ROLE_LABELS } from "@/lib/auth/permissions";
import { withUser } from "@/lib/db";
import { courses, here, people } from "@/lib/hq/data";
import type { Data } from "@/lib/hq/types";
import { AssignForm, SignoffButtons } from "@/components/hq/actions";
import { Bar, Block, None } from "@/components/hq/parts";
import { PageHeader } from "@/components/ui/basic";
import { Button } from "@/components/ui/button";

export const metadata = { title: "Team" };
type RoleDoc = { slug: string; title: string; data: Data };

export default async function Team() {
  const ctx = await requirePage("hq.manage");
  const d = await withUser(ctx.userId, async (tx) => {
    const team = await people(tx, ctx), rows = [];
    for (const p of team) { const c = (await courses(tx, ctx, p)).filter((x) => x.required); rows.push({ p, all: c.reduce((s, x) => s + x.lessons.length, 0), done: c.reduce((s, x) => s + x.done, 0) }); }
    return {
      rows, all: await courses(tx, ctx, { id: ctx.userId, roles: ctx.roles }),
      sign: await tx<{ item: string; title: string; person: string; name: string; practice: string | null }[]>`select i.id as item, i.title, p.id as person, coalesce(p.full_name, p.email::text) as name, i.data->>'practice' as practice from hq_progress g join hq_items i on i.id = g.item_id join profiles p on p.id = g.profile_id
        where ${here(tx, ctx)} and (i.data->>'practical')::boolean and g.passed_at is not null and g.signoff_at is null and g.profile_id <> ${ctx.userId} order by g.passed_at`,
      roles: await tx<RoleDoc[]>`select i.slug, i.title, i.data from hq_items i where ${here(tx, ctx)} and i.kind = 'role' and i.status <> 'archived' order by (i.data->>'order')::int`,
    };
  });
  const who = (r?: string) => d.rows.filter((x) => x.p.roles.includes(r as never)).map((x) => x.p.name);
  const Branch = ({ boss }: { boss: string | null }) => { const kids = d.roles.filter((r) => (boss ? r.data.reports_to === boss : !d.roles.some((x) => x.title === r.data.reports_to))); return kids.length ? <ul className={boss ? "ml-3 border-l pl-4" : ""}>{kids.map((r) => <li key={r.slug} className="py-1.5"><Link href={`/item/${r.slug}`} className="text-[14.5px] font-medium hover:text-primary">{r.title}</Link><span className="ml-2 text-[13px] text-muted">{who(r.data.for).join(", ") || "Open"}</span><Branch boss={r.title} /></li>)}</ul> : null; };
  return (
    <div className="mx-auto max-w-3xl space-y-9">
      <PageHeader title="Team" actions={<div className="flex gap-2">{ctx.permissions.has("users.manage") && <Button asChild variant="secondary"><Link href="/settings?tab=users">Invite someone</Link></Button>}{d.all.length > 0 && <AssignForm items={d.all.map((c) => ({ id: c.id, title: c.title }))} people={d.rows.map(({ p }) => ({ id: p.id, name: p.name }))} roles={Object.entries(ROLE_LABELS).map(([id, name]) => ({ id, name }))} wide={ctx.permissions.has("hq.standards")} />}</div>} />
      {d.sign.length > 0 && <Block title="Waiting for your sign-off"><ul className="divide-y border-y">{d.sign.map((s) => <li key={s.item + s.person} className="flex items-center justify-between gap-3 py-2.5"><span className="min-w-0"><span className="block text-[14.5px] font-medium">{s.name}</span><span className="block text-[13px] text-muted">{s.title}</span></span><SignoffButtons item={s.item} person={s.person} title={s.title} expects={s.practice ?? undefined} /></li>)}</ul></Block>}
      <Block title="People"><ul className="divide-y border-y">{d.rows.map(({ p, all, done }) => <li key={p.id}><Link href={`/people/${p.id}`} className="block py-3 hover:text-primary"><span className="flex justify-between gap-3"><span className="text-[14.5px] font-medium">{p.name}</span><span className="text-[13px] text-muted">{all ? `${done} of ${all} lessons` : "No required training"}</span></span><span className="mb-1.5 block text-[13px] text-muted">{p.roles.map((r) => ROLE_LABELS[r]).join(", ")} · {p.locations.join(", ")}</span>{all > 0 && <Bar value={done} of={all} label={`${p.name}’s training`} />}</Link></li>)}</ul></Block>
      <Block title="Who reports to whom">{d.roles.length === 0 ? <None>Add role guides to the library and the chart draws itself.</None> : <Branch boss={null} />}</Block>
    </div>
  );
}
