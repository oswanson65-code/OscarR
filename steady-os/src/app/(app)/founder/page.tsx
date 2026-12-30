import Link from "next/link";
import { requirePage } from "@/lib/auth/context";
import { withUser } from "@/lib/db";
import { localToday } from "@/lib/backoffice/flow";
import { library, people, work, type Work } from "@/lib/hq/data";
import { Capture, WorkRow } from "@/components/hq/work";
import { Block, ItemRows, None } from "@/components/hq/parts";
import { PageHeader } from "@/components/ui/basic";
import { cn } from "@/lib/ui/cn";

export const metadata = { title: "Founder" };
const VIEWS = [["", "Open"], ["idea", "Ideas"], ["project", "Projects"], ["task", "Tasks"], ["decision", "Decisions"], ["question", "Research"], ["note", "Meeting notes"], ["done", "Finished"]] as const;

export default async function Founder({ searchParams }: { searchParams: Promise<{ kind?: string; new?: string }> }) {
  const ctx = await requirePage("hq.founder"), sp = await searchParams, view = VIEWS.find(([k]) => k === sp.kind)?.[0] ?? "";
  const d = await withUser(ctx.userId, async (tx) => ({
    all: await work(tx, ctx, tx`w.level = 'founder' and w.parent_id is null`, 1000), team: await people(tx, ctx), today: await localToday(tx, ctx.location.id),
    docs: (await library(tx, ctx, { show: "all" })).filter((i) => i.level === "founder"),
    missing: await tx<{ slug: string; title: string; department: string }[]>`select slug, title, department from hq_items where organization_id = ${ctx.organization.id} and 'needs-details' = any(tags) and status <> 'archived' and status <> 'approved' order by title`,
  }));
  const live = (w: Work) => !["done", "dropped"].includes(w.status), list = d.all.filter((w) => (view === "done" ? !live(w) : live(w) && (view === "" ? w.kind !== "note" : w.kind === view))).sort((a, b) => (a.due_on ?? "9999").localeCompare(b.due_on ?? "9999") || +new Date(b.created_at) - +new Date(a.created_at));
  const team = d.team.map((p) => ({ id: p.id, name: p.name }));
  return (
    <div className="mx-auto max-w-3xl space-y-8">
      <PageHeader title="Founder workspace" description="Only founders can see this page. Anyone you hand something to sees just that one item." />
      <Capture start={sp.new === "1"} />
      <section><nav aria-label="Show" className="mb-2 flex gap-1 overflow-x-auto border-b">{VIEWS.map(([k, l]) => { const n = k === "" || k === "done" ? 0 : d.all.filter((w) => live(w) && w.kind === k).length; return <Link key={k} href={k ? `/founder?kind=${k}` : "/founder"} aria-current={view === k ? "page" : undefined} className={cn("-mb-px flex h-11 shrink-0 items-center gap-1 border-b-2 px-2.5 text-[14px]", view === k ? "border-primary font-medium text-primary" : "border-transparent text-muted")}>{l}{n > 0 && <span className="text-[12px]">{n}</span>}</Link>; })}</nav>
        {list.length === 0 ? <p className="py-4 text-[14px] text-muted">Nothing here.</p> : <ul className="divide-y border-b">{list.map((w) => <WorkRow key={w.id} w={w} me={ctx.userId} people={team} today={d.today} manage approve />)}</ul>}</section>
      <Block title="Documents only you can see" href="/library/new" link="Add">{d.docs.length === 0 ? <None>Set a document’s audience to “Founder only” and it shows here.</None> : <ItemRows items={d.docs} />}</Block>
      {d.missing.length > 0 && <Block title="Needs your knowledge"><ItemRows items={d.missing.map((m) => ({ ...m, id: m.slug, kind: "sop", summary: "", status: "review", level: "team", updated_at: new Date(0), reviewed_at: null, review_days: null, location_id: null, saved: false } as never))} /></Block>}
    </div>
  );
}
