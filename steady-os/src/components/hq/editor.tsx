"use client";
import Link from "next/link";
import { useRef, useState } from "react";
import { ArrowDown, ArrowUp, FileText, Plus, Trash2, Upload, X } from "lucide-react";
import { Input, Label, Select, Textarea } from "@/components/ui/basic";
import { Button } from "@/components/ui/button";
import { toast } from "@/components/ui/toast";
import { useRun } from "@/components/backoffice/use-run";
import { saveItem, search, startUpload } from "@/app/(app)/hq-actions";
import { ROLE_LABELS, ROLES, type Role } from "@/lib/auth/permissions";
import { DEPT_IDS, DEPTS, FILE_TYPES, fileType, hrefFor, KINDS, LEVELS, lines, MAX_FILE, size, SOURCES, type Content, type Data, type Kind, type LinkRef, type Quiz, type Step } from "@/lib/hq/types";
import { cn } from "@/lib/ui/cn";

type Named = { id: string; title: string };
type Props = {
  id?: string; slug?: string; base?: string; status?: string; initial: Content; names: Record<string, string>;
  can: { approve: boolean; managers: boolean; founder: boolean }; people: { id: string; name: string }[]; courses: Named[]; products: Named[]; place: string; local: boolean; users: number;
};
const F = ({ id, label, hint, children }: { id?: string; label: string; hint?: string; children: React.ReactNode }) => <div className="flex min-w-0 flex-col gap-1"><Label htmlFor={id}>{label}</Label>{children}{hint && <p className="text-[12.5px] text-muted">{hint}</p>}</div>;

const SINGLE: Partial<Record<Kind, [keyof Data, string, number][]>> = {
  sop: [["role", "Who does it", 1], ["when", "When to use it", 2]],
  answer: [["concern", "What they may be worried about", 2], ["say", "What to say", 4], ["ask", "Then ask", 2], ["next", "Next step", 2], ["avoid", "Don’t say", 2]],
  product: [["explain", "How to explain it to a customer", 3], ["best", "Use it for", 2], ["category", "Category", 1], ["supplier", "Supplier", 1], ["model", "Model number", 1], ["warranty", "Warranty", 2]],
  role: [["reports_to", "Reports to", 1], ["escalate", "When to escalate, and to whom", 2]],
  lesson: [["practice", "Practice or what they must show their manager", 3]],
};
const LISTS: Partial<Record<Kind, [keyof Data, string][]>> = {
  sop: [["resources", "What you need"], ["done", "It’s finished when"], ["mistakes", "Common mistakes"], ["exceptions", "Exceptions"]],
  answer: [["keywords", "Other ways they might say it"]],
  product: [["specs", "Specifications"], ["sizes", "Sizes"], ["limits", "Limits"], ["install", "What the install needs"], ["upkeep", "Maintenance"], ["issues", "Common install problems"]],
  role: [["duties", "Responsible for"], ["recurring", "Every day, week and month"], ["decides", "Can decide without asking"], ["measures", "How success is measured"]],
};

