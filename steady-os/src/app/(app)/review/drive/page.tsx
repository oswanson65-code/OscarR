import Link from "next/link";
import { requirePage } from "@/lib/auth/context";
import { ROLE_LABELS } from "@/lib/auth/permissions";
import { withUser } from "@/lib/db";
import { driveState, type Folder } from "@/lib/hq/drive";
import { DEPTS } from "@/lib/hq/types";
import { ago } from "@/lib/server/format";
import { CheckLinks, ConnectDrive, ContentTabs, CopyEmail, Disconnect, FolderTools } from "@/components/hq/content";
import { Block, longDay, None } from "@/components/hq/parts";
import { Badge, PageHeader } from "@/components/ui/basic";
import { Button } from "@/components/ui/button";

export const metadata = { title: "Google Drive" };
// Looking through a large folder takes longer than an ordinary page.
export const maxDuration = 60;

type Run = { id: string; folder: string; at: Date; by: string | null; found: number; added: number; matched: number; changed: number; missing: number; twins: { name: string; same: string }[]; error: string | null };
export default async function Drive() {
  const ctx = await requirePage("hq.standards"), state = await driveState(ctx.organization.id);
  const d = await withUser(ctx.userId, async (tx) => ({
    folders: await tx<Folder[]>`select * from hq_drive_folders where organization_id = ${ctx.organization.id} order by name`,
    runs: await tx<Run[]>`select r.*, hq_name(r.by) as by from hq_drive_runs r join hq_drive_folders f on f.id = r.folder where f.organization_id = ${ctx.organization.id} order by r.at desc limit 20`,
  }));
  return (
    <div className="mx-auto max-w-3xl">
      <PageHeader title="Content Management" /><ContentTabs wide />
      {!state.on ? <div className="space-y-4"><h2 className="text-[17px] font-semibold">Connect Google Drive</h2><p className="text-[14.5px] text-muted">Files stay in your Drive. Employees open them here, only if their role allows it, and they don’t need their own access in Drive.</p><ConnectDrive /></div> : (
        <div className="space-y-9">
          <div className="space-y-2"><div className="flex flex-wrap items-center justify-between gap-2"><Badge tone="success">Connected, read only</Badge>{ctx.permissions.has("settings.manage") && <Disconnect />}</div><p className="text-[14px]">To let Steady HQ see a folder, share it in Drive with this email as <strong>Viewer</strong>:</p><CopyEmail email={state.email!} /></div>
          <Block title="Folders">
            {d.folders.length === 0 ? <None>No folders yet.</None> : <ul className="divide-y border-y">{d.folders.map((f) => <li key={f.id} className="flex flex-wrap items-center justify-between gap-3 py-3"><div className="min-w-0 flex-1 basis-60"><p className="text-[15px] font-medium">{f.name}</p>
              <p className="text-[13px] text-muted">{f.level === "managers" ? "Managers only" : f.audience.length ? f.audience.map((r) => ROLE_LABELS[r]).join(", ") : "Every employee"} · {f.department === "company" ? "Department suggested" : DEPTS[f.department]} · {f.auto_publish ? "Publishes without a review" : "Reviewed first"}</p>
              {f.last_error ? <p className="text-[13px] text-danger">{f.last_error}</p> : f.checked_at && <p className="text-[13px] text-muted">Checked {ago(f.checked_at)}</p>}</div><FolderTools id={f.id} name={f.name} v={{ auto: f.auto_publish, department: f.department, audience: f.audience, level: f.level }} /></li>)}</ul>}
            <div className="mt-3 flex flex-wrap gap-2"><Button asChild size="sm"><Link href="/library/new?add=folder">Connect a folder</Link></Button><CheckLinks /></div></Block>
          {d.runs.length > 0 && <Block title="Import history"><ul className="divide-y border-y">{d.runs.map((r) => <li key={r.id} className="py-2.5 text-[14px]"><p><span className="font-medium">{d.folders.find((f) => f.id === r.folder)?.name}</span> <span className="text-muted">{longDay(r.at)}{r.by && `, ${r.by}`}</span></p>
            <p className="text-[13px] text-muted">{r.error ?? [`${r.found} found`, r.added && `${r.added} added`, r.matched && `${r.matched} matched`, r.changed && `${r.changed} changed`, r.missing && `${r.missing} missing`].filter(Boolean).join(", ")}</p>
            {r.twins.length > 0 && <details className="text-[13px] text-muted"><summary className="cursor-pointer">{r.twins.length} skipped as exact copies</summary><ul className="mt-1 space-y-0.5">{r.twins.map((t) => <li key={t.name}>{t.name}, same file as {t.same}</li>)}</ul></details>}</li>)}</ul></Block>}
        </div>)}
    </div>
  );
}
