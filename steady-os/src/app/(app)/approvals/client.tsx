"use client";
import { useCompany } from "@/components/company";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Check, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge, Card, Input, Label, Textarea } from "@/components/ui/basic";
import { report } from "@/components/ui/toast";
import { cn } from "@/lib/ui/cn";
import { decideApprovalAction } from "@/lib/server/ai-mutations";

export function ApprovalTabs({ tab }: { tab: string }) {
  return (
    <div className="mb-3 flex gap-1 border-b text-[13px]">
      {[["pending", "Waiting"], ["history", "History"]].map(([id, label]) => (
        <Link key={id} href={id === "pending" ? "/approvals" : "/approvals?tab=history"}
          className={cn("-mb-px border-b-2 px-3 py-2", tab === id ? "border-primary font-medium" : "border-transparent text-muted hover:text-foreground")}>{label}</Link>
      ))}
    </div>
  );
}

type A = {
  id: string; kind: string; kindLabel: string; title: string; summary: string | null; payload: Record<string, unknown>;
  contact: { id: string; name: string; optedOut: boolean } | null; source: string; threadId: string | null; created: string;
};

export function ApprovalCard({ a, canDecide }: { a: A; canDecide: boolean }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const isMsg = a.kind === "send_message";
  const [body, setBody] = useState(String(a.payload.body ?? ""));
  const [subject, setSubject] = useState(String(a.payload.subject ?? ""));
  const [note, setNote] = useState("");
  const channel = a.payload.channel === "email" ? "Email" : "Text message";

  const decide = (d: "approve" | "reject") => start(async () => {
    const edits = isMsg ? { body, subject: a.payload.channel === "email" ? subject : undefined, note } : { note };
    const r = await decideApprovalAction(a.id, d, edits);
    report(r);
    if (r.ok) router.refresh();
  });

  return (
    <Card className="p-4">
      <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
        <Badge tone="warning">{a.kindLabel}</Badge>
        <h2 className="font-medium">{a.title}</h2>
        {a.contact && <Link href={`/customers/${a.contact.id}`} className="text-sm text-primary hover:underline">{a.contact.name}</Link>}
        {a.contact?.optedOut && <Badge tone="danger">Opted out</Badge>}
      </div>
      <div className="mt-1 text-[12px] text-muted">
        {a.source} · {a.created}
        {a.threadId && <> · <Link href={`/ai?thread=${a.threadId}`} className="text-primary hover:underline">conversation</Link></>}
      </div>
      {a.summary && <p className="mt-2 text-sm"><span className="text-muted">Why: </span>{a.summary}</p>}

      {isMsg ? (
        <div className="mt-3 space-y-2">
          <Label htmlFor={`b-${a.id}`}>{channel} (you can edit it before approving)</Label>
          {a.payload.channel === "email" && <Input value={subject} onChange={(e) => setSubject(e.target.value)} placeholder="Subject" aria-label="Email subject" disabled={!canDecide} />}
          <Textarea id={`b-${a.id}`} value={body} onChange={(e) => setBody(e.target.value)} rows={4} maxLength={1600} disabled={!canDecide} />
          {a.payload.channel !== "email" && <div className="text-right text-[11.5px] text-muted">{body.length} characters{body.length > 160 ? `, ${Math.ceil(body.length / 153)} SMS segments` : ""}</div>}
        </div>
      ) : (
        <Details kind={a.kind} p={a.payload} />
      )}

      {canDecide ? (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <Input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Optional note" className="max-w-xs" aria-label="Decision note" />
          <Button size="sm" disabled={pending || (isMsg && !body.trim())} onClick={() => decide("approve")}>
            <Check aria-hidden /> {isMsg ? "Approve and send" : "Approve"}
          </Button>
          <Button size="sm" variant="secondary" disabled={pending} onClick={() => decide("reject")}><X aria-hidden /> Reject</Button>
        </div>
      ) : (
        <p className="mt-3 text-[13px] text-muted">Waiting for a manager to approve.</p>
      )}
    </Card>
  );
}

function Details({ kind, p }: { kind: string; p: Record<string, unknown> }) {
  const { company } = useCompany();
  if (kind === "move_opportunity") return <p className="mt-2 text-sm">Move to stage <strong>{String(p.stageName)}</strong>.{company.features.gohighlevel && " The change is written back to GoHighLevel."}</p>;
  if (kind === "enroll_workflow") return <p className="mt-2 text-sm">Add to the GoHighLevel workflow <strong>{String(p.workflowName)}</strong>. GoHighLevel sends that workflow&apos;s messages. Consent, opt-out and duplicate checks run again when you approve.</p>;
  if (kind === "add_note") return <p className="mt-2 whitespace-pre-wrap rounded-md bg-surface-muted p-2 text-sm">{String(p.body)}</p>;
  if (kind === "create_task") return (
    <div className="mt-2 text-sm">
      <div><span className="text-muted">Task: </span>{String(p.title)}</div>
      <div><span className="text-muted">Do this: </span>{String(p.action)}</div>
      {p.dueAt ? <div><span className="text-muted">Due: </span>{new Date(String(p.dueAt)).toLocaleString()}</div> : null}
    </div>
  );
  return null;
}
