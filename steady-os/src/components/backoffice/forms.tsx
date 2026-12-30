"use client";
import { useCompany } from "@/components/company";
import { useState } from "react";
import { Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, Input, Select, Textarea } from "@/components/ui/basic";
import { createInvoice, saveEstimate, saveJob, type ContactHit } from "@/lib/backoffice/mutations";
import type { Person, PriceItem } from "@/lib/backoffice/queries";
import { JOB_KINDS, type EstimateOption, type JobKind, type Line } from "@/lib/backoffice/types";
import { cn } from "@/lib/ui/cn";
import { ContactPicker, Field, fromDraft, LineEditor, newLine, PersonSelect, toDraft } from "./fields";
import { useRun } from "./use-run";

type Shared = { contact: ContactHit | null; items: PriceItem[]; people: Person[]; taxRate: number };
const optId = () => Math.random().toString(36).slice(2, 8);

export type EstimateValue = { id: string; title: string; message: string; depositPercent: number; expiresOn: string; salesperson: string | null; options: EstimateOption[] };
export function EstimateForm({ contact, items, people, taxRate, value, expiresOn }: Shared & { value?: EstimateValue; expiresOn: string }) {
  const { company, t } = useCompany();
  const [c, setC] = useState(contact);
  const [v, setV] = useState({ title: value?.title ?? "", message: value?.message ?? "", deposit: String(value?.depositPercent ?? 0), expiresOn: value?.expiresOn ?? expiresOn, salesperson: value?.salesperson ?? null });
  const [opts, setOpts] = useState(() => value?.options.map((o) => ({ ...o, discount: String(o.discount || ""), lines: toDraft(o.lines) }))
    ?? [{ id: "a1", name: "Good", description: "", recommended: false, discount: "", lines: [newLine()] }]);
  const [tab, setTab] = useState(0);
  const { pending, run } = useRun();
  const cur = opts[Math.min(tab, opts.length - 1)];
  const patch = (p: Partial<(typeof opts)[number]>) => setOpts(opts.map((o) => (o.id === cur.id ? { ...o, ...p } : o)));
  return (
    <form className="space-y-4" onSubmit={(e) => {
      e.preventDefault();
      run(() => saveEstimate({ id: value?.id ?? null, contactId: c?.id ?? null, title: v.title, message: v.message, depositPercent: Number(v.deposit || 0), expiresOn: v.expiresOn, salesperson: v.salesperson,
        options: opts.map((o) => ({ ...o, discount: Number(o.discount || 0), lines: fromDraft(o.lines) })) }));
    }}>
      <Card className="grid gap-4 p-5 sm:grid-cols-2">
        <Field label="Customer">{() => <ContactPicker value={c} onChange={setC} />}</Field>
        <Field label="Title">{(id) => <Input id={id} value={v.title} onChange={(e) => setV({ ...v, title: e.target.value })} placeholder={company.profile.estimateExample} maxLength={160} required />}</Field>
        <Field label="Salesperson">{(id) => <PersonSelect id={id} people={people} value={v.salesperson} onChange={(x) => setV({ ...v, salesperson: x })} />}</Field>
        <div className="grid grid-cols-2 gap-4">
          <Field label="Deposit (%)">{(id) => <Input id={id} type="number" min="0" max="100" step="1" inputMode="numeric" value={v.deposit} onChange={(e) => setV({ ...v, deposit: e.target.value })} />}</Field>
          <Field label="Good until">{(id) => <Input id={id} type="date" value={v.expiresOn} onChange={(e) => setV({ ...v, expiresOn: e.target.value })} required />}</Field>
        </div>
        <Field label="Note to the customer (optional)" className="sm:col-span-2">{(id) => <Textarea id={id} rows={3} value={v.message} onChange={(e) => setV({ ...v, message: e.target.value })} maxLength={4000} placeholder={t("What the water test found and why you recommend this.")} />}</Field>
      </Card>
      <Card className="p-5">
        <div className="mb-4 flex flex-wrap items-center gap-2" role="tablist" aria-label="Options">
          {opts.map((o, i) => (
            <button key={o.id} type="button" role="tab" aria-selected={o.id === cur.id} onClick={() => setTab(i)}
              className={cn("rounded-full border px-3.5 py-1.5 text-[13.5px] font-medium", o.id === cur.id ? "border-primary bg-primary text-primary-foreground" : "bg-surface text-muted hover:text-foreground")}>
              {o.name || `Option ${i + 1}`}{o.recommended && " ★"}
            </button>
          ))}
          {opts.length < 4 && <Button type="button" variant="ghost" size="sm" onClick={() => {
            const names = ["Good", "Better", "Best", "Option 4"];
            setOpts([...opts, { ...cur, id: optId(), name: names[opts.length], recommended: false, lines: cur.lines.map((l) => newLine({ name: l.name, description: l.description, qty: l.qty, price: l.price, taxable: l.taxable })) }]);
            setTab(opts.length);
          }}><Plus /> Add option</Button>}
        </div>
        <div className="mb-4 grid gap-4 sm:grid-cols-2">
          <Field label="Option name">{(id) => <Input id={id} value={cur.name} onChange={(e) => patch({ name: e.target.value })} maxLength={80} />}</Field>
          <Field label="Short description (optional)">{(id) => <Input id={id} value={cur.description} onChange={(e) => patch({ description: e.target.value })} maxLength={1000} />}</Field>
          <div className="flex flex-wrap items-center gap-4 text-[13.5px] sm:col-span-2">
            <label className="flex items-center gap-2"><input type="checkbox" checked={cur.recommended} onChange={(e) => { const on = e.target.checked; setOpts(opts.map((o) => ({ ...o, recommended: o.id === cur.id ? on : false }))); }} /> Recommend this one</label>
            {opts.length > 1 && <Button type="button" size="sm" variant="ghost" className="text-danger" onClick={() => { setOpts(opts.filter((o) => o.id !== cur.id)); setTab(0); }}>Remove option</Button>}
          </div>
        </div>
        <LineEditor lines={cur.lines} onLines={(lines) => patch({ lines })} discount={cur.discount} onDiscount={(discount) => patch({ discount })} items={items} taxRate={taxRate} />
      </Card>
      <div className="flex justify-end"><Button disabled={pending}>{pending ? "Saving…" : "Save estimate"}</Button></div>
    </form>
  );
}

