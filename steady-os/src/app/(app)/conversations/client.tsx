"use client";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { Input, Select, Textarea } from "@/components/ui/basic";
import { report } from "@/components/ui/toast";
import { addNote, sendReply, updateConversation } from "@/lib/server/mutations";

/** Message history, opened at the newest message and kept there as new ones arrive. */
export function MessageList({ count, className, children }: { count: number; className?: string; children: React.ReactNode }) {
  const ref = useRef<HTMLOListElement>(null);
  useEffect(() => { ref.current?.scrollTo({ top: ref.current.scrollHeight }); }, [count]);
  return <ol ref={ref} className={className}>{children}</ol>;
}

export function ReplyBox({ conversationId, hasPhone, hasEmail, optedOut }: { conversationId: string; hasPhone: boolean; hasEmail: boolean; optedOut: boolean }) {
  const router = useRouter();
  const [channel, setChannel] = useState<"sms" | "email">(hasPhone ? "sms" : "email");
  const [body, setBody] = useState("");
  const [subject, setSubject] = useState("");
  const [pending, start] = useTransition();
  if (optedOut) return <div className="border-t px-4 py-3 text-[13px] text-danger">This customer opted out of messages. Replies are disabled.</div>;
  if (!hasPhone && !hasEmail) return <div className="border-t px-4 py-3 text-[13px] text-muted">No phone or email on file.</div>;
  const send = () => start(async () => {
    const r = await sendReply({ conversationId, channel, body, subject: channel === "email" ? subject : undefined });
    report(r);
    if (r.ok) { setBody(""); setSubject(""); router.refresh(); }
  });
  return (
    <div className="space-y-2 border-t p-3">
      <div className="flex items-center gap-2">
        <Select value={channel} onChange={(e) => setChannel(e.target.value as "sms" | "email")} aria-label="Channel" className="h-8">
          {hasPhone && <option value="sms">SMS</option>}
          {hasEmail && <option value="email">Email</option>}
        </Select>
        {channel === "email" && <Input value={subject} onChange={(e) => setSubject(e.target.value)} placeholder="Subject" className="h-8" maxLength={200} aria-label="Subject" />}
        {channel === "sms" && <span className="tabular ml-auto text-[11.5px] text-muted">{body.length}/1600</span>}
      </div>
      <Textarea value={body} onChange={(e) => setBody(e.target.value)} rows={2} maxLength={1600} placeholder="Write a reply…" aria-label="Reply"
        onKeyDown={(e) => { if ((e.metaKey || e.ctrlKey) && e.key === "Enter" && body.trim()) send(); }} />
      <div className="flex items-center justify-between">
        <span className="text-[11.5px] text-muted">Sent through GoHighLevel<span className="hidden md:inline"> · ⌘↵ to send</span></span>
        <Button size="sm" disabled={pending || !body.trim()} onClick={send}>{pending ? "Sending…" : "Send"}</Button>
      </div>
    </div>
  );
}

export function ConversationActions({ id, status, assignedTo, team }: { id: string; status: string; assignedTo: string | null; team: { id: string; full_name: string | null; email: string }[] }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const run = (p: Parameters<typeof updateConversation>[1]) => start(async () => { const r = await updateConversation(id, p); report(r); if (r.ok) router.refresh(); });
  return (
    <div className="flex items-center gap-2">
      <Select value={assignedTo ?? ""} onChange={(e) => run({ assignedTo: e.target.value || null })} aria-label="Assign conversation" className="h-8 max-w-40" disabled={pending}>
        <option value="">Unassigned</option>
        {team.map((t) => <option key={t.id} value={t.id}>{t.full_name ?? t.email}</option>)}
      </Select>
      <Button size="sm" variant="secondary" disabled={pending} onClick={() => run({ status: status === "open" ? "resolved" : "open" })}>
        {status === "open" ? "Mark resolved" : "Reopen"}
      </Button>
    </div>
  );
}

export function NoteBox({ contactId }: { contactId: string }) {
  const router = useRouter();
  const [text, setText] = useState("");
  const [pending, start] = useTransition();
  return (
    <div className="space-y-2">
      <label htmlFor="note" className="text-[12px] font-medium uppercase tracking-wide text-muted">Internal note</label>
      <Textarea id="note" rows={3} value={text} onChange={(e) => setText(e.target.value)} maxLength={10000} placeholder="Visible to the team only" />
      <Button size="sm" variant="secondary" disabled={pending || !text.trim()} onClick={() => start(async () => {
        const r = await addNote(contactId, text); report(r); if (r.ok) { setText(""); router.refresh(); }
      })}>Add note</Button>
    </div>
  );
}
