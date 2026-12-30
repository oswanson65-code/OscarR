"use client";
import { useOptimistic, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Check, CircleDollarSign, FileText, Link2, Mail, MessageSquareText, Play, Truck, Wrench } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/basic";
import { Dialog } from "@/components/ui/dialog";
import { report, toast } from "@/components/ui/toast";
import { invoiceFromJob, jobFromEstimate, sendDocument, setJobStatus, takePayment, toggleChecklist, voidInvoice } from "@/lib/backoffice/mutations";
import { PAYMENT_METHODS, usd, type PaymentMethod } from "@/lib/backoffice/types";
import { Field } from "./fields";
import { useRun } from "./use-run";

/** Text it, email it, or copy the link to share it yourself. */
export function SendButtons({ kind, id, link, sent, canMessage }: { kind: "estimate" | "invoice"; id: string; link: string; sent: boolean; canMessage: boolean }) {
  const [open, setOpen] = useState(false);
  const { pending, run } = useRun();
  const send = (via: "sms" | "email" | "link") => run(() => sendDocument({ kind, id, via }), () => setOpen(false));
  return (
    <Dialog open={open} onOpenChange={setOpen} title={`Send this ${kind}`} description={`The customer opens it from a private link${kind === "estimate" ? " and can approve it there" : ""}. No account needed.`}
      trigger={<Button>{sent ? "Send again" : "Send to customer"}</Button>}>
      <div className="grid gap-2">
        {canMessage && <Button variant="secondary" disabled={pending} onClick={() => send("sms")}><MessageSquareText /> Text it</Button>}
        {canMessage && <Button variant="secondary" disabled={pending} onClick={() => send("email")}><Mail /> Email it</Button>}
        <Button variant="secondary" disabled={pending} onClick={async () => {
          try { await navigator.clipboard.writeText(link); } catch { return toast("Your browser blocked copying. Copy the link below instead.", "error"); }
          send("link");
        }}><Link2 /> Copy the link</Button>
        <Input readOnly value={link} aria-label="Customer link" onFocus={(e) => e.target.select()} className="text-[12.5px] text-muted" />
      </div>
    </Dialog>
  );
}

export function MakeJobButton({ estimateId }: { estimateId: string }) {
  const { pending, run } = useRun();
  return <Button disabled={pending} onClick={() => run(() => jobFromEstimate(estimateId))}><Wrench /> Create the job</Button>;
}
export function MakeInvoiceButton({ jobId }: { jobId: string }) {
  const { pending, run } = useRun();
  return <Button disabled={pending} variant="secondary" onClick={() => run(() => invoiceFromJob(jobId))}><FileText /> Create invoice</Button>;
}

export function JobButtons({ id, status, scheduled, canCancel }: { id: string; status: string; scheduled: boolean; canCancel: boolean }) {
  const { pending, run } = useRun();
  const go = (to: Parameters<typeof setJobStatus>[1]) => run(() => setJobStatus(id, to));
  if (status === "completed" || status === "cancelled") return null;
  return (
    <>
      {scheduled && status === "scheduled" && <Button variant="secondary" disabled={pending} onClick={() => go("on_the_way")}><Truck /> On my way</Button>}
      {status !== "in_progress" && <Button variant="secondary" disabled={pending} onClick={() => go("in_progress")}><Play /> Start</Button>}
      <Button disabled={pending} onClick={() => go("completed")}><Check /> Finish job</Button>
      {canCancel && <Confirm label="Cancel job" title="Cancel this job?" body="It leaves the schedule. The record stays on the customer's page." disabled={pending} onYes={() => go("cancelled")} />}
    </>
  );
}

function Confirm({ label, title, body, onYes, disabled }: { label: string; title: string; body: string; onYes: () => void; disabled?: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen} title={title} description={body} trigger={<Button variant="ghost" className="text-muted" disabled={disabled}>{label}</Button>}>
      <div className="flex justify-end gap-2"><Button variant="secondary" onClick={() => setOpen(false)}>Keep it</Button><Button variant="danger" onClick={() => { setOpen(false); onYes(); }}>{label}</Button></div>
    </Dialog>
  );
}
export function VoidButton({ id }: { id: string }) {
  const { pending, run } = useRun();
  return <Confirm label="Void" title="Void this invoice?" body="The customer's link stops working and it no longer counts as money owed. This can't be undone." disabled={pending} onYes={() => run(() => voidInvoice(id))} />;
}
export { Confirm };

export function Checklist({ jobId, items, canEdit }: { jobId: string; items: { label: string; done: boolean }[]; canEdit: boolean }) {
  const router = useRouter();
  const [, start] = useTransition();
  // Ticks show at once and go back if saving fails.
  const [shown, tick] = useOptimistic(items, (all, t: { i: number; done: boolean }) => all.map((x, n) => (n === t.i ? { ...x, done: t.done } : x)));
  const set = (i: number, done: boolean) => start(async () => {
    tick({ i, done });
    const r = await toggleChecklist(jobId, i, done).catch(() => ({ ok: false as const, error: "That tick wasn't saved. Check your connection and try again." }));
    if (!r.ok) report(r); else router.refresh();
  });
  return (
    <ul className="space-y-1">
      {shown.map((it, i) => (
        <li key={i}><label className="flex cursor-pointer items-center gap-3 rounded-lg px-2 py-2 text-[14px] hover:bg-surface-muted">
          <input type="checkbox" className="size-4.5 accent-[var(--primary)]" checked={it.done} disabled={!canEdit} onChange={(e) => set(i, e.target.checked)} />
          <span className={it.done ? "text-muted line-through" : ""}>{it.label}</span></label></li>
      ))}
    </ul>
  );
}

export function PaymentButton({ invoiceId, balance }: { invoiceId: string; balance: number }) {
  const [open, setOpen] = useState(false);
  const [v, setV] = useState({ amount: balance.toFixed(2), method: "card" as PaymentMethod, reference: "", key: "" });
  const { pending, run } = useRun();
  return (
    <Dialog open={open} onOpenChange={(o) => { setOpen(o); if (o) setV({ amount: balance.toFixed(2), method: "card", reference: "", key: crypto.randomUUID() }); }} title="Record a payment" description={`${usd(balance)} is still owed. This records money you already received; it does not charge a card.`}
      trigger={<Button variant="secondary"><CircleDollarSign /> Record payment</Button>}>
      <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); run(() => takePayment({ invoiceId, ...v }), () => setOpen(false)); }}>
        <Field label="Amount ($)">{(id) => <Input id={id} type="number" min="0.01" step="0.01" max={balance} inputMode="decimal" value={v.amount} onChange={(e) => setV({ ...v, amount: e.target.value })} required />}</Field>
        <Field label="Paid by">{(id) => <Select id={id} className="w-full" value={v.method} onChange={(e) => setV({ ...v, method: e.target.value as PaymentMethod })}>{Object.entries(PAYMENT_METHODS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</Select>}</Field>
        <Field label="Note (optional)">{(id) => <Input id={id} value={v.reference} onChange={(e) => setV({ ...v, reference: e.target.value })} placeholder="Check number, last 4 digits…" maxLength={200} />}</Field>
        <Button className="w-full" disabled={pending}>{pending ? "Saving…" : "Save payment"}</Button>
      </form>
    </Dialog>
  );
}
