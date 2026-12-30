"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { ArrowRight, Check, Clock, PhoneCall, PhoneMissed, Send, SkipForward, UserX, Voicemail } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input, Textarea } from "@/components/ui/basic";
import { report } from "@/components/ui/toast";
import { addNote, logContactAttempt, openConversation, sendReply, setLeadStatus, updateTask, type ActionResult } from "@/lib/server/mutations";

/** Runs one step, says how it went, and only moves on when it worked. */
function useStep() {
  const router = useRouter();
  const [pending, start] = useTransition();
  const step = (fn: () => Promise<ActionResult>, to: string) => start(async () => {
    const r = await fn().catch(() => ({ ok: false as const, error: "That didn't go through. Check your connection and try again." }));
    report(r);
    if (r.ok) { router.push(to); router.refresh(); }
  });
  return { pending, step };
}

/** Logs the call. The to-do it came from is finished too, whatever kind it was. */
export function Outcomes({ contactId, taskId, reached, next }: { contactId: string; taskId: string; reached: string; next: string }) {
  const { pending, step } = useStep();
  const log = (o: "no_answer" | "left_voicemail" | "reached") => step(async () => {
    const r = await logContactAttempt(contactId, o);
    if (r.ok) await updateTask(taskId, "done");
    return r;
  }, o === "reached" ? reached : next);
  return (
    <div><p id="outcome" className="mb-1.5 text-[13px] text-muted">How did the call go?</p>
      <div role="group" aria-labelledby="outcome" className="grid grid-cols-3 gap-2">
        <Button variant="secondary" className="h-12 px-2" disabled={pending} onClick={() => log("no_answer")}><PhoneMissed /> No answer</Button>
        <Button variant="secondary" className="h-12 px-2" disabled={pending} onClick={() => log("left_voicemail")}><Voicemail /> Voicemail</Button>
        <Button variant="secondary" className="h-12 px-2" disabled={pending} onClick={() => log("reached")}><PhoneCall /> We talked</Button>
      </div></div>
  );
}

export function QuickReply({ contactId, conversationId, channel, taskId, name, open, next }: { contactId: string; conversationId: string | null; channel: "sms" | "email"; taskId: string; name: string; open: boolean; next: string }) {
  const { pending, step } = useStep();
  const [body, setBody] = useState("");
  const [subject, setSubject] = useState("");
  return (
    <details open={open}>
      <summary className="cursor-pointer text-[14px] font-medium text-primary">{channel === "sms" ? "Text" : "Email"} {name}</summary>
      <form className="mt-2 space-y-2" onSubmit={(e) => { e.preventDefault(); step(async () => {
        const cv = conversationId ? { ok: true as const, id: conversationId } : await openConversation(contactId);
        if (!cv.ok) return cv;
        const r = await sendReply({ conversationId: cv.id, channel, body, subject: channel === "email" ? subject : undefined });
        if (r.ok) await updateTask(taskId, "done");
        return r;
      }, next); }}>
        {channel === "email" && <Input value={subject} onChange={(e) => setSubject(e.target.value)} placeholder="Subject" aria-label="Subject" maxLength={200} required />}
        <Textarea rows={3} value={body} onChange={(e) => setBody(e.target.value)} aria-label="Your message" placeholder="Write your message" maxLength={channel === "sms" ? 1600 : 10000} required />
        <Button className="w-full" disabled={pending || !body.trim()}><Send /> {pending ? "Sending…" : "Send and go to the next"}</Button>
      </form>
    </details>
  );
}

export function Snooze({ taskId, next, skip, done }: { taskId: string; next: string; skip: string; done: boolean }) {
  const { pending, step } = useStep();
  return (
    <div className="flex flex-wrap items-center gap-1 border-t pt-3">
      {done && <Button variant="ghost" size="sm" disabled={pending} onClick={() => step(async () => { const r = await updateTask(taskId, "done"); return r.ok ? { ok: true, message: "Marked done" } : r; }, next)}><Check /> Already done</Button>}
      <Button variant="ghost" size="sm" disabled={pending} onClick={() => step(async () => { const r = await updateTask(taskId, "snooze"); return r.ok ? { ok: true, message: "Back tomorrow" } : r; }, next)}><Clock /> Tomorrow</Button>
      <Button asChild variant="ghost" size="sm" className="ml-auto"><Link href={skip}><SkipForward /> Skip</Link></Button>
    </div>
  );
}

export function AfterCall({ contactId, steps, next, canSetAside }: { contactId: string; steps: { href: string; label: string }[]; next: string; canSetAside: boolean }) {
  const { pending, step } = useStep();
  const [note, setNote] = useState("");
  return (
    <div className="space-y-4">
      <div className="grid gap-2">{steps.map((s, i) => <Button key={s.href} asChild variant={i === 0 ? "primary" : "secondary"} className="h-12 justify-between px-4"><Link href={s.href}>{s.label} <ArrowRight /></Link></Button>)}
        {canSetAside && <Button variant="secondary" className="h-12 justify-start px-4" disabled={pending} onClick={() => step(() => setLeadStatus(contactId, false), next)}><UserX /> Not a fit, set them aside</Button>}</div>
      <form className="space-y-2" onSubmit={(e) => { e.preventDefault(); step(() => addNote(contactId, note), next); }}>
        <Textarea rows={3} aria-label="Note about the call" value={note} onChange={(e) => setNote(e.target.value)} placeholder="Anything worth remembering for the next call?" maxLength={2000} />
        <div className="flex flex-wrap justify-end gap-2"><Button asChild variant="ghost"><Link href={next}>Skip the note</Link></Button><Button variant="secondary" disabled={pending || !note.trim()}>{pending ? "Saving…" : "Save note and go on"}</Button></div>
      </form>
    </div>
  );
}
