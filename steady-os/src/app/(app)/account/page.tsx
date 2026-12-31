import { requirePage } from "@/lib/auth/context";
import { withUser } from "@/lib/db";
import { courses, myTasks, people, roleName, work } from "@/lib/hq/data";
import { Block, day, None, Row, Rows } from "@/components/hq/parts";
import { PageHeader } from "@/components/ui/basic";
import { AccountForms } from "./form";

export const metadata = { title: "My account" };
export default async function Account() {
  const ctx = await requirePage();
  const d = ctx.permissions.has("hq.view") ? await withUser(ctx.userId, async (tx) => {
    const me = (await people(tx, ctx)).find((p) => p.id === ctx.userId);
    const [m] = me?.manager ? await tx<{ n: string }[]>`select hq_name(${me.manager}) as n` : [];
    return { me, boss: m?.n, tasks: (await myTasks(tx, ctx)).length, training: (await courses(tx, ctx, { id: ctx.userId, roles: ctx.roles })).filter((c) => c.required || c.done > 0),
      asked: await work(tx, ctx, tx`w.created_by = ${ctx.userId} and w.kind = 'question' and w.level = 'managers' and w.created_at > now() - interval '90 days'`, 10) };
  }) : null;
  return (
    <div className="mx-auto max-w-3xl space-y-9">
      <PageHeader title="My account" description={[ctx.email, d?.me && roleName(d.me), d?.me?.locations.join(", "), d?.boss && `Manager: ${d.boss}`, d?.me?.access_until && `Access until ${day(d.me.access_until)}`].filter(Boolean).join(" · ")} />
      <AccountForms name={ctx.fullName ?? ""} />
      {d && <Block title="My training" href="/learn" link="Academy">{d.training.length === 0 ? <None>No training is assigned to you.</None> : <Rows>{d.training.map((c) => <Row key={c.id} href={`/learn/${c.slug}`} icon="GraduationCap" title={c.title} detail={c.done === c.lessons.length ? "Finished" : `${c.done} of ${c.lessons.length} done${c.lessons.some((l) => l.waiting) ? ", waiting for sign-off" : ""}${c.due ? `, due ${day(c.due)}` : ""}`} />)}</Rows>}</Block>}
      {!!d?.asked.length && <Block title="Questions I asked"><ul className="divide-y border-y">{d.asked.map((q) => <li key={q.id} className="py-3 text-[14.5px]"><p className="font-medium">{q.title}</p>{q.answer ? <p className="mt-0.5">{q.answer}</p> : <p className="text-[13px] text-muted">Waiting for an answer</p>}</li>)}</ul></Block>}
      {!!d?.tasks && <Block title="Internal tasks"><Rows><Row href="/work" icon="ListChecks" title={`${d.tasks} open ${d.tasks === 1 ? "task" : "tasks"}`} /></Rows></Block>}
    </div>
  );
}
