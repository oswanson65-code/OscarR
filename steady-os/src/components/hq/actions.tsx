"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Bookmark, Check, CircleHelp } from "lucide-react";
import { Badge, Input, Label, Select, Textarea } from "@/components/ui/basic";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { toast } from "@/components/ui/toast";
import { useRun } from "@/components/backoffice/use-run";
import { acknowledge, answerQuestion, assign, complete, decide, keep, loadStarter, saveWork, setStatus, signoff, unassign } from "@/app/(app)/hq-actions";
import type { Quiz, Step } from "@/lib/hq/types";
import { cn } from "@/lib/ui/cn";

export function StarterButton({ again = false }: { again?: boolean }) {
  const { pending, run } = useRun();
  return <Button variant={again ? "secondary" : "primary"} disabled={pending} onClick={() => run(loadStarter)}>{pending ? "Adding…" : again ? "Get new starter documents" : "Add the starter library"}</Button>;
}
export function SaveButton({ id, saved }: { id: string; saved: boolean }) {
  const { pending, run } = useRun();
  return <Button variant="secondary" disabled={pending} aria-pressed={saved} onClick={() => run(() => keep(id, { saved: !saved }))}><Bookmark className={cn(saved && "fill-primary text-primary")} /> {saved ? "Saved" : "Save"}</Button>;
}
export function AckBar({ id, again }: { id: string; again: boolean }) {
  const { pending, run } = useRun();
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-primary/30 bg-primary-soft px-4 py-3">
      <p className="text-[14px]">{again ? "This changed since you last confirmed it." : "Everyone this is for needs to read it."}</p>
      <Button disabled={pending} onClick={() => run(() => acknowledge(id))}><Check /> I’ve read and understood this</Button>
    </div>
  );
}
export function NoteBox({ id, note }: { id: string; note: string }) {
  const { pending, run } = useRun();
  const [v, set] = useState(note);
  return (
    <div className="space-y-2"><Label htmlFor="my-note">My notes</Label><Textarea id="my-note" rows={3} value={v} onChange={(e) => set(e.target.value)} placeholder="Only you can see these" />
      {v !== note && <Button size="sm" variant="secondary" disabled={pending} onClick={() => run(() => keep(id, { note: v }))}>Save note</Button>}</div>
  );
}

/** A procedure, short or complete. Ticks are only for keeping your place, so they aren't saved. */
export function Steps({ steps }: { steps: Step[] }) {
  const [full, setFull] = useState(false), [done, setDone] = useState<Set<number>>(new Set());
  return (
    <div>
      <div className="mb-3 flex items-center justify-between gap-3">
        <div role="group" aria-label="How much detail" className="inline-flex rounded-lg border p-0.5">{([["Quick checklist", false], ["Full procedure", true]] as const).map(([l, f]) => (
          <button key={l} aria-pressed={full === f} onClick={() => setFull(f)} className={cn("h-9 rounded-md px-3 text-[13.5px] font-medium", full === f ? "bg-primary-soft text-primary" : "text-muted hover:text-foreground")}>{l}</button>))}</div>
        <span className="text-[13px] text-muted">{done.size} of {steps.length}{done.size > 0 && <button className="ml-3 text-primary hover:underline" onClick={() => setDone(new Set())}>Clear</button>}</span>
      </div>
      <ol className="divide-y border-y">{steps.map((s, i) => (
        <li key={i}><label className="flex cursor-pointer gap-3 py-3">
          <input type="checkbox" checked={done.has(i)} onChange={() => setDone((d) => { const n = new Set(d); if (!n.delete(i)) n.add(i); return n; })} className="mt-0.5 size-5 shrink-0 accent-[var(--primary)]" />
          <span className="min-w-0"><span className={cn("block text-[15px]", full && "font-medium", done.has(i) && "text-muted line-through")}>{s.t}</span>
            {full && s.how && <span className="mt-1 block whitespace-pre-wrap text-[14px] text-muted">{s.how}</span>}
            {s.decide && <span className="mt-1.5 block border-l-2 border-warning pl-3 text-[14px]">{s.decide}</span>}</span>
        </label></li>))}</ol>
    </div>
  );
}

