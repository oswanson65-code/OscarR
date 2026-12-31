"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { ChevronRight, Copy, FileText, Folder, RefreshCw } from "lucide-react";
import { addDriveFiles, addFolder, addLinks, browse, bulk, checkAll, connectDrive, disconnectDrive, dropFolder, editFolder, publishCourse, refreshFolder, seenChange, type Entry, type Into } from "@/app/(app)/review/actions";
import { setStatus } from "@/app/(app)/hq-actions";
import { useRun } from "@/components/backoffice/use-run";
import { Badge, Label, Select, Textarea } from "@/components/ui/basic";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { toast } from "@/components/ui/toast";
import { ROLE_LABELS, ROLES, type Role } from "@/lib/auth/permissions";
import { DEPT_IDS, DEPTS, hrefFor, KINDS, size, type Kind } from "@/lib/hq/types";
import { cn } from "@/lib/ui/cn";

const TABS = [["/review", "To review"], ["/review/all", "All content"], ["/review/drive", "Google Drive"]] as const;
export function ContentTabs({ wide }: { wide: boolean }) {
  const at = usePathname();
  return <nav aria-label="Content management" className="-mt-2 mb-6 flex overflow-x-auto border-b">{TABS.filter(([h]) => wide || h === "/review").map(([h, l]) => <Link key={h} href={h} aria-current={at === h ? "page" : undefined} className={cn("-mb-px flex h-11 shrink-0 items-center border-b-2 px-3 text-[14px]", at === h ? "border-primary font-medium text-primary" : "border-transparent text-muted hover:text-foreground")}>{l}</Link>)}</nav>;
}

/** Who new files are for. "Managers only" is the safe start, because a Drive folder can hold anything. */
const START: Into = { auto: false, department: "company", audience: [], level: "managers" };
type Who = "managers" | "all" | "roles";
export function WhoFor({ v, set, id, auto = true }: { v: Into; set: (v: Into) => void; id: string; auto?: boolean }) {
  const [who, setWho] = useState<Who>(v.level === "team" ? (v.audience?.length ? "roles" : "all") : "managers");
  return (
    <div className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="flex flex-col gap-1"><Label htmlFor={`${id}-who`}>Who can see it</Label><Select id={`${id}-who`} value={who} onChange={(e) => { const w = e.target.value as Who; setWho(w); set({ ...v, level: w === "all" || (w === "roles" && v.audience?.length) ? "team" : "managers", audience: w === "roles" ? v.audience : [] }); }}><option value="managers">Managers only</option><option value="roles">Only certain roles</option><option value="all">Every employee (not subcontractors)</option></Select></div>
        <div className="flex flex-col gap-1"><Label htmlFor={`${id}-dept`}>Department</Label><Select id={`${id}-dept`} value={v.department} onChange={(e) => set({ ...v, department: e.target.value })}><option value="company">Suggest from the name</option>{DEPT_IDS.filter((d) => d !== "company").map((d) => <option key={d} value={d}>{DEPTS[d]}</option>)}</Select></div>
      </div>
      {who === "roles" && <Roles value={(v.audience ?? []) as Role[]} set={(audience) => set({ ...v, audience, level: audience.length ? "team" : "managers" })} />}
      {auto && <label className="flex items-start gap-2 text-[14px]"><input type="checkbox" className="mt-1 size-4" checked={!!v.auto} onChange={(e) => set({ ...v, auto: e.target.checked })} /><span>Publish without a review<span className="block text-[13px] text-muted">Off: everything waits under To review first.</span></span></label>}
    </div>
  );
}
function Roles({ value, set }: { value: Role[]; set: (r: Role[]) => void }) {
  return <div role="group" aria-label="Roles" className="flex flex-wrap gap-1.5">{ROLES.map((r) => { const on = value.includes(r); return <button type="button" key={r} aria-pressed={on} onClick={() => set(on ? value.filter((x) => x !== r) : [...value, r])} className={cn("h-9 rounded-lg border px-3 text-[13px]", on ? "border-primary bg-primary-soft font-medium text-primary" : "text-muted hover:text-foreground")}>{ROLE_LABELS[r]}</button>; })}</div>;
}