export function Editor({ id, slug, base, status, initial, names, can, people, courses, products, place, local, users }: Props) {
  const { pending, run } = useRun();
  const [c, setC] = useState<Content>(initial), [labels, setLabels] = useState(names);
  const [more, setMore] = useState(false), [course, setCourse] = useState(""), [note, setNote] = useState(""), [ack, setAck] = useState(false), [here, setHere] = useState(local);
  const set = (v: Partial<Content>) => setC((x) => ({ ...x, ...v })), d = c.data ?? {}, data = (v: Data) => set({ data: { ...d, ...v } });
  const live = status === "approved" || status === "archived", k = c.kind, hasFile = ["file", "video", "link"].includes(k);
  // Lists stay as typed text while editing, so a blank line isn't lost under the cursor.
  const [text, setText] = useState<Record<string, string>>(() => Object.fromEntries((Object.values(LISTS).flat() as [keyof Data, string][]).map(([f]) => [f, ((initial.data?.[f] as string[]) ?? []).join("\n")])));

  const save = (mode: "draft" | "submit" | "publish") => {
    const listed = Object.fromEntries((LISTS[k] ?? []).map(([f]) => [f, lines(text[f] ?? "")]).filter(([, v]) => v.length));
    const clean = Object.fromEntries(Object.entries({ ...d, ...Object.fromEntries((LISTS[k] ?? []).map(([f]) => [f, undefined])), ...listed }).filter(([, v]) => v !== undefined && v !== "" && !(Array.isArray(v) && !v.length))) as Data;
    if (clean.steps) clean.steps = clean.steps.filter((s) => s.t.trim()).map((s) => ({ t: s.t, ...(s.how?.trim() && { how: s.how }), ...(s.decide?.trim() && { decide: s.decide }) }));
    if (clean.quiz) clean.quiz = clean.quiz.map((q) => ({ ...q, o: q.o.filter((o) => o.trim()), a: q.a ?? 0 }));
    run(() => saveItem({ id, base, local: here, mode, note, ack, course: course || undefined, content: { ...c, data: clean } }));
  };

  return (
    <div className="space-y-6">
      {(hasFile || c.file_name || k === "lesson") && <Uploader c={c} set={(v) => set({ ...v, title: c.title || v.file_name?.replace(/\.[^.]+$/, "").replace(/[-_]+/g, " ") || "", kind: k === "lesson" ? k : v.file_name && /video/.test(fileType(v.file_name) ?? "") ? "video" : k === "link" || k === "video" ? "file" : k })} />}
      {(hasFile || k === "lesson") && <F id="e-url" label={k === "lesson" ? "Video link (optional)" : "Or paste a link"} hint="YouTube, Loom, Vimeo and Google Drive play right on the page. Drive files stay in Drive."><Input id="e-url" type="url" value={c.source_url ?? ""} onChange={(e) => set({ source_url: e.target.value || null, ...(k === "file" && !c.file_name && e.target.value ? { kind: /youtu|loom|vimeo/.test(e.target.value) ? "video" : "link" } : {}) })} placeholder="https://" /></F>}
      <F id="e-title" label={k === "answer" ? "What the customer says" : "Title"}><Input id="e-title" required value={c.title} onChange={(e) => set({ title: e.target.value })} className="h-11 text-[16px]" /></F>
      <div className="grid gap-4 sm:grid-cols-2">
        <F id="e-kind" label="Type"><Select id="e-kind" value={k} disabled={!!id && ["course", "template"].includes(k)} onChange={(e) => set({ kind: e.target.value as Kind })}>{(Object.keys(KINDS) as Kind[]).filter((x) => x !== "template" || k === "template").map((x) => <option key={x} value={x}>{KINDS[x].label}</option>)}</Select></F>
        <F id="e-dept" label="Department"><Select id="e-dept" value={c.department} onChange={(e) => set({ department: e.target.value as never })}>{DEPT_IDS.map((x) => <option key={x} value={x}>{DEPTS[x]}</option>)}</Select></F>
      </div>
      <Audience c={c} set={set} can={can} people={people} />
      {courses.length > 0 && ["lesson", "video", "file", "link", "sop", "guide"].includes(k) && <F id="e-course" label="Add to a course (optional)"><Select id="e-course" value={course} onChange={(e) => setCourse(e.target.value)}><option value="">None</option>{courses.map((x) => <option key={x.id} value={x.id}>{x.title}</option>)}</Select></F>}

      {hasFile && products.length > 0 && <fieldset><legend className="mb-1.5 text-[13px] font-medium">Which equipment is it about? (optional)</legend><div className="flex flex-wrap gap-1.5">{products.map((p) => { const on = d.products?.includes(p.id); return <button type="button" key={p.id} aria-pressed={!!on} onClick={() => data({ products: on ? d.products!.filter((x) => x !== p.id) : [...(d.products ?? []), p.id] })} className={cn("h-9 rounded-lg border px-3 text-[13px]", on ? "border-primary bg-primary-soft font-medium text-primary" : "text-muted hover:text-foreground")}>{p.title}</button>; })}</div></fieldset>}
      {hasFile && <F id="e-category" label="Category (optional)"><Input id="e-category" list="e-cats" value={d.category ?? ""} onChange={(e) => data({ category: e.target.value })} /><datalist id="e-cats">{["Manuals", "Brochures", "Installation", "Valve programming", "Field forms", "Scripts", "Recorded calls"].map((x) => <option key={x} value={x} />)}</datalist></F>}

      {(SINGLE[k] ?? []).map(([f, label, rows]) => <F key={f} id={`e-${f}`} label={label}>{rows === 1 ? <Input id={`e-${f}`} value={(d[f] as string) ?? ""} onChange={(e) => data({ [f]: e.target.value })} /> : <Textarea id={`e-${f}`} rows={rows} value={(d[f] as string) ?? ""} onChange={(e) => data({ [f]: e.target.value })} />}</F>)}
      {k === "sop" && <StepsEditor steps={d.steps ?? []} set={(steps) => data({ steps })} />}
      {LISTS[k] && <div className="grid gap-4 sm:grid-cols-2">{LISTS[k]!.map(([f, label]) => <F key={f} id={`e-${f}`} label={label}><Textarea id={`e-${f}`} rows={3} value={text[f] ?? ""} onChange={(e) => setText({ ...text, [f]: e.target.value })} placeholder="One per line" /></F>)}</div>}
      {k === "sop" && <F id="e-escalate" label="When to escalate, and to whom"><Textarea id="e-escalate" rows={2} value={d.escalate ?? ""} onChange={(e) => data({ escalate: e.target.value })} /></F>}
      {k !== "answer" && k !== "course" && k !== "template" && <F id="e-body" label={["sop", "product", "role", "file", "video", "link"].includes(k) ? "Notes (optional)" : "Text"} hint="## makes a heading, - makes a list, **word** makes it bold."><Textarea id="e-body" rows={["guide", "policy", "lesson", "script", "news"].includes(k) ? 12 : 4} value={c.body ?? ""} onChange={(e) => set({ body: e.target.value })} /></F>}
      {k === "course" && <CourseEditor links={c.links ?? []} set={(links) => set({ links })} labels={labels} name={(i, t) => setLabels({ ...labels, [i]: t })} />}
      {k === "course" && <RolePick label="Required for" roles={d.required_for ?? []} set={(required_for) => data({ required_for })} />}
      {k === "lesson" && <><QuizEditor quiz={d.quiz ?? []} set={(quiz) => data({ quiz })} />
        <div className="grid gap-4 sm:grid-cols-3"><F id="e-min" label="Minutes"><Input id="e-min" type="number" min={1} value={d.minutes ?? ""} onChange={(e) => data({ minutes: Number(e.target.value) || undefined })} /></F>
          <F id="e-valid" label="Repeat every (days)"><Input id="e-valid" type="number" min={1} value={d.valid_days ?? ""} onChange={(e) => data({ valid_days: Number(e.target.value) || undefined })} placeholder="Never" /></F>
          <label className="flex items-center gap-2 self-end pb-2.5 text-[14px]"><input type="checkbox" className="size-4" checked={!!d.practical} onChange={(e) => data({ practical: e.target.checked || undefined })} /> A manager must watch and sign off</label></div></>}
      {k === "template" && <p className="text-[14px] text-muted">The launch steps are kept as they are. To change one launch, edit its own checklist.</p>}

      <div className="border-t pt-4">
        <button type="button" onClick={() => setMore(!more)} aria-expanded={more} className="text-[14px] font-medium text-primary hover:underline">{more ? "Fewer options" : "More options"}</button>
        {more && <div className="mt-4 space-y-4">
          <F id="e-sum" label="One-line summary"><Input id="e-sum" value={c.summary ?? ""} onChange={(e) => set({ summary: e.target.value })} /></F>
          {k !== "course" && <Related links={(c.links ?? []).filter((l) => l.rel !== "lesson")} set={(links) => set({ links })} labels={labels} name={(i, t) => setLabels({ ...labels, [i]: t })} />}
          <div className="grid gap-4 sm:grid-cols-2">
            <F id="e-owner" label="Who keeps it up to date"><Select id="e-owner" value={c.owner_id ?? ""} onChange={(e) => set({ owner_id: e.target.value || null })}><option value="">Nobody yet</option>{people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</Select></F>
            <F id="e-rev" label="Check it again"><Select id="e-rev" value={c.review_days ?? ""} onChange={(e) => set({ review_days: Number(e.target.value) || null })}><option value="">Never</option><option value="90">Every 3 months</option><option value="180">Every 6 months</option><option value="365">Every year</option></Select></F>
            <F id="e-src" label="Where it comes from"><Select id="e-src" value={c.source_kind} onChange={(e) => set({ source_kind: e.target.value as never })}>{Object.entries(SOURCES).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</Select></F>
            {!hasFile && k !== "lesson" && <F id="e-srcurl" label="Link to the source"><Input id="e-srcurl" type="url" value={c.source_url ?? ""} onChange={(e) => set({ source_url: e.target.value || null })} /></F>}
            <F id="e-tags" label="Extra search words"><Input id="e-tags" defaultValue={(c.tags ?? []).join(", ")} onChange={(e) => set({ tags: e.target.value.split(",").map((x) => x.trim()).filter(Boolean) })} placeholder="Separate with commas" /></F>
          </div>
          {!hasFile && !c.file_name && k !== "lesson" && <Uploader c={c} set={set} />}
          {!id && !base && <label className="flex items-center gap-2 text-[14px]"><input type="checkbox" className="size-4" checked={here} onChange={(e) => setHere(e.target.checked)} /> Only for {place}</label>}
          <label className="flex items-center gap-2 text-[14px]"><input type="checkbox" className="size-4" checked={!!c.requires_ack} onChange={(e) => set({ requires_ack: e.target.checked })} /> Everyone it’s for must confirm they read it</label>
        </div>}
      </div>
      <div className="sticky bottom-[84px] z-10 -mx-4 space-y-3 border-t bg-background/95 px-4 py-3 backdrop-blur md:bottom-0">
        {live && <div className="flex flex-wrap items-center gap-3"><Input aria-label="What changed" value={note} onChange={(e) => setNote(e.target.value)} placeholder="What changed? (optional)" className="min-w-48 flex-1" />{c.requires_ack && <label className="flex items-center gap-2 text-[14px]"><input type="checkbox" className="size-4" checked={ack} onChange={(e) => setAck(e.target.checked)} /> Ask everyone to read it again</label>}</div>}
        {users > 0 && live && <p className="text-[13px] text-muted">{users} other {users === 1 ? "document uses" : "documents use"} this. They’ll show under Review as “may need updating”.</p>}
        <div className="flex flex-wrap items-center justify-end gap-2">
          <Button asChild variant="ghost"><Link href={slug ? hrefFor({ kind: initial.kind, slug }) : "/library"}>Cancel</Link></Button>
          {!live && <Button variant="secondary" disabled={pending || !c.title} onClick={() => save("draft")}>Save draft</Button>}
          {can.approve || (here && can.managers) ? <Button disabled={pending || !c.title} onClick={() => save("publish")}>{pending ? "Saving…" : "Publish"}</Button> : <Button disabled={pending || !c.title} onClick={() => save("submit")}>{pending ? "Sending…" : "Send for approval"}</Button>}
        </div>
      </div>
    </div>
  );
}

function RolePick({ label, roles, set }: { label: string; roles: Role[]; set: (r: Role[]) => void }) {
  return <fieldset><legend className="mb-1.5 text-[13px] font-medium">{label}</legend><div className="flex flex-wrap gap-1.5">{ROLES.map((r) => { const on = roles.includes(r); return <button type="button" key={r} aria-pressed={on} onClick={() => set(on ? roles.filter((x) => x !== r) : [...roles, r])} className={cn("h-9 rounded-lg border px-3 text-[13px]", on ? "border-primary bg-primary-soft font-medium text-primary" : "text-muted hover:text-foreground")}>{ROLE_LABELS[r]}</button>; })}</div></fieldset>;
}
function Audience({ c, set, can, people }: { c: Content; set: (v: Partial<Content>) => void; can: Props["can"]; people: Props["people"] }) {
  const level = c.level ?? "team", some = !!c.audience?.length, [pick, setPick] = useState(some);
  const value = level !== "team" ? level : pick ? "roles" : "all";
  return (
    <div className="space-y-3">
      <F id="e-who" label="Who can see it"><Select id="e-who" value={value} onChange={(e) => { const v = e.target.value; setPick(v === "roles"); set({ level: v === "managers" || v === "founder" ? v : "team", audience: v === "roles" ? c.audience : [], shared_with: v === "founder" ? c.shared_with : [] }); }}>
        <option value="all">Every employee (not subcontractors)</option><option value="roles">Only certain roles</option>{can.managers && <option value="managers">{LEVELS.managers}</option>}{can.founder && <option value="founder">{LEVELS.founder}</option>}</Select></F>
      {value === "roles" && <RolePick label="Choose the roles" roles={c.audience ?? []} set={(audience) => set({ audience })} />}
      {value === "founder" && people.length > 0 && <fieldset><legend className="mb-1.5 text-[13px] font-medium">Also let in</legend><div className="flex flex-wrap gap-1.5">{people.map((p) => { const on = c.shared_with?.includes(p.id); return <button type="button" key={p.id} aria-pressed={!!on} onClick={() => set({ shared_with: on ? c.shared_with!.filter((x) => x !== p.id) : [...(c.shared_with ?? []), p.id] })} className={cn("h-9 rounded-lg border px-3 text-[13px]", on ? "border-primary bg-primary-soft font-medium text-primary" : "text-muted")}>{p.name}</button>; })}</div></fieldset>}
    </div>
  );
}

const hex = async (f: File) => [...new Uint8Array(await crypto.subtle.digest("SHA-256", await f.arrayBuffer()))].map((b) => b.toString(16).padStart(2, "0")).join("");
function Uploader({ c, set }: { c: Content; set: (v: Partial<Content>) => void }) {
  const [state, setState] = useState<"idle" | "busy">("idle"), [over, setOver] = useState(false), [same, setSame] = useState<{ title: string; href: string } | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const take = async (f?: File) => {
    if (!f) return;
    if (f.size > MAX_FILE) return toast("Files can be up to 50 MB. For a longer video, paste a YouTube, Loom or Drive link.", "error");
    setState("busy"); setSame(null);
    try {
      const file_hash = await hex(f), t = await startUpload(f.name, f.size, file_hash);
      if (!t.ok) return toast(t.error, "error");
      setSame(t.same);
      const form = new FormData(); form.append("cacheControl", "3600"); form.append("", f);
      const r = await fetch(t.url, { method: "PUT", body: form });
      if (!r.ok) return toast("The upload didn’t finish. Try again.", "error");
      set({ file_path: t.path, file_name: f.name, file_type: fileType(f.name), file_size: f.size, file_hash });
    } catch { toast("The upload didn’t finish. Check your connection and try again.", "error"); } finally { setState("idle"); }
  };
  return (
    <div>
      <div onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)} onDrop={(e) => { e.preventDefault(); setOver(false); void take(e.dataTransfer.files[0]); }}
        className={cn("flex flex-col items-center gap-2 rounded-xl border border-dashed px-4 py-7 text-center", over && "border-primary bg-primary-soft")}>
        {c.file_name ? <p className="flex items-center gap-2 text-[14px] font-medium"><FileText className="size-4 text-primary" /> {c.file_name} <span className="font-normal text-muted">{size(c.file_size ?? null)}</span><button type="button" aria-label="Remove the file" onClick={() => set({ file_path: null, file_name: null, file_type: null, file_size: null, file_hash: null })} className="rounded p-1 text-muted hover:text-foreground"><X className="size-4" /></button></p> : <p className="text-[14px] text-muted">Drop a file here</p>}
        <Button type="button" variant="secondary" size="sm" disabled={state === "busy"} onClick={() => input.current?.click()}><Upload /> {state === "busy" ? "Uploading…" : c.file_name ? "Replace it" : "Choose a file"}</Button>
        <input ref={input} type="file" className="sr-only" tabIndex={-1} aria-label="File" accept={Object.keys(FILE_TYPES).map((x) => `.${x}`).join(",")} onChange={(e) => { void take(e.target.files?.[0]); e.target.value = ""; }} />
      </div>
      {same && <p role="alert" className="mt-2 text-[13.5px] text-warning">The same file is already here: <Link href={same.href} className="underline">{same.title}</Link>. Link to that one so there’s only one to keep up to date.</p>}
    </div>
  );
}

