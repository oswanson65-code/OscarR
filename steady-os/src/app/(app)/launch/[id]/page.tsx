import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, Plus } from "lucide-react";
import { requirePage } from "@/lib/auth/context";
import { withUser } from "@/lib/db";
import { localToday } from "@/lib/backoffice/flow";
import { named, people, work, type Work } from "@/lib/hq/data";
import { WorkForm, WorkRow } from "@/components/hq/work";
import { Block } from "@/components/hq/parts";
import { Button } from "@/components/ui/button";

export const metadata = { title: "Launch" };

export default async function Launch({ params }: { params: Promise<{ id: string }> }) {
  // Open to anyone with a step in it: the database shows each person only the steps that are theirs unless they manage it.
  const ctx = await requirePage("hq.view"), { id } = await params;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const d = await withUser(ctx.userId, async (tx) => {
    const [launch] = await work(tx, ctx, tx`w.id = ${id} and w.kind = 'launch'`), steps = await work(tx, ctx, tx`w.parent_id = ${id}`, 1000);
    if (!launch && !steps.length) return null;
    const place = (launch ?? steps[0]).location_id;
    const [m] = await tx<{ manage: boolean; approve: boolean }[]>`select hq_runs(${ctx.organization.id}, ${place}, 'managers') as manage, coalesce(${place}::uuid, ${ctx.organization.id}) = any(hq_where('hq.approve')) as approve`;
    return { launch, steps, docs: await named(tx, [...new Set(steps.flatMap((s) => s.item_ids))]), team: await people(tx, ctx), today: await localToday(tx, ctx.location.id), ...m };
  });
  if (!d) notFound();
  const ok = (s: Work) => s.status === "dropped" || (s.status === "done" && (!s.needs_approval || !!s.approved_at)), by = new Map(d.steps.map((s) => [s.id, s]));
  const team = d.team.map((p) => ({ id: p.id, name: p.name })), phases = [...new Set(d.steps.map((s) => s.section))];
  const must = d.steps.filter((s) => s.critical && !ok(s)), blocked = d.steps.filter((s) => s.status === "blocked"), late = d.steps.filter((s) => !ok(s) && s.due_on && s.due_on < d.today && s.status !== "blocked"), nobody = d.steps.filter((s) => !ok(s) && !s.owner_id);
  const current = phases.find((p) => d.steps.some((s) => s.section === p && !ok(s)));
  const row = (s: Work) => <WorkRow key={s.id} w={s} me={ctx.userId} people={team} today={d.today} manage={d.manage} approve={d.approve} docs={d.docs.filter((x) => s.item_ids.includes(x.id))} waitingOn={s.depends_on.flatMap((x) => { const w = by.get(x); return w && !ok(w) ? [w.title] : []; })} />;
  return (
    <div className="mx-auto max-w-3xl space-y-8">
      <header><Link href={d.manage ? "/launch" : "/work"} className="mb-3 inline-flex min-h-8 items-center gap-1.5 text-[13px] text-muted hover:text-foreground"><ArrowLeft className="size-3.5" /> {d.manage ? "Locations" : "My work"}</Link>
        <h1 className="text-[26px] font-semibold leading-tight tracking-[-0.03em] md:text-[30px]">{d.launch?.title ?? "Your launch steps"}</h1>
        {d.manage && <p className={`mt-1.5 text-[15px] font-medium ${must.length ? "text-danger" : "text-success"}`}>{must.length ? `Not ready to open. ${must.length} must-do ${must.length === 1 ? "step is" : "steps are"} unfinished.` : "Every must-do step is finished."}</p>}
        <p className="mt-0.5 text-[14px] text-muted">{d.steps.filter(ok).length} of {d.steps.length} steps done{d.manage && nobody.length > 0 && `, ${nobody.length} without an owner`}</p></header>
      {blocked.length > 0 && <Block title="Blocked"><ul className="divide-y border-y">{blocked.map(row)}</ul></Block>}
      {late.length > 0 && <Block title="Late"><ul className="divide-y border-y">{late.map(row)}</ul></Block>}
      <div className="space-y-2">{phases.map((p, i) => { const s = d.steps.filter((x) => x.section === p), left = s.filter((x) => x.critical && !ok(x)).length; return (
        <details key={p} open={p === current || !d.manage} className="rounded-xl border"><summary className="flex min-h-13 cursor-pointer items-center justify-between gap-3 px-4 py-2 text-[15px] font-semibold"><span>{d.manage && `${i + 1}. `}{p}</span><span className="text-right text-[13px] font-normal text-muted">{s.filter(ok).length} of {s.length}{left > 0 && <span className="text-danger"> · {left} must-do left</span>}</span></summary>
          <ul className="divide-y border-t px-4">{s.map(row)}</ul>{d.manage && <div className="border-t px-4 py-2"><WorkForm people={team} parent={id} section={p} trigger={<Button variant="ghost" size="sm"><Plus /> Add a step</Button>} /></div>}</details>); })}</div>
    </div>
  );
}