export function ConnectDrive() {
  const { pending, run } = useRun(), [v, set] = useState("");
  return (
    <div className="space-y-5">
      <ol className="list-decimal space-y-2 pl-5 text-[14.5px] leading-relaxed">
        <li>Open <a className="text-primary hover:underline" href="https://console.cloud.google.com/projectcreate" target="_blank" rel="noreferrer">Google Cloud</a>, name a project “Steady HQ” and press Create. It’s free.</li>
        <li>Open the <a className="text-primary hover:underline" href="https://console.cloud.google.com/apis/library/drive.googleapis.com" target="_blank" rel="noreferrer">Google Drive API</a> page and press Enable.</li>
        <li>Open <a className="text-primary hover:underline" href="https://console.cloud.google.com/iam-admin/serviceaccounts" target="_blank" rel="noreferrer">Service accounts</a>, press Create service account, name it “steady-hq”, then Done.</li>
        <li>Click it, open Keys, press Add key, Create new key, JSON. A file downloads.</li>
        <li>Open that file, copy everything and paste it here. Then delete the file.</li>
      </ol>
      <form className="space-y-2" onSubmit={(e) => { e.preventDefault(); run(() => connectDrive(v), () => set("")); }}>
        <Label htmlFor="d-key">The key file’s contents</Label><Textarea id="d-key" rows={4} value={v} onChange={(e) => set(e.target.value)} autoComplete="off" spellCheck={false} placeholder="{ … }" className="font-mono text-[12px]" />
        <p className="text-[13px] text-muted">It’s tested, then stored encrypted. It can only read, and only the folders you share with it. Your own Google sign-in is never used.</p>
        <Button type="submit" disabled={pending || v.length < 100}>{pending ? "Checking…" : "Connect Google Drive"}</Button>
      </form>
    </div>
  );
}
export function CopyEmail({ email }: { email: string }) {
  return <span className="inline-flex max-w-full items-center gap-1 rounded-lg border pl-3 text-[13.5px]"><span className="truncate">{email}</span><button type="button" aria-label="Copy the email" onClick={() => navigator.clipboard.writeText(email).then(() => toast("Copied"), () => toast("Select it and copy it yourself.", "error"))} className="grid size-9 shrink-0 place-items-center text-muted hover:text-foreground"><Copy className="size-4" /></button></span>;
}
export function Disconnect() {
  const { pending, run } = useRun();
  return <Dialog title="Disconnect Google Drive?" description="The key is deleted and files stop opening inside Steady HQ until you connect again. Nothing in Drive changes." trigger={<Button variant="ghost" size="sm">Disconnect</Button>}><div className="flex justify-end"><Button variant="danger" disabled={pending} onClick={() => run(disconnectDrive)}>Disconnect</Button></div></Dialog>;
}