export type JobValue = { id: string; kind: JobKind; title: string; date: string; time: string; hours: number; assignee: string | null; address: string; mustRead: string; notes: string; lines: Line[]; discount: number };
export function JobForm({ contact, items, people, taxRate, value, date = "", showPrices = true, flyra = false }: Shared & { value?: JobValue; date?: string; showPrices?: boolean; flyra?: boolean }) {
  const { company } = useCompany();
  const [c, setC] = useState(contact);
  const [v, setV] = useState({ kind: value?.kind ?? ("installation" as JobKind), title: value?.title ?? "", date: value?.date ?? date, time: value?.time ?? (date ? "09:00" : ""), hours: String(value?.hours ?? 2),
    assignee: value?.assignee ?? null, address: value?.address ?? "", mustRead: value?.mustRead ?? "", notes: value?.notes ?? "", discount: String(value?.discount || ""), tell: false });
  const [lines, setLines] = useState(() => (value ? toDraft(value.lines) : []));
  const { pending, run } = useRun();
  const on = (k: keyof typeof v) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => setV({ ...v, [k]: e.target.value });
  return (
    <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); run(() => saveJob({ ...v, id: value?.id ?? null, contactId: c?.id ?? null, hours: Number(v.hours), discount: Number(v.discount || 0), lines: fromDraft(lines) })); }}>
      <Card className="grid gap-4 p-5 sm:grid-cols-2">
        <Field label="Customer">{() => <ContactPicker value={c} onChange={setC} />}</Field>
        <Field label="Title">{(id) => <Input id={id} value={v.title} onChange={on("title")} placeholder={company.profile.jobExample} maxLength={160} required />}</Field>
        <Field label="Type">{(id) => <Select id={id} className="w-full" value={v.kind} onChange={on("kind")}>{Object.entries(JOB_KINDS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</Select>}</Field>
        <Field label="Technician">{(id) => <PersonSelect id={id} people={people} value={v.assignee} onChange={(x) => setV({ ...v, assignee: x })} />}</Field>
        <div className="grid grid-cols-2 gap-3 sm:col-span-2 sm:grid-cols-3">
          <Field label="Day">{(id) => <Input id={id} type="date" value={v.date} onChange={on("date")} />}</Field>
          <Field label="Start time">{(id) => <Input id={id} type="time" value={v.time} onChange={on("time")} />}</Field>
          <Field label="Hours">{(id) => <Input id={id} type="number" min="0.25" max="24" step="0.25" value={v.hours} onChange={on("hours")} required />}</Field>
        </div>
        {flyra && v.date && (!value || v.date !== value.date || v.time !== value.time) && <label className="flex items-center gap-2 text-[13.5px] sm:col-span-2"><input type="checkbox" checked={v.tell} onChange={(e) => setV({ ...v, tell: e.target.checked })} /> {value?.date ? "Tell the customer about the new time" : "Send the customer your booking confirmation"}</label>}
        <Field label="Address" hint={value ? undefined : "Leave empty to use the customer's address."} className="sm:col-span-2">{(id) => <Input id={id} value={v.address} onChange={on("address")} maxLength={300} />}</Field>
        <Field label="Must read before arriving (optional)" className="sm:col-span-2">{(id) => <Input id={id} value={v.mustRead} onChange={on("mustRead")} placeholder="Gate code, dog in the yard…" maxLength={1000} />}</Field>
        <Field label="Notes (optional)" className="sm:col-span-2">{(id) => <Textarea id={id} rows={3} value={v.notes} onChange={on("notes")} maxLength={5000} />}</Field>
      </Card>
      {showPrices && <Card className="p-5"><h2 className="mb-3 text-[15px] font-semibold">What is being done</h2>
        <LineEditor lines={lines} onLines={setLines} discount={v.discount} onDiscount={(discount) => setV({ ...v, discount })} items={items} taxRate={taxRate} /></Card>}
      <div className="flex justify-end"><Button disabled={pending}>{pending ? "Saving…" : "Save job"}</Button></div>
    </form>
  );
}