/** A lesson's questions, or a single button when there are none. The server marks the answers. */
export function Finish({ id, quiz, passed, practical, signedOff, next }: { id: string; quiz: Quiz[]; passed: boolean; practical: boolean; signedOff: boolean; next: { href: string; label: string } | null }) {
  const router = useRouter();
  const [picks, setPicks] = useState<number[]>(quiz.map(() => -1)), [wrong, setWrong] = useState<number[] | null>(null), [ok, setOk] = useState(passed), [pending, start] = useTransition();
  const send = () => start(async () => {
    const r = await complete(id, quiz.length ? picks : null);
    if (!r.ok) return toast(r.error, "error");
    setWrong(r.wrong); if (r.passed) setOk(true);
    toast(r.passed ? (r.score === null ? "Done" : `Passed with ${r.score}%`) : `${r.score}%. Look at the marked ones and try again.`, r.passed ? "success" : "error");
    router.refresh();
  });
  return (
    <div className="space-y-5">
      {quiz.map((q, i) => (
        <fieldset key={i}><legend className="mb-2 text-[15px] font-medium">{q.q}</legend>
          <div className="space-y-1.5">{q.o.map((o, j) => (
            <label key={j} className={cn("flex min-h-11 cursor-pointer items-center gap-3 rounded-lg border px-3 py-2 text-[14.5px] has-[:checked]:border-primary has-[:checked]:bg-primary-soft", wrong?.includes(i) && picks[i] === j && "border-danger has-[:checked]:border-danger has-[:checked]:bg-danger/5")}>
              <input type="radio" name={`q${i}`} checked={picks[i] === j} onChange={() => { setPicks((p) => p.map((x, k) => (k === i ? j : x))); setWrong((w) => w && w.filter((x) => x !== i)); }} className="size-4 accent-[var(--primary)]" />{o}</label>))}</div>
          {wrong && <p className={cn("mt-1.5 text-[13px]", wrong.includes(i) ? "text-danger" : "text-success")}>{wrong.includes(i) ? "Not quite. Read that part again." : "Right"}</p>}
        </fieldset>))}
      <div className="flex flex-wrap items-center gap-3">
        {!(ok && !quiz.length) && <Button variant={ok ? "secondary" : "primary"} disabled={pending || picks.includes(-1)} onClick={send}>{quiz.length ? (ok ? "Check again" : "Check my answers") : "Mark as done"}</Button>}
        {ok && <Badge tone="success">{practical && !signedOff ? "Quiz passed" : "Done"}</Badge>}
        {ok && next && <Button asChild><Link href={next.href}>{next.label}</Link></Button>}
      </div>
      {ok && practical && !signedOff && <p className="text-[14px] text-muted">Next, show your manager you can do it. The lesson counts once they sign it off.</p>}
    </div>
  );
}

/** For whoever can approve: what to do with this document. */
export function StatusButtons({ id, status }: { id: string; status: string }) {
  const { pending, run } = useRun();
  const to = (s: "approved" | "draft" | "archived" | "checked") => ({ size: "sm" as const, disabled: pending, onClick: () => run(() => setStatus([id], s)) });
  return (
    <div className="flex flex-wrap gap-2">
      {status !== "approved" && status !== "archived" && <Button {...to("approved")}><Check /> Approve</Button>}
      {status === "review" && <Button {...to("draft")} variant="secondary">Back to draft</Button>}
      {status === "approved" && <Button {...to("checked")} variant="secondary">Still correct</Button>}
      {status === "archived" ? <Button {...to("draft")} variant="secondary">Restore as draft</Button> : <Button {...to("archived")} variant="ghost">Archive</Button>}
    </div>
  );
}
export function DecideButtons({ id }: { id: string }) {
  const { pending, run } = useRun();
  return <div className="flex gap-2"><Button size="sm" disabled={pending} onClick={() => run(() => decide(id, true))}>Publish</Button><Button size="sm" variant="secondary" disabled={pending} onClick={() => run(() => decide(id, false))}>Turn down</Button></div>;
}
/** Approving a pile at once, one department at a time. */
export function ApproveList({ groups }: { groups: { name: string; items: { id: string; title: string; detail: string; gap?: boolean; href: string }[] }[] }) {
  const { pending, run } = useRun();
  // Documents with something missing start unticked, so nobody approves a gap by accident.
  const [off, setOff] = useState<Set<string>>(() => new Set(groups.flatMap((g) => g.items.filter((i) => i.gap).map((i) => i.id))));
  return (
    <div className="space-y-2">{groups.map((g) => { const on = g.items.filter((i) => !off.has(i.id)); return (
      <details key={g.name} className="group rounded-xl border">
        <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-3 px-4 text-[14px] font-medium"><span>{g.name}</span><span className="tabular text-muted">{g.items.length}</span></summary>
        <ul className="divide-y border-t px-4">{g.items.map((i) => (
          <li key={i.id} className="flex items-center gap-3 py-2"><input type="checkbox" aria-label={`Include ${i.title}`} checked={!off.has(i.id)} onChange={() => setOff((s) => { const n = new Set(s); if (!n.delete(i.id)) n.add(i.id); return n; })} className="size-4 accent-[var(--primary)]" />
            <Link href={i.href} className="min-w-0 flex-1 hover:text-primary"><span className="flex items-center gap-2 text-[14px]">{i.title}{i.gap && <Badge tone="warning">Needs your input</Badge>}</span><span className="block truncate text-[12.5px] text-muted">{i.detail}</span></Link></li>))}</ul>
        <div className="flex items-center justify-between gap-3 border-t px-4 py-3"><p className="text-[13px] text-muted">Approving makes these the company’s own words. Read them first.</p><Button size="sm" disabled={pending || !on.length} onClick={() => run(() => setStatus(on.map((i) => i.id), "approved"))}>Approve {on.length}</Button></div>
      </details>); })}</div>
  );
}