/** Walks through what is shared with the connection. pick="folder" chooses where to import from, "files" chooses single files. */
export function DrivePicker({ pick }: { pick: "folder" | "files" }) {
  const { pending, run } = useRun();
  const [trail, setTrail] = useState<{ id: string; name: string }[]>([]), [list, setList] = useState<Entry[] | null>(null), [error, setError] = useState(""), [on, setOn] = useState<string[]>([]), [v, set] = useState<Into>(START), [url, setUrl] = useState("");
  const at = trail.at(-1), key = at?.id ?? null;
  useEffect(() => { let live = true; void browse(key).then((r) => { if (!live) return; if (r.ok) { setList(r.entries); setError(""); } else setError(r.error); }); return () => { live = false; }; }, [key]);
  const go = (t: typeof trail) => { setList(null); setTrail(t); };
  const chosen = pick === "folder" ? (url || at?.id) : on.length;
  return (
    <div className="space-y-5">
      <div className="rounded-xl border">
        <div className="flex min-h-11 flex-wrap items-center gap-1 border-b px-3 text-[13.5px]"><button type="button" onClick={() => go([])} className="hover:text-primary">Shared with Steady HQ</button>{trail.map((t, i) => <span key={t.id} className="flex items-center gap-1"><ChevronRight className="size-3.5 text-muted" /><button type="button" onClick={() => go(trail.slice(0, i + 1))} className="hover:text-primary">{t.name}</button></span>)}</div>
        {error ? <p role="alert" className="p-4 text-[14px] text-danger">{error}</p> : !list ? <p className="p-4 text-[14px] text-muted">Opening…</p> : list.length === 0 ? <p className="p-4 text-[14px] text-muted">{at ? "This folder is empty." : "Nothing is shared yet. In Drive, share a folder with the email above, then come back."}</p>
          : <ul className="max-h-80 divide-y overflow-y-auto">{list.map((e) => <li key={e.id}>{e.folder
            ? <button type="button" onClick={() => go([...trail, { id: e.id, name: e.name }])} className="flex min-h-11 w-full items-center gap-3 px-3 text-left text-[14px] hover:bg-surface-muted"><Folder className="size-4 text-primary" /><span className="min-w-0 flex-1 truncate">{e.name}</span>{e.have && <Badge>Connected</Badge>}<ChevronRight className="size-4 text-muted" /></button>
            : <label className={cn("flex min-h-11 items-center gap-3 px-3 text-[14px]", pick === "files" && !e.have && "cursor-pointer hover:bg-surface-muted")}>{pick === "files" && <input type="checkbox" className="size-4" disabled={e.have} checked={e.have || on.includes(e.id)} onChange={() => setOn(on.includes(e.id) ? on.filter((x) => x !== e.id) : [...on, e.id])} />}<FileText className="size-4 text-muted" /><span className="min-w-0 flex-1 truncate">{e.name}</span>{e.have ? <Badge>In the library</Badge> : <span className="text-[12.5px] text-muted">{size(e.size)}</span>}</label>}</li>)}</ul>}
      </div>
      {pick === "folder" && <div className="flex flex-col gap-1"><Label htmlFor="d-url">Or paste a folder’s link</Label><input id="d-url" type="url" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://drive.google.com/drive/folders/…" className="h-10 rounded-lg border bg-surface px-3 text-[14px] focus-visible:border-primary focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-primary/15" /></div>}
      <WhoFor id="d" v={v} set={set} />
      <Button disabled={pending || !chosen} onClick={() => run(() => (pick === "folder" ? addFolder(url || at!.id, v) : addDriveFiles(on, v)))}>{pending ? "Bringing files in…" : pick === "folder" ? (url || !at ? "Connect this folder" : `Connect “${at.name}”`) : `Add ${on.length || ""} ${on.length === 1 ? "file" : "files"}`}</Button>
      {pick === "folder" && <p className="text-[13px] text-muted">Includes folders inside it. Videos and files stay in Drive and are never copied or changed.</p>}
    </div>
  );
}
export function FolderTools({ id, name, v }: { id: string; name: string; v: Into }) {
  const { pending, run } = useRun(), [open, setOpen] = useState(false), [x, set] = useState(v);
  return (
    <div className="flex flex-wrap gap-2"><Button size="sm" variant="secondary" disabled={pending} onClick={() => run(() => refreshFolder(id))}><RefreshCw className={cn(pending && "animate-spin")} /> {pending ? "Checking…" : "Check now"}</Button>
      <Dialog open={open} onOpenChange={setOpen} title={name} description="These apply to files added from now on." trigger={<Button size="sm" variant="ghost">Settings</Button>}>
        <WhoFor id={`f-${id}`} v={x} set={set} /><div className="mt-5 flex justify-between gap-2"><Button variant="ghost" disabled={pending} onClick={() => run(() => dropFolder(id), () => setOpen(false))}>Stop watching</Button><Button disabled={pending} onClick={() => run(() => editFolder(id, x), () => setOpen(false))}>Save</Button></div></Dialog></div>
  );
}
export function CheckLinks() {
  const { pending, run } = useRun();
  return <Button size="sm" variant="secondary" disabled={pending} onClick={() => run(checkAll)}><RefreshCw className={cn(pending && "animate-spin")} /> {pending ? "Checking…" : "Check links"}</Button>;
}
export function CheckedButton({ id }: { id: string }) {
  const { pending, run } = useRun();
  return <Button size="sm" variant="secondary" disabled={pending} onClick={() => run(() => seenChange(id))}>I checked it</Button>;
}
export function PublishCourse({ id }: { id: string }) {
  const { pending, run } = useRun();
  return <Dialog title="Publish this course and what’s in it?" description="Every lesson becomes visible to the people it’s for, along with the procedures and products the lessons point to. Read them first. Anything that still needs your input is left out and listed." trigger={<Button size="sm">Publish course and lessons</Button>}><div className="flex justify-end"><Button disabled={pending} onClick={() => run(() => publishCourse(id))}>{pending ? "Publishing…" : "Publish"}</Button></div></Dialog>;
}
export function ManyLinks() {
  const { pending, run } = useRun(), [t, setT] = useState(""), [v, set] = useState<Into>(START);
  return (
    <div className="space-y-4"><div className="flex flex-col gap-1"><Label htmlFor="ml">One per line: title, then the link</Label><Textarea id="ml" rows={9} value={t} onChange={(e) => setT(e.target.value)} placeholder={"FilterSoft Pro brochure | https://drive.google.com/file/d/…\nTank RO assembly video | https://www.loom.com/share/…"} className="font-mono text-[12.5px]" /><p className="text-[13px] text-muted">When a lesson or document is waiting for that file, the link goes there by itself.</p></div>
      <WhoFor id="ml" v={v} set={set} /><Button disabled={pending || t.trim().length < 10} onClick={() => run(() => addLinks(t, v), () => setT(""))}>{pending ? "Adding…" : "Add these links"}</Button></div>
  );
}

type Line = { id: string; slug: string; kind: Kind; title: string; department: string; status: string; level: string; who: string; when: string; note: string };
/** Every document in one list, with the few changes worth making to many at once. */
export function ContentTable({ rows, courses }: { rows: Line[]; courses: { id: string; title: string }[] }) {
  const { pending, run } = useRun();
  const [on, setOn] = useState<Set<string>>(new Set()), [what, setWhat] = useState(""), [to, setTo] = useState(""), [roles, setRoles] = useState<Role[]>([]);
  const all = rows.length > 0 && rows.every((r) => on.has(r.id)), ids = [...on];
  const go = () => run(() => (what === "publish" ? setStatus(ids, "approved") : what === "archive" ? setStatus(ids, "archived") : what === "restore" ? setStatus(ids, "draft") : bulk(ids, what === "dept" ? { department: to } : what === "course" ? { course: to } : what === "managers" ? { level: "managers", audience: [] } : { level: "team", audience: roles })), () => { setOn(new Set()); setWhat(""); });
  return (
    <div>
      {on.size > 0 && <div className="sticky top-16 z-10 mb-3 space-y-3 rounded-xl border bg-background p-3"><div className="flex flex-wrap items-center gap-2 text-[14px]"><span className="font-medium">{on.size} chosen</span>
        <Select aria-label="What to do" value={what} onChange={(e) => { setWhat(e.target.value); setTo(e.target.value === "dept" ? "sales" : e.target.value === "course" ? courses[0]?.id ?? "" : ""); }}><option value="">Choose what to do</option><option value="publish">Publish</option><option value="dept">Move to a department</option><option value="who">Change who can see it</option><option value="managers">Managers only</option>{courses.length > 0 && <option value="course">Add to a course</option>}<option value="archive">Archive</option><option value="restore">Back to draft</option></Select>
        {what === "dept" && <Select aria-label="Department" value={to} onChange={(e) => setTo(e.target.value)}>{DEPT_IDS.map((d) => <option key={d} value={d}>{DEPTS[d]}</option>)}</Select>}{what === "course" && <Select aria-label="Course" value={to} onChange={(e) => setTo(e.target.value)}>{courses.map((c) => <option key={c.id} value={c.id}>{c.title}</option>)}</Select>}
        <Button size="sm" disabled={pending || !what || (what === "who" && !roles.length)} onClick={go}>{pending ? "Saving…" : "Apply"}</Button><Button size="sm" variant="ghost" onClick={() => setOn(new Set())}>Clear</Button></div>{what === "who" && <Roles value={roles} set={setRoles} />}</div>}
      <div className="overflow-x-auto"><table className="w-full text-left text-[13.5px]"><thead><tr className="border-b text-[12.5px] text-muted"><th className="w-8 py-2"><input type="checkbox" aria-label="Choose all" className="size-4" checked={all} onChange={() => setOn(all ? new Set() : new Set(rows.map((r) => r.id)))} /></th><th className="py-2 font-medium">Title</th><th className="hidden py-2 font-medium md:table-cell">For</th><th className="py-2 font-medium">Status</th><th className="hidden py-2 font-medium sm:table-cell">Updated</th></tr></thead>
        <tbody>{rows.map((r) => <tr key={r.id} className="border-b"><td className="py-2 align-top"><input type="checkbox" aria-label={`Choose ${r.title}`} className="mt-1 size-4" checked={on.has(r.id)} onChange={() => setOn((s) => { const n = new Set(s); if (!n.delete(r.id)) n.add(r.id); return n; })} /></td>
          <td className="py-2 pr-3"><Link href={hrefFor(r)} className="font-medium hover:text-primary">{r.title}</Link><span className="block text-[12.5px] text-muted">{KINDS[r.kind].label}, {DEPTS[r.department as keyof typeof DEPTS]}{r.note && <span className="text-warning"> · {r.note}</span>}</span></td><td className="hidden max-w-52 py-2 pr-3 text-muted md:table-cell">{r.who}</td><td className="py-2 pr-3"><Badge tone={r.status === "Approved" ? "success" : r.status === "Awaiting approval" ? "warning" : "neutral"}>{r.status === "Approved" ? "Live" : r.status}</Badge></td><td className="hidden whitespace-nowrap py-2 text-muted sm:table-cell">{r.when}</td></tr>)}</tbody></table></div>
    </div>
  );
}
