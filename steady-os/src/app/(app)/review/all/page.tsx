import Link from "next/link";
import { Plus, Search } from "lucide-react";
import { requirePage } from "@/lib/auth/context";
import { ROLE_LABELS, type Role } from "@/lib/auth/permissions";
import { withUser } from "@/lib/db";
import { DEPT_IDS, DEPTS, KIND_IDS, KINDS, LEVELS, STATUS, type DriveInfo, type Kind, type Level, type Status } from "@/lib/hq/types";
import { AutoSelect } from "@/components/hq/auto-select";
import { ContentTable, ContentTabs } from "@/components/hq/content";
import { longDay } from "@/components/hq/parts";
import { EmptyState, PageHeader } from "@/components/ui/basic";
import { Button } from "@/components/ui/button";

export const metadata = { title: "All content" };
export default async function All({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const ctx = await requirePage("hq.standards"), f = await searchParams;
  const kind = KIND_IDS.find((k) => k === f.kind), dept = DEPT_IDS.find((d) => d === f.dept), status = (Object.keys(STATUS) as Status[]).find((s) => s === f.status), q = f.q?.trim().slice(0, 100);
  const d = await withUser(ctx.userId, async (tx) => ({
    rows: await tx<{ id: string; slug: string; kind: Kind; title: string; department: string; status: Status; level: Level; audience: Role[]; updated_at: Date; gap: boolean; drive: DriveInfo | null; location: string | null }[]>`
      select i.id, i.slug, i.kind, i.title, i.department, i.status, i.level, i.audience, i.updated_at, 'needs-details' = any(i.tags) as gap, i.drive, l.name as location from hq_items i left join locations l on l.id = i.location_id
      where i.organization_id = ${ctx.organization.id} and ${status ? tx`i.status = ${status}` : tx`i.status <> 'archived'`} ${kind ? tx`and i.kind = ${kind}` : tx``} ${dept ? tx`and i.department = ${dept}` : tx``}
        ${f.show === "gaps" ? tx`and 'needs-details' = any(i.tags)` : f.show === "broken" ? tx`and i.drive->>'state' in ('missing', 'changed')` : tx``} ${q ? tx`and (i.title ilike ${`%${q.replace(/[%_\\]/g, (m) => "\\" + m)}%`} or i.file_name ilike ${`%${q.replace(/[%_\\]/g, (m) => "\\" + m)}%`})` : tx``}
      order by i.updated_at desc, i.title limit 400`,
    courses: await tx<{ id: string; title: string }[]>`select id, title from hq_items where organization_id = ${ctx.organization.id} and kind = 'course' and status <> 'archived' order by title`,
  }));
  return (
    <div className="mx-auto max-w-4xl">
      <PageHeader title="Content Management" actions={<Button asChild><Link href="/library/new"><Plus /> Add Resource</Link></Button>} /><ContentTabs wide />
      <form className="mb-4 flex flex-wrap gap-2" role="search">
        <div className="relative min-w-48 flex-1"><Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted" aria-hidden /><input name="q" defaultValue={f.q} aria-label="Search titles" placeholder="Search titles" className="h-10 w-full rounded-lg border bg-surface pl-9 pr-3 text-[14px] placeholder:text-muted focus-visible:border-primary focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-primary/15" /></div>
        <AutoSelect name="dept" label="Department" value={f.dept ?? ""} options={[["", "All departments"], ...DEPT_IDS.map((x): [string, string] => [x, DEPTS[x]])]} />
        <AutoSelect name="kind" label="Type" value={f.kind ?? ""} options={[["", "All types"], ...KIND_IDS.map((k): [string, string] => [k, KINDS[k].plural])]} />
        <AutoSelect name="status" label="Status" value={f.status ?? ""} options={[["", "Any status"], ["approved", "Live"], ["review", "Awaiting approval"], ["draft", "Drafts"], ["archived", "Archived"]]} />
        <AutoSelect name="show" label="Problems" value={f.show ?? ""} options={[["", "Everything"], ["gaps", "Something is missing"], ["broken", "Changed or gone in Drive"]]} />
      </form>
      {d.rows.length === 0 ? <EmptyState title="Nothing matches" /> : <><ContentTable key={JSON.stringify(f)} courses={d.courses} rows={d.rows.map((r) => ({ id: r.id, slug: r.slug, kind: r.kind, title: r.title, department: r.department, status: STATUS[r.status].label, level: r.level, when: longDay(r.updated_at),
        who: [r.level !== "team" ? LEVELS[r.level] : r.audience.length ? r.audience.map((x) => ROLE_LABELS[x]).join(", ") : "Every employee", r.location].filter(Boolean).join(" · "), note: r.gap ? "Something is missing" : r.drive?.state === "missing" ? "Gone from Drive or not shared" : r.drive?.state === "changed" ? "Changed in Drive" : "" }))} /><p className="mt-2 text-[13px] text-muted">{d.rows.length} {d.rows.length === 1 ? "document" : "documents"}{d.rows.length === 400 && ", newest first. Search to find older ones"}</p></>}
    </div>
  );
}