const move = <T,>(a: T[], i: number, by: number) => { const n = [...a], [x] = n.splice(i, 1); n.splice(i + by, 0, x); return n; };
const Tools = ({ i, n, on, label }: { i: number; n: number; on: (v: "up" | "down" | "remove") => void; label: string }) => (
  <div className="flex shrink-0">{([["up", ArrowUp, i === 0], ["down", ArrowDown, i === n - 1], ["remove", Trash2, false]] as const).map(([v, I, off]) => <button key={v} type="button" disabled={off} aria-label={`${v === "remove" ? "Remove" : `Move ${v}`} ${label}`} onClick={() => on(v)} className="grid size-9 place-items-center rounded-lg text-muted hover:bg-surface-muted hover:text-foreground disabled:opacity-30"><I className="size-4" /></button>)}</div>);

function StepsEditor({ steps, set }: { steps: Step[]; set: (s: Step[]) => void }) {
  const edit = (i: number, v: Partial<Step>) => set(steps.map((s, k) => (k === i ? { ...s, ...v } : s)));
  return (
    <fieldset><legend className="mb-1.5 text-[13px] font-medium">Steps</legend>
      <ol className="space-y-2">{steps.map((s, i) => (
        <li key={i} className="space-y-2 rounded-xl border p-3"><div className="flex items-center gap-2"><span className="tabular w-5 text-center text-[13px] text-muted">{i + 1}</span><Input aria-label={`Step ${i + 1}`} value={s.t} onChange={(e) => edit(i, { t: e.target.value })} placeholder="What to do" /><Tools i={i} n={steps.length} label={`step ${i + 1}`} on={(v) => set(v === "remove" ? steps.filter((_, k) => k !== i) : move(steps, i, v === "up" ? -1 : 1))} /></div>
          <div className="grid gap-2 pl-7 sm:grid-cols-2"><Textarea aria-label={`How to do step ${i + 1}`} rows={2} value={s.how ?? ""} onChange={(e) => edit(i, { how: e.target.value })} placeholder="How (full procedure only)" /><Textarea aria-label={`Decision at step ${i + 1}`} rows={2} value={s.decide ?? ""} onChange={(e) => edit(i, { decide: e.target.value })} placeholder="If something is different, then…" /></div></li>))}</ol>
      <Button type="button" variant="secondary" size="sm" className="mt-2" onClick={() => set([...steps, { t: "" }])}><Plus /> Add a step</Button></fieldset>
  );
}
function QuizEditor({ quiz, set }: { quiz: Quiz[]; set: (q: Quiz[]) => void }) {
  const edit = (i: number, v: Partial<Quiz>) => set(quiz.map((q, k) => (k === i ? { ...q, ...v } : q)));
  return (
    <fieldset><legend className="mb-1.5 text-[13px] font-medium">Questions</legend>
      <ol className="space-y-2">{quiz.map((q, i) => (
        <li key={i} className="space-y-2 rounded-xl border p-3"><div className="flex items-center gap-2"><Input aria-label={`Question ${i + 1}`} value={q.q} onChange={(e) => edit(i, { q: e.target.value })} placeholder="Question" /><Tools i={i} n={quiz.length} label={`question ${i + 1}`} on={(v) => set(v === "remove" ? quiz.filter((_, k) => k !== i) : move(quiz, i, v === "up" ? -1 : 1))} /></div>
          {q.o.map((o, j) => <div key={j} className="flex items-center gap-2 pl-2"><input type="radio" name={`right-${i}`} aria-label={`Answer ${j + 1} is right`} checked={(q.a ?? 0) === j} onChange={() => edit(i, { a: j })} className="size-4" /><Input aria-label={`Question ${i + 1}, answer ${j + 1}`} value={o} onChange={(e) => edit(i, { o: q.o.map((x, k) => (k === j ? e.target.value : x)) })} placeholder={`Answer ${j + 1}`} className="h-9" /></div>)}
          <p className="pl-2 text-[12.5px] text-muted">The marked answer is the right one.</p></li>))}</ol>
      <Button type="button" variant="secondary" size="sm" className="mt-2" onClick={() => set([...quiz, { q: "", o: ["", "", ""], a: 0 }])}><Plus /> Add a question</Button></fieldset>
  );
}

