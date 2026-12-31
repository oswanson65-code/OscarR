import Link from "next/link";
import { Search, Upload } from "lucide-react";
import { requirePage } from "@/lib/auth/context";
import { withUser } from "@/lib/db";
import { library, type Filters } from "@/lib/hq/data";
import { DEPT_IDS, DEPTS, KINDS, type Kind } from "@/lib/hq/types";
import { ItemRows } from "@/components/hq/parts";
import { AutoSelect } from "@/components/hq/auto-select";
import { EmptyState, PageHeader } from "@/components/ui/basic";
import { Button } from "@/components/ui/button";

export const metadata = { title: "Resource Library" };
const SHOWN: Kind[] = ["sop", "policy", "guide", "script", "answer", "product", "file", "video", "link", "role", "lesson", "news", "template"];

export default async function LibraryPage({ searchParams }: { searchParams: Promise<Filters> }) {
  const ctx = await requirePage("hq.view");
  const f = await searchParams, edit = ctx.permissions.has("hq.edit");
  const items = await withUser(ctx.userId, (tx) => library(tx, ctx, f));
  const title = f.show === "saved" ? "Saved" : f.show === "recent" ? "Recently viewed" : f.show === "new" ? "What changed" : f.kind && f.kind in KINDS ? KINDS[f.kind as Kind].plural : f.dept && f.dept in DEPTS ? DEPTS[f.dept as keyof typeof DEPTS] : "Resource Library";
  const on = f.q || f.kind || f.dept || f.status || f.show;
  return (
    <div className="mx-auto max-w-4xl">
      <PageHeader title={title} actions={edit && <Button asChild><Link href={`/library/new${f.dept || f.kind ? `?${new URLSearchParams({ ...(f.dept && { dept: f.dept }), ...(f.kind && { kind: f.kind }) })}` : ""}`}><Upload /> Add Resource</Link></Button>} />
      <form className="mb-5 flex flex-wrap gap-2" role="search">
        <div className="relative min-w-56 flex-1"><Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted" aria-hidden /><input name="q" defaultValue={f.q} aria-label="Search the library" placeholder="Search titles, contents and file names" className="h-10 w-full rounded-lg border bg-surface pl-9 pr-3 text-[14px] placeholder:text-muted focus-visible:border-primary focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-primary/15" /></div>
        <AutoSelect name="dept" label="Department" value={f.dept ?? ""} options={[["", "All departments"], ...DEPT_IDS.map((d): [string, string] => [d, DEPTS[d]])]} />
        <AutoSelect name="kind" label="Type" value={f.kind ?? ""} options={[["", "All types"], ...SHOWN.map((k): [string, string] => [k, KINDS[k].plural])]} />
        {edit && <AutoSelect name="status" label="Status" value={f.status ?? ""} options={[["", "Any status"], ["approved", "Approved"], ["review", "Awaiting approval"], ["draft", "Drafts"], ["archived", "Archived"]]} />}
        {f.show && <input type="hidden" name="show" value={f.show} />}
      </form>
      {items.length === 0 ? <EmptyState title={on ? "Nothing matches" : "Nothing here yet"} body={f.q ? "If you need this answer, ask and management will be told it’s missing." : undefined} action={<div className="flex gap-2">{f.q && <Button asChild><Link href={`/ask?q=${encodeURIComponent(f.q)}`}>Ask Steady</Link></Button>}{on && <Button asChild variant="secondary"><Link href="/library">Clear filters</Link></Button>}</div>} />
        : <><ItemRows items={items} dept={!f.dept} /><p className="mt-2 text-[13px] text-muted">{items.length} {items.length === 1 ? "document" : "documents"}</p></>}
    </div>
  );
}
