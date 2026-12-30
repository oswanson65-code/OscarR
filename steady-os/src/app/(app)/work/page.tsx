import Link from "next/link";
import { requirePage } from "@/lib/auth/context";
import { withUser } from "@/lib/db";
import { localToday } from "@/lib/backoffice/flow";
import { courses, library, myTasks, named, people, toRead, work } from "@/lib/hq/data";
import { hrefFor, type Data } from "@/lib/hq/types";
import { WorkForm, WorkRow } from "@/components/hq/work";
import { Block, day, ItemRows, None, Row, Rows } from "@/components/hq/parts";
import { PageHeader } from "@/components/ui/basic";

export const metadata = { title: "My work" };

export default async function MyWork({ searchParams }: { searchParams: Promise<{ new?: string }> }) {
  const ctx = await requirePage("hq.view"), manage = ctx.permissions.has("hq.manage");
  const d = await withUser(ctx.userId, async (tx) => {
    const tasks = await myTasks(tx, ctx);
    return {
      tasks, docs: await named(tx, tasks.flatMap((t) => t.item_ids)), read: await toRead(tx, ctx), today: await localToday(tx, ctx.location.id), team: manage ? await people(tx, ctx) : [],
      courses: (await courses(tx, ctx, { id: ctx.userId, roles: ctx.roles })).filter((c) => (c.required || c.done > 0) && c.lessons.length), saved: await library(tx, ctx, { show: "saved" }), recent: (await library(tx, ctx, { show: "recent" })).slice(0, 8),
      asked: await work(tx, ctx, tx`w.created_by = ${ctx.userId} and w.kind = 'question' and w.level = 'managers' and w.created_at > now() - interval '60 days'`, 10),
      given: manage ? (await work(tx, ctx, tx`w.created_by = ${ctx.userId} and w.owner_id is not null and w.owner_id <> ${ctx.userId} and w.kind in ('task', 'project') and w.status in ('open', 'doing', 'blocked')`)) : [],
      role: await tx<{ slug: string; title: string; data: Data }[]>`select slug, title, data from hq_items where organization_id = ${ctx.organization.id} and kind = 'role' and status = 'approved' and data->>'for' = any(${ctx.roles})`,
    };
  });
  const team = d.team.map((p) => ({ id: p.id, name: p.name }));
  const row = (t: (typeof d.tasks)[number]) => <WorkRow key={t.id} w={t} me={ctx.userId} people={team} today={d.today} manage={manage} approve={ctx.permissions.has("hq.approve")} docs={d.docs.filter((x) => t.item_ids.includes(x.id))} />;
  return (
    <div className="mx-auto max-w-3xl space-y-9">
      <PageHeader title="My work" actions={manage && <WorkForm people={team} start={(await searchParams).new === "1"} wide={ctx.permissions.has("hq.standards")} />} />
      {d.read.length > 0 && <Block title="Read and confirm"><Rows>{d.read.map((i) => <Row key={i.id} href={hrefFor(i)} icon="ShieldCheck" title={i.title} detail={i.again ? "This changed since you confirmed it" : undefined} />)}</Rows></Block>}
      <Block title="Tasks">{d.tasks.length === 0 ? <None>No internal tasks. Customer jobs and follow-ups are in Flyra.</None> : <ul className="divide-y border-y">{d.tasks.map(row)}</ul>}</Block>
      {d.given.length > 0 && <Block title="Handed to others"><ul className="divide-y border-y">{d.given.map(row)}</ul></Block>}
      <Block title="Training" href="/learn" link="Academy">{d.courses.length === 0 ? <None>No training is assigned to you.</None> : <Rows>{d.courses.map((c) => <Row key={c.id} href={`/learn/${c.slug}`} icon="GraduationCap" title={c.title} detail={c.done === c.lessons.length ? "Finished" : `${c.done} of ${c.lessons.length} done${c.lessons.some((l) => l.waiting) ? ", waiting for sign-off" : ""}${c.due ? `, due ${day(c.due)}` : ""}`} alert={!!c.due && c.due < d.today && c.done < c.lessons.length} />)}</Rows>}</Block>
      {d.role.length > 0 && <Block title="My role">{d.role.map((r) => <div key={r.slug} className="border-y py-3 text-[14.5px]"><Link href={`/item/${r.slug}`} className="font-medium text-primary hover:underline">{r.title}</Link>{r.data.reports_to && <p className="text-muted">Reports to {r.data.reports_to}</p>}{r.data.measures?.length && <p className="mt-1">Measured by: {r.data.measures.join(", ").toLowerCase()}</p>}</div>)}</Block>}
      {d.asked.length > 0 && <Block title="Questions I asked"><ul className="divide-y border-y">{d.asked.map((q) => <li key={q.id} className="py-3 text-[14.5px]"><p className="font-medium">{q.title}</p>{q.answer ? <p className="mt-0.5">{q.answer}</p> : <p className="text-[13px] text-muted">Waiting for an answer</p>}</li>)}</ul></Block>}
      {d.saved.length > 0 && <Block title="Saved"><ItemRows items={d.saved} /></Block>}
      {d.recent.length > 0 && <Block title="Recently viewed" href="/library?show=recent"><ItemRows items={d.recent} /></Block>}
    </div>
  );
}