function Finder({ label, onPick, kinds }: { label: string; onPick: (h: { id: string; title: string }) => void; kinds?: Kind[] }) {
  const [q, setQ] = useState(""), [hits, setHits] = useState<{ id: string; title: string; kind: Kind }[]>([]), seq = useRef(0);
  const look = async (v: string) => { setQ(v); const n = ++seq.current; if (v.trim().length < 2) return setHits([]); const r = await search(v, kinds); if (n === seq.current) setHits(r); };
  return (
    <div><Input aria-label={label} value={q} onChange={(e) => void look(e.target.value)} placeholder={label} />
      {hits.length > 0 && <ul className="mt-1 max-h-56 divide-y overflow-y-auto rounded-lg border">{hits.map((h) => <li key={h.id}><button type="button" onClick={() => { onPick(h); setQ(""); setHits([]); }} className="flex min-h-10 w-full items-center justify-between gap-3 px-3 text-left text-[14px] hover:bg-surface-muted"><span className="truncate">{h.title}</span><span className="shrink-0 text-[12.5px] text-muted">{KINDS[h.kind].label}</span></button></li>)}</ul>}</div>
  );
}
type LinkProps = { links: LinkRef[]; set: (l: LinkRef[]) => void; labels: Record<string, string>; name: (id: string, title: string) => void };
function Related({ links, set, labels, name }: LinkProps) {
  return (
    <fieldset><legend className="mb-1.5 text-[13px] font-medium">Related documents</legend>
      {links.length > 0 && <ul className="mb-2 flex flex-wrap gap-1.5">{links.map((l) => <li key={l.to} className="flex h-9 items-center gap-1 rounded-lg border pl-3 text-[13px]">{labels[l.to] ?? "Document"}<button type="button" aria-label={`Remove ${labels[l.to] ?? "document"}`} onClick={() => set(links.filter((x) => x.to !== l.to))} className="grid size-9 place-items-center text-muted hover:text-foreground"><X className="size-3.5" /></button></li>)}</ul>}
      <Finder label="Find a document to link" onPick={(h) => { if (!links.some((l) => l.to === h.id)) { name(h.id, h.title); set([...links, { to: h.id, rel: "related" }]); } }} /></fieldset>
  );
}
function CourseEditor({ links, set, labels, name }: LinkProps) {
  const edit = (i: number, section: string) => set(links.map((l, k) => (k === i ? { ...l, section } : l)));
  return (
    <fieldset><legend className="mb-1.5 text-[13px] font-medium">Lessons, in order</legend>
      <ol className="mb-2 divide-y rounded-xl border">{links.map((l, i) => <li key={l.to} className="flex flex-wrap items-center gap-2 px-3 py-1.5"><span className="min-w-0 flex-1 basis-40 truncate text-[14px]">{labels[l.to] ?? "Lesson"}</span><Input aria-label={`Module for ${labels[l.to]}`} value={l.section ?? ""} onChange={(e) => edit(i, e.target.value)} placeholder="Module" className="h-9 w-40" /><Tools i={i} n={links.length} label={labels[l.to] ?? "lesson"} on={(v) => set(v === "remove" ? links.filter((_, k) => k !== i) : move(links, i, v === "up" ? -1 : 1))} /></li>)}</ol>
      <Finder label="Find a lesson, video, file or procedure to add" onPick={(h) => { if (!links.some((l) => l.to === h.id)) { name(h.id, h.title); set([...links, { to: h.id, rel: "lesson", section: links.at(-1)?.section ?? "" }]); } }} /></fieldset>
  );
}