export function AnswerForm({ id }: { id: string }) {
  const { pending, run } = useRun();
  const [v, set] = useState("");
  return <div className="mt-2 space-y-2"><Textarea aria-label="Your answer" rows={2} value={v} onChange={(e) => set(e.target.value)} placeholder="Write the answer. They’ll be told." /><Button size="sm" disabled={pending || v.trim().length < 2} onClick={() => run(() => answerQuestion(id, v), () => set(""))}>Send answer</Button></div>;
}
export function AskManagement({ question }: { question: string }) {
  const { pending, run } = useRun();
  const [v, set] = useState(question), [sent, setSent] = useState(false);
  if (sent) return <p role="status" className="flex items-center gap-2 text-[14px]"><Check className="size-4 text-success" /> Sent to management. The answer will show under My account.</p>;
  return (
    <div className="flex flex-col gap-2 sm:flex-row"><Input aria-label="Your question for management" value={v} onChange={(e) => set(e.target.value)} />
      <Button variant="secondary" disabled={pending || v.trim().length < 3} onClick={() => run(() => saveWork({ kind: "question", title: v }), () => setSent(true))}><CircleHelp /> Send to management</Button></div>
  );
}

export function SignoffButtons({ item, person, title, expects }: { item: string; person: string; title: string; expects?: string }) {
  const { pending, run } = useRun();
  const [open, setOpen] = useState(false), [note, setNote] = useState("");
  return (
    <Dialog open={open} onOpenChange={setOpen} title={`Sign off: ${title}`} description="Only sign off what you watched them do." trigger={<Button size="sm">Sign off</Button>}>
      {expects && <p className="mb-3 whitespace-pre-wrap rounded-lg bg-surface-muted p-3 text-[14px]">{expects}</p>}
      <Label htmlFor="so-note">What you saw</Label><Textarea id="so-note" rows={3} value={note} onChange={(e) => setNote(e.target.value)} />
      <div className="mt-4 flex justify-end gap-2"><Button variant="secondary" disabled={pending} onClick={() => run(() => signoff(item, person, false, note), () => setOpen(false))}>Needs more practice</Button><Button disabled={pending} onClick={() => run(() => signoff(item, person, true, note), () => setOpen(false))}>They can do it</Button></div>
    </Dialog>
  );
}
export function RedoButton({ item, person }: { item: string; person: string }) {
  const { pending, run } = useRun();
  return <Button size="sm" variant="ghost" disabled={pending} onClick={() => run(() => signoff(item, person, false, "Asked to do it again"))}>Ask to redo</Button>;
}
export function AssignForm({ items, item, people, roles, person, wide }: { items?: { id: string; title: string }[]; item?: string; people: { id: string; name: string }[]; roles: { id: string; name: string }[]; person?: string; wide: boolean }) {
  const { pending, run } = useRun();
  const [open, setOpen] = useState(false), [v, set] = useState({ item: item ?? items?.[0]?.id ?? "", to: person ?? "", due: "", everywhere: false });
  return (
    <Dialog open={open} onOpenChange={setOpen} title="Assign training" trigger={<Button variant="secondary">Assign training</Button>}>
      <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); run(() => assign({ ...v, due: v.due || null }), () => setOpen(false)); }}>
        {items && <div className="flex flex-col gap-1"><Label htmlFor="as-item">What</Label><Select id="as-item" value={v.item} onChange={(e) => set({ ...v, item: e.target.value })}>{items.map((i) => <option key={i.id} value={i.id}>{i.title}</option>)}</Select></div>}
        {!person && <div className="flex flex-col gap-1"><Label htmlFor="as-to">Who</Label><Select id="as-to" required value={v.to} onChange={(e) => set({ ...v, to: e.target.value })}><option value="">Choose</option><optgroup label="People">{people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</optgroup><optgroup label="Everyone with this role">{roles.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</optgroup></Select></div>}
        <div className="flex flex-col gap-1"><Label htmlFor="as-due">Due (optional)</Label><Input id="as-due" type="date" value={v.due} onChange={(e) => set({ ...v, due: e.target.value })} /></div>
        {wide && roles.some((r) => r.id === v.to) && <label className="flex items-center gap-2 text-[14px]"><input type="checkbox" checked={v.everywhere} onChange={(e) => set({ ...v, everywhere: e.target.checked })} /> At every location</label>}
        <div className="flex justify-end"><Button type="submit" disabled={pending || !v.item || !v.to}>Assign</Button></div>
      </form>
    </Dialog>
  );
}
export function Unassign({ id, label }: { id: string; label: string }) {
  const { pending, run } = useRun();
  return <Button size="sm" variant="ghost" disabled={pending} aria-label={`Remove ${label}`} onClick={() => run(() => unassign(id))}>Remove</Button>;
}
