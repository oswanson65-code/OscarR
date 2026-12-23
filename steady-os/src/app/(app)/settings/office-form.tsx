"use client";
import { useCompany } from "@/components/company";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader, CardTitle, Input, Textarea } from "@/components/ui/basic";
import { Field } from "@/components/backoffice/fields";
import { useRun } from "@/components/backoffice/use-run";
import { saveBackOfficeSettings } from "@/lib/backoffice/mutations";
import type { BackOfficeSettings } from "@/lib/backoffice/settings";
import { MESSAGE_KINDS, type MessageKind } from "@/lib/backoffice/types";
import { cn } from "@/lib/ui/cn";

const MODES = {
  off: ["Off", "No automatic messages."],
  approve: ["Ask me first", "Each message waits on the Approvals page until someone presses send."],
  auto: ["Send on its own", "Messages go out by themselves, outside quiet hours and never to people who opted out."],
} as const;

export function OfficeForm({ s }: { s: BackOfficeSettings }) {
  const { company } = useCompany();
  const [v, setV] = useState({
    taxPercent: String(Math.round(s.taxRate * 100_000) / 1000), invoiceDueDays: String(s.invoiceDueDays), estimateValidDays: String(s.estimateValidDays), paymentInstructions: s.paymentInstructions,
    paymentUrl: s.paymentUrl ?? "", reviewUrl: s.reviewUrl ?? "", estimateTerms: s.estimateTerms, autoJob: s.autoJob, autoInvoice: s.autoInvoice, messageMode: s.messageMode, messages: s.messages,
  });
  const { pending, run } = useRun();
  type Text = "taxPercent" | "invoiceDueDays" | "estimateValidDays" | "paymentInstructions" | "paymentUrl" | "reviewUrl" | "estimateTerms";
  const on = (k: Text) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setV({ ...v, [k]: e.target.value });
  const message = (k: MessageKind, p: Partial<{ on: boolean; text: string }>) => setV({ ...v, messages: { ...v.messages, [k]: { ...v.messages[k], ...p } } });
  return (
    <form className="grid items-start gap-4 lg:grid-cols-2" onSubmit={(e) => { e.preventDefault(); run(() => saveBackOfficeSettings(v)); }}>
      <Card>
        <CardHeader><CardTitle>Getting paid</CardTitle></CardHeader>
        <CardBody className="grid grid-cols-3 gap-3">
          <Field label="Sales tax (%)">{(id) => <Input id={id} type="number" min="0" max="30" step="0.001" value={v.taxPercent} onChange={on("taxPercent")} required />}</Field>
          <Field label="Invoices due (days)">{(id) => <Input id={id} type="number" min="0" max="120" value={v.invoiceDueDays} onChange={on("invoiceDueDays")} required />}</Field>
          <Field label="Estimates good (days)">{(id) => <Input id={id} type="number" min="1" max="365" value={v.estimateValidDays} onChange={on("estimateValidDays")} required />}</Field>
          <Field label="How customers can pay" hint="Shown on every invoice, for example your Zelle name or where to mail a check." className="col-span-3">{(id) => <Textarea id={id} rows={3} maxLength={1000} value={v.paymentInstructions} onChange={on("paymentInstructions")} />}</Field>
          <Field label="Online payment link (optional)" hint="Adds a Pay now button to every invoice." className="col-span-3">{(id) => <Input id={id} type="url" placeholder="https://" value={v.paymentUrl} onChange={on("paymentUrl")} />}</Field>
          <Field label="Terms on estimates (optional)" className="col-span-3">{(id) => <Textarea id={id} rows={4} maxLength={5000} value={v.estimateTerms} onChange={on("estimateTerms")} />}</Field>
        </CardBody>
      </Card>
      <div className="space-y-4">
        <Card>
          <CardHeader><CardTitle>Hand-offs</CardTitle></CardHeader>
          <CardBody className="space-y-3 text-[14px]">
            <label className="flex items-start gap-2.5"><input type="checkbox" className="mt-1" checked={v.autoJob} onChange={(e) => setV({ ...v, autoJob: e.target.checked })} /><span>Create the job when a customer approves an estimate</span></label>
            <label className="flex items-start gap-2.5"><input type="checkbox" className="mt-1" checked={v.autoInvoice} onChange={(e) => setV({ ...v, autoInvoice: e.target.checked })} /><span>Create the invoice when a job is finished</span></label>
          </CardBody>
        </Card>
        <Card>
          <CardHeader><CardTitle>Automatic messages</CardTitle></CardHeader>
          <CardBody className="space-y-4">
            <fieldset className="grid gap-2 sm:grid-cols-3"><legend className="sr-only">When messages send</legend>
              {(Object.keys(MODES) as (keyof typeof MODES)[]).map((m) => (
                <label key={m} className={cn("cursor-pointer rounded-xl border p-3 text-[12.5px] has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring", v.messageMode === m && "border-primary bg-primary-soft")}>
                  <input type="radio" name="mode" className="sr-only" checked={v.messageMode === m} onChange={() => setV({ ...v, messageMode: m })} /><span className="block text-[13.5px] font-medium">{MODES[m][0]}</span><span className="text-muted">{MODES[m][1]}</span>
                </label>
              ))}
            </fieldset>
            {company.features.gohighlevel && <p className="text-[12.5px] text-muted">If a GoHighLevel workflow already sends one of these, turn it off here so customers don&apos;t hear from you twice.</p>}
            {(Object.keys(MESSAGE_KINDS) as MessageKind[]).map((k) => (
              <div key={k} className="space-y-1.5 border-t pt-3">
                <label className="flex items-center gap-2 text-[14px] font-medium"><input type="checkbox" checked={v.messages[k].on} onChange={(e) => message(k, { on: e.target.checked })} />{MESSAGE_KINDS[k].label}</label>
                <p className="text-[12.5px] text-muted">{MESSAGE_KINDS[k].when}.</p>
                {v.messages[k].on && <Textarea aria-label={`${MESSAGE_KINDS[k].label} text`} rows={3} maxLength={600} value={v.messages[k].text} onChange={(e) => message(k, { text: e.target.value })} />}
              </div>
            ))}
            <Field label="Google review link" hint="Review requests start once this is filled in.">{(id) => <Input id={id} type="url" placeholder="https://" value={v.reviewUrl} onChange={on("reviewUrl")} />}</Field>
          </CardBody>
        </Card>
        <Button className="w-full" disabled={pending}>{pending ? "Saving…" : "Save back office settings"}</Button>
      </div>
    </form>
  );
}
