import Link from "next/link";
import { requirePage } from "@/lib/auth/context";
import { withUser } from "@/lib/db";
import { work } from "@/lib/hq/data";
import { NewLaunch } from "@/components/hq/work";
import { Block, day, ItemRows, None } from "@/components/hq/parts";
import { library } from "@/lib/hq/data";
import { PageHeader } from "@/components/ui/basic";

export const metadata = { title: "Locations" };

export default async function Launches({ searchParams }: { searchParams: Promise<{ new?: string }> }) {
  const ctx = await requirePage("hq.manage");
  const d = await withUser(ctx.userId, async (tx) => {
    const launches = await work(tx, ctx, tx`w.kind = 'launch'`);
    return { launches, steps: launches.length ? await work(tx, ctx, tx`w.parent_id = any(${launches.map((l) => l.id)}::uuid[])`, 3000) : [], docs: await library(tx, ctx, { dept: "locations", show: "all" }), templates: await tx<{ id: string; title: string }[]>`select id, title from hq_items where organization_id = ${ctx.organization.id} and kind = 'template' and status = 'approved' order by title` };
  });
  const mine = ctx.locations.filter((l) => l.organizationId === ctx.organization.id).map((l) => ({ id: l.id, name: l.name }));
  return (
    <div className="mx-auto max-w-3xl space-y-9">
      <PageHeader title="Locations" actions={<NewLaunch templates={d.templates} locations={mine} canAdd={ctx.permissions.has("hq.standards") && ctx.permissions.has("settings.manage")} start={(await searchParams).new === "1"} />} />
      <Block title="Launches">{d.launches.length === 0 ? <None>No launches yet. Start one and you get the whole plan, ready to assign.</None> : <ul className="divide-y border-y">{d.launches.map((l) => {
        const s = d.steps.filter((x) => x.parent_id === l.id), ok = (x: (typeof s)[number]) => x.status === "done" && (!x.needs_approval || !!x.approved_at), must = s.filter((x) => x.critical && !ok(x)), blocked = s.filter((x) => x.status === "blocked").length, next = s.filter((x) => !ok(x) && x.due_on).sort((a, b) => a.due_on!.localeCompare(b.due_on!))[0];
        return <li key={l.id}><Link href={`/launch/${l.id}`} className="block py-3 hover:text-primary"><span className="flex justify-between gap-3"><span className="text-[15px] font-medium">{l.title}</span><span className="shrink-0 text-[13.5px] text-muted">{s.filter(ok).length} of {s.length} steps</span></span>
          <span className={`block text-[13px] ${must.length || blocked ? "text-danger" : "text-muted"}`}>{must.length ? `Not ready to open: ${must.length} must-do ${must.length === 1 ? "step" : "steps"} left` : "Every must-do step is finished"}{blocked > 0 && `, ${blocked} blocked`}</span>{next && <span className="block text-[13px] text-muted">Next: {next.title}, {day(next.due_on)}</span>}</Link></li>; })}</ul>}</Block>
      {d.docs.length > 0 && <Block title="Launch plan and guides" href="/library?dept=locations"><ItemRows items={d.docs} dept={false} /></Block>}
    </div>
  );
}
