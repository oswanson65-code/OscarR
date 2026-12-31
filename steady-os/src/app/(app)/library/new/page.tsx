import Link from "next/link";
import { redirect } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { requirePage } from "@/lib/auth/context";
import { withUser } from "@/lib/db";
import { driveState } from "@/lib/hq/drive";
import { DEPT_IDS, KIND_IDS, type Content } from "@/lib/hq/types";
import { ConnectDrive, CopyEmail, DrivePicker, ManyLinks } from "@/components/hq/content";
import { EditPage } from "@/components/hq/edit-page";
import { Block } from "@/components/hq/parts";
import { NavIcon } from "@/components/shell/icons";
import { PageHeader } from "@/components/ui/basic";

export const metadata = { title: "Add Resource" };
export const maxDuration = 60;

type Tile = [label: string, detail: string, icon: string, query: string];
const FILES: Tile[] = [["Upload a file", "PDF, video, image, document or presentation, up to 50 MB", "Upload", "kind=file"], ["Paste a link", "YouTube, Loom, Vimeo, Google Drive, Docs, Slides or any web page", "Link", "kind=link"]];
const DRIVE: Tile[] = [["Google Drive folder", "Bring in everything in a folder", "Library", "add=folder"], ["Google Drive files", "Pick files, Docs or Slides", "FileText", "add=drive"], ["Many links at once", "Paste a list", "ListChecks", "add=links"]];
const WRITE: Tile[] = [["SOP or checklist", "Steps people tick off", "ListChecks", "kind=sop"], ["Cheat sheet or guide", "One page to look at while working", "BookOpen", "kind=guide"], ["Lesson or quiz", "Text, a video and questions", "GraduationCap", "kind=lesson"], ["Course", "Lessons in order", "GraduationCap", "kind=course"], ["Customer question", "An objection and what to say", "Quote", "kind=answer"], ["Script or text", "Words to say or send", "MessagesSquare", "kind=script"], ["Product", "Equipment facts and sizes", "Droplets", "kind=product"], ["Announcement", "Shows on everyone’s Home", "Megaphone", "kind=news"]];
const Tiles = ({ items, dept }: { items: Tile[]; dept?: string }) => <ul className="grid gap-2 sm:grid-cols-2">{items.map(([l, d, i, q]) => <li key={l}><Link href={`/library/new?${q}${dept ? `&dept=${dept}` : ""}`} className="flex min-h-16 items-center gap-3 rounded-xl border px-4 py-3 hover:border-primary/50 hover:bg-surface-muted/50"><NavIcon name={i} className="size-5 shrink-0 text-primary" /><span><span className="block text-[14.5px] font-medium">{l}</span><span className="block text-[13px] text-muted">{d}</span></span></Link></li>)}</ul>;

export default async function New({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const ctx = await requirePage("hq.edit"), sp = await searchParams, wide = ctx.permissions.has("hq.standards"), dept = DEPT_IDS.find((d) => d === sp.dept);
  const back = <Link href="/library/new" className="mb-3 inline-flex min-h-8 items-center gap-1.5 text-[13px] text-muted hover:text-foreground"><ArrowLeft className="size-3.5" /> Add Resource</Link>;
  if (!sp.kind && !sp.from && !sp.title && !sp.add) return (
    <div className="mx-auto max-w-3xl space-y-8"><PageHeader title="Add Resource" /><Block title="Add something you already have"><Tiles items={[...FILES, ...(wide ? DRIVE : [])]} dept={dept} /></Block><Block title="Write something new"><Tiles items={WRITE} dept={dept} /></Block></div>);
  if (sp.add) {
    if (!wide) redirect("/forbidden");
    const s = await driveState(ctx.organization.id);
    if (sp.add === "links") return <div className="mx-auto max-w-2xl">{back}<PageHeader title="Add many links" /><ManyLinks /></div>;
    return <div className="mx-auto max-w-2xl">{back}<PageHeader title={sp.add === "folder" ? "Connect a Drive folder" : "Add Drive files"} />{s.on ? <div className="space-y-5"><div className="space-y-1.5"><p className="text-[14px] text-muted">Steady HQ sees only what is shared with this email as Viewer:</p><CopyEmail email={s.email!} /></div><DrivePicker pick={sp.add === "folder" ? "folder" : "files"} /></div> : ctx.permissions.has("settings.manage") ? <ConnectDrive /> : <p>Ask the owner to connect Google Drive in Settings.</p>}</div>;
  }
  // ?from= starts a local version of a company document.
  const [src] = sp.from ? await withUser(ctx.userId, (tx) => tx<{ id: string; c: Content | null }[]>`select id, hq_content(id) as c from hq_items where organization_id = ${ctx.organization.id} and slug = ${sp.from!} and location_id is null`) : [];
  const content: Content = src?.c ?? { kind: KIND_IDS.find((k) => k === sp.kind) ?? "sop", title: (sp.title ?? "").slice(0, 200), department: dept ?? "company", source_kind: "company", audience: [], level: "team", data: {}, links: [] };
  return <div className="mx-auto max-w-3xl">{!src && back}<PageHeader title={src ? `${ctx.location.name} version` : "Add Resource"} description={src ? "This replaces the company version at this location only." : undefined} /><EditPage key={src?.id ?? sp.kind} ctx={ctx} content={content} base={src?.id} local={!!src} /></div>;
}
