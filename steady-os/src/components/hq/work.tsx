"use client";
import Link from "next/link";
import { useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { Badge, Input, Label, Select, Textarea } from "@/components/ui/basic";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { useRun } from "@/components/backoffice/use-run";
import { convert, moveWork, removeWork, saveWork, startLaunch } from "@/app/(app)/hq-actions";
import type { Work } from "@/lib/hq/data";
import { DEPT_IDS, DEPTS, hrefFor, type Kind } from "@/lib/hq/types";
import { cn } from "@/lib/ui/cn";

type Person = { id: string; name: string };
type Doc = { id: string; slug: string; kind: Kind; title: string };
const S = { open: "Not started", doing: "In progress", blocked: "Blocked", done: "Done", dropped: "Dropped" } as const;
const TONE = { open: "neutral", doing: "info", blocked: "danger", done: "success", dropped: "neutral" } as const;
const when = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
const F = ({ id, label, children }: { id: string; label: string; children: React.ReactNode }) => <div className="flex min-w-0 flex-col gap-1"><Label htmlFor={id}>{label}</Label>{children}</div>;

/** One line of work. Opening it shows everything needed to finish it. */
export function WorkRow({ w, me, people, docs = [], waitingOn = [], today, manage, approve, open: first = false }: { w: Work; me: string; people: Person[]; docs?: Doc[]; waitingOn?: string[]; today: string; manage: boolean; approve: boolean; open?: boolean }) {
  const { pending, run } = useRun();
  const [open, setOpen] = useState(first), [evidence, setEvidence] = useState(w.evidence), [blocker, setBlocker] = useState(w.blocker);
  const mine = w.owner_id === me || manage, late = !!w.due_on && w.due_on < today && !["done", "dropped"].includes(w.status), settled = w.status === "done" && (!w.needs_approval || !!w.approved_at);
  const row = { id: w.id, kind: w.kind as "task", title: w.title, detail: w.detail, status: w.status, level: w.level, owner_id: w.owner_id, due_on: w.due_on, department: w.department as null, parent_id: w.parent_id, section: w.section, critical: w.critical, needs_approval: w.needs_approval, evidence: w.evidence, blocker: w.blocker, answer: w.answer, item_ids: w.item_ids, depends_on: w.depends_on };
  return (
    <li id={w.id} className="scroll-mt-24">
      <button onClick={() => setOpen(!open)} aria-expanded={open} className="flex min-h-12 w-full items-center gap-3 py-2 text-left hover:text-primary">
        <span className="min-w-0 flex-1"><span className={cn("block text-[14.5px] font-medium", settled && "font-normal text-muted line-through")}>{w.title}</span>
          <span className={cn("block truncate text-[12.5px] text-muted", late && "text-danger")}>{[w.kind !== "step" && w.parent, w.critical && !settled && "Must do", w.owner ?? "Nobody assigned", w.due_on && `${late ? "was due" : "due"} ${when(w.due_on)}`, waitingOn.length > 0 && !settled && `waiting on ${waitingOn.join(", ")}`, w.status === "blocked" && w.blocker].filter(Boolean).join(" · ")}</span></span>
        <Badge tone={w.status === "done" && !settled ? "warning" : TONE[w.status]}>{w.status === "done" && !settled ? "Needs approval" : S[w.status]}</Badge>
      </button>
      {open && <div className="mb-3 space-y-4 rounded-xl border p-4">
        {w.detail && <p className="whitespace-pre-wrap text-[14.5px]">{w.detail}</p>}
        {docs.length > 0 && <p className="flex flex-wrap gap-x-4 gap-y-1 text-[14px]">{docs.map((d) => <Link key={d.id} href={hrefFor(d)} className="text-primary hover:underline">{d.title}</Link>)}</p>}
        {w.answer && <p className="border-l-2 border-primary pl-3 text-[14.5px]">{w.answer}</p>}
        {mine && <>
          <div role="group" aria-label="Status" className="flex flex-wrap gap-2">{(["open", "doing", "blocked", "done"] as const).map((s) => <Button key={s} size="sm" variant={w.status === s ? "primary" : "secondary"} disabled={pending} onClick={() => (s === "blocked" && w.status !== "blocked" && !blocker ? document.getElementById(`b-${w.id}`)?.focus() : run(() => moveWork(w.id, { status: s, evidence, blocker })))}>{S[s]}</Button>)}</div>
          <div className="grid gap-3 sm:grid-cols-2"><F id={`v-${w.id}`} label={w.kind === "decision" ? "What was decided, and why" : "Proof it’s done"}><Textarea id={`v-${w.id}`} rows={2} value={evidence} onChange={(e) => setEvidence(e.target.value)} placeholder={w.kind === "decision" ? "" : "What was done, or a link to the document"} /></F><F id={`b-${w.id}`} label="What’s blocking it"><Textarea id={`b-${w.id}`} rows={2} value={blocker} onChange={(e) => setBlocker(e.target.value)} /></F></div>
          {(evidence !== w.evidence || blocker !== w.blocker) && <Button size="sm" variant="secondary" disabled={pending} onClick={() => run(() => moveWork(w.id, { evidence, blocker, ...(blocker && w.status !== "blocked" && blocker !== w.blocker ? { status: "blocked" } : {}) }))}>Save</Button>}</>}
        {w.evidence && !mine && <p className="text-[14px]">{w.evidence}</p>}
        {w.approved_at && <p className="text-[13px] text-muted">Approved by {w.approver}</p>}
        {w.needs_approval && w.status === "done" && !w.approved_at && approve && <Button size="sm" disabled={pending} onClick={() => run(() => moveWork(w.id, { approve: true }))}>Approve</Button>}
        {manage && <div className="flex flex-wrap items-end gap-3 border-t pt-3"><F id={`o-${w.id}`} label="Owner"><Select id={`o-${w.id}`} value={w.owner_id ?? ""} disabled={pending} onChange={(e) => run(() => saveWork({ ...row, owner_id: e.target.value || null }))}><option value="">Nobody</option>{people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</Select></F>
          <F id={`d-${w.id}`} label="Due"><Input id={`d-${w.id}`} type="date" defaultValue={w.due_on ?? ""} disabled={pending} onBlur={(e) => { if ((e.target.value || null) !== w.due_on) run(() => saveWork({ ...row, due_on: e.target.value || null })); }} /></F>
          {["idea", "note", "task", "project"].includes(w.kind) && <F id={`t-${w.id}`} label="Turn into"><Select id={`t-${w.id}`} value="" disabled={pending} onChange={(e) => { if (e.target.value) run(() => convert(w.id, e.target.value as "task")); }}><option value="">Choose</option>{([["task", "A task"], ["project", "A project"], ["sop", "A procedure"], ["lesson", "A lesson"], ["decision", "A decision"]] as const).filter(([v]) => v !== w.kind).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</Select></F>}
          <WorkForm people={people} edit={row} trigger={<Button size="sm" variant="ghost">Edit</Button>} />
          <Dialog title="Delete this?" description={w.title} trigger={<Button size="sm" variant="ghost" aria-label={`Delete ${w.title}`}><Trash2 /></Button>}><div className="flex justify-end"><Button variant="danger" disabled={pending} onClick={() => run(() => removeWork(w.id))}>Delete</Button></div></Dialog></div>}
      </div>}
    </li>
  );
}

type Row = Parameters<typeof saveWork>[0];
export function WorkForm({ people, edit, parent, section, level = "managers", start = false, trigger, wide = false }: { people: Person[]; edit?: Row; parent?: string; section?: string; level?: "managers" | "founder"; start?: boolean; trigger?: React.ReactNode; wide?: boolean }) {
  const { pending, run } = useRun();
  const blank: Row = { kind: parent && section !== undefined ? "step" : "task", title: "", detail: "", owner_id: null, due_on: null, parent_id: parent ?? null, section: section ?? "", level };
  const [open, setOpen] = useState(start), [v, set] = useState<Row>(edit ?? blank);
  return (
    <Dialog open={open} onOpenChange={setOpen} title={edit ? "Edit" : "New task"} trigger={trigger ?? <Button><Plus /> New task</Button>}>
      <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); run(() => saveWork(v), () => { setOpen(false); if (!edit) set(blank); }); }}>
        <F id="w-title" label="What needs doing"><Input id="w-title" required value={v.title} onChange={(e) => set({ ...v, title: e.target.value })} /></F>
        <F id="w-detail" label="Details"><Textarea id="w-detail" rows={3} value={v.detail} onChange={(e) => set({ ...v, detail: e.target.value })} /></F>
        <div className="grid grid-cols-2 gap-3"><F id="w-owner" label="Who"><Select id="w-owner" value={v.owner_id ?? ""} onChange={(e) => set({ ...v, owner_id: e.target.value || null })}><option value="">Decide later</option>{people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</Select></F>
          <F id="w-due" label="Due"><Input id="w-due" type="date" value={v.due_on ?? ""} onChange={(e) => set({ ...v, due_on: e.target.value || null })} /></F></div>
        {(v.kind === "step" || edit) && <div className="flex flex-wrap gap-4 text-[14px]"><label className="flex items-center gap-2"><input type="checkbox" checked={!!v.critical} onChange={(e) => set({ ...v, critical: e.target.checked })} /> Must do</label><label className="flex items-center gap-2"><input type="checkbox" checked={!!v.needs_approval} onChange={(e) => set({ ...v, needs_approval: e.target.checked })} /> Needs approval</label></div>}
        {wide && !edit && <label className="flex items-center gap-2 text-[14px]"><input type="checkbox" checked={!!v.everywhere} onChange={(e) => set({ ...v, everywhere: e.target.checked })} /> For the whole company, not one location</label>}
        <div className="flex justify-end"><Button type="submit" disabled={pending}>{edit ? "Save" : "Add"}</Button></div>
      </form>
    </Dialog>
  );
}

const CAPTURE = [["idea", "Idea"], ["task", "Task"], ["decision", "Decision"], ["project", "Project"], ["question", "Research"], ["note", "Meeting note"]] as const;
/** The founder's capture box: type, press Enter, sort it later. */
export function Capture({ start = false }: { start?: boolean }) {
  const { pending, run } = useRun();
  const [title, setTitle] = useState(""), [kind, setKind] = useState<(typeof CAPTURE)[number][0]>("idea"), [detail, setDetail] = useState("");
  return (
    <form className="space-y-3 rounded-xl border p-4" onSubmit={(e) => { e.preventDefault(); run(() => saveWork({ kind, title, detail, level: "founder" }), () => { setTitle(""); setDetail(""); }); }}>
      {/* eslint-disable-next-line jsx-a11y/no-autofocus */}
      <Input aria-label="Capture something" autoFocus={start} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="What’s on your mind?" className="h-12 text-[16px]" />
      {title && <Textarea aria-label="Details" rows={2} value={detail} onChange={(e) => setDetail(e.target.value)} placeholder="Details (optional)" />}
      <div className="flex flex-wrap items-center justify-between gap-3"><div role="group" aria-label="What it is" className="flex flex-wrap gap-1.5">{CAPTURE.map(([k, l]) => <button key={k} type="button" aria-pressed={kind === k} onClick={() => setKind(k)} className={cn("h-9 rounded-lg px-3 text-[13.5px]", kind === k ? "bg-primary-soft font-medium text-primary" : "text-muted hover:text-foreground")}>{l}</button>)}</div><Button type="submit" disabled={pending || title.trim().length < 2}>Save</Button></div>
    </form>
  );
}

export function NewLaunch({ templates, locations, canAdd, start }: { templates: { id: string; title: string }[]; locations: { id: string; name: string }[]; canAdd: boolean; start: boolean }) {
  const { pending, run } = useRun();
  const [open, setOpen] = useState(start), [v, set] = useState({ template: templates[0]?.id ?? "", name: canAdd ? "" : locations[0]?.name ?? "", where: canAdd ? "new" : locations[0]?.id ?? "", start: "", timezone: "America/New_York" });
  return (
    <Dialog open={open} onOpenChange={setOpen} title="Launch a new location" trigger={<Button><Plus /> Launch new location</Button>}>
      {templates.length === 0 ? <p className="text-[14px]">Approve the launch plan first. It’s under <Link href="/library?kind=template" className="text-primary hover:underline">Launch plans</Link> in the library.</p> : (
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); run(() => startLaunch(v), () => setOpen(false)); }}>
          <F id="n-where" label="Location"><Select id="n-where" value={v.where} onChange={(e) => set({ ...v, where: e.target.value, name: locations.find((l) => l.id === e.target.value)?.name ?? "" })}>{canAdd && <option value="new">Add a new one</option>}{locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</Select></F>
          {v.where === "new" && <><F id="n-name" label="Town or market"><Input id="n-name" required value={v.name} onChange={(e) => set({ ...v, name: e.target.value })} placeholder="Raleigh" /></F><F id="n-tz" label="Time zone"><Select id="n-tz" value={v.timezone} onChange={(e) => set({ ...v, timezone: e.target.value })}><option value="America/New_York">Eastern</option><option value="America/Chicago">Central</option><option value="America/Denver">Mountain</option><option value="America/Los_Angeles">Pacific</option></Select></F></>}
          <F id="n-start" label="Work starts"><Input id="n-start" type="date" required value={v.start} onChange={(e) => set({ ...v, start: e.target.value })} /></F>
          {templates.length > 1 && <F id="n-t" label="Plan"><Select id="n-t" value={v.template} onChange={(e) => set({ ...v, template: e.target.value })}>{templates.map((t) => <option key={t.id} value={t.id}>{t.title}</option>)}</Select></F>}
          <p className="text-[13px] text-muted">You get your own copy of the plan. The master plan doesn’t change.</p>
          <div className="flex justify-end"><Button type="submit" disabled={pending}>{pending ? "Creating…" : "Create the launch"}</Button></div>
        </form>)}
    </Dialog>
  );
}