export function InvoiceForm({ contact, items, taxRate, dueOn }: Omit<Shared, "people"> & { dueOn: string }) {
  const [c, setC] = useState(contact);
  const [v, setV] = useState({ title: "", dueOn, discount: "" });
  const [lines, setLines] = useState(() => [newLine()]);
  const { pending, run } = useRun();
  return (
    <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); run(() => createInvoice({ contactId: c?.id ?? null, title: v.title, dueOn: v.dueOn, discount: Number(v.discount || 0), lines: fromDraft(lines) })); }}>
      <Card className="grid gap-4 p-5 sm:grid-cols-2">
        <Field label="Customer" className="sm:col-span-2">{() => <ContactPicker value={c} onChange={setC} />}</Field>
        <Field label="Title">{(id) => <Input id={id} value={v.title} onChange={(e) => setV({ ...v, title: e.target.value })} placeholder="Salt delivery" maxLength={160} required />}</Field>
        <Field label="Due">{(id) => <Input id={id} type="date" value={v.dueOn} onChange={(e) => setV({ ...v, dueOn: e.target.value })} required />}</Field>
      </Card>
      <Card className="p-5"><LineEditor lines={lines} onLines={setLines} discount={v.discount} onDiscount={(discount) => setV({ ...v, discount })} items={items} taxRate={taxRate} /></Card>
      <div className="flex justify-end"><Button disabled={pending}>{pending ? "Saving…" : "Save invoice"}</Button></div>
    </form>
  );
}
