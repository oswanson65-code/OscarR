"use client";
import { useEffect, useId, useState } from "react";
import { Plus, Search, Trash2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input, Label, Select } from "@/components/ui/basic";
import { findContacts, type ContactHit } from "@/lib/backoffice/mutations";
import type { Person, PriceItem } from "@/lib/backoffice/queries";
import { totals, usd } from "@/lib/backoffice/types";

export type DraftLine = { key: string; name: string; description: string; qty: string; price: string; taxable: boolean };
let n = 0;
export const newLine = (p?: Partial<DraftLine>): DraftLine => ({ key: `l${n++}`, name: "", description: "", qty: "1", price: "", taxable: true, ...p });
export const toDraft = (lines: { name: string; description?: string; qty: number; price: number; taxable: boolean }[]) =>
  lines.map((l) => newLine({ ...l, description: l.description ?? "", qty: String(l.qty), price: String(l.price) }));
export const fromDraft = (lines: DraftLine[]) => lines.filter((l) => l.name.trim() || l.price).map(({ name, description, qty, price, taxable }) => ({ name, description, qty: Number(qty), price: Number(price || 0), taxable }));

export function Field({ label, hint, children, className }: { label: string; hint?: string; className?: string; children: (id: string) => React.ReactNode }) {
  const id = useId();
  return <div className={`min-w-0 space-y-1 ${className ?? ""}`}><Label htmlFor={id}>{label}</Label>{children(id)}{hint && <p className="text-[12px] text-muted">{hint}</p>}</div>;
}

/** Search and pick a customer or lead. */
export function ContactPicker({ value, onChange }: { value: ContactHit | null; onChange: (c: ContactHit | null) => void }) {
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<ContactHit[] | null>(null);
  useEffect(() => {
    if (q.trim().length < 2) return;
    let live = true;
    const t = setTimeout(async () => { const r = await findContacts(q).catch(() => []); if (live) setHits(r); }, 200);
    return () => { live = false; clearTimeout(t); };
  }, [q]);
  if (value) {
    return (
      <div className="flex h-10 items-center gap-2 rounded-lg border bg-surface-muted/50 px-3 text-[14px]">
        <span className="truncate font-medium">{value.name}</span><span className="truncate text-[12.5px] text-muted">{value.detail}</span>
        <button type="button" className="ml-auto rounded-full p-1 text-muted hover:text-foreground" aria-label="Change customer" onClick={() => { onChange(null); setQ(""); setHits(null); }}><X className="size-4" /></button>
      </div>
    );
  }
  const open = q.trim().length >= 2 && hits !== null;
  return (
    <div className="relative">
      <Search className="pointer-events-none absolute left-3 top-3 size-4 text-muted" aria-hidden />
      <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name, phone or email" className="pl-9" aria-label="Customer" autoComplete="off" />
      {open && (
        <ul className="absolute inset-x-0 top-11 z-20 max-h-72 overflow-y-auto rounded-xl border bg-surface p-1 shadow-pop">
          {hits.map((h) => (
            <li key={h.id}><button type="button" className="flex w-full items-baseline gap-2 rounded-lg px-2.5 py-2 text-left text-[14px] hover:bg-surface-muted" onClick={() => onChange(h)}>
              <span className="font-medium">{h.name}</span><span className="truncate text-[12.5px] text-muted">{h.detail}</span></button></li>
          ))}
          {hits.length === 0 && <li className="px-2.5 py-3 text-[13px] text-muted">Nobody found. Add them on the Leads page first.</li>}
        </ul>
      )}
    </div>
  );
}

export function PersonSelect({ id, people, value, onChange, none = "Nobody yet" }: { id: string; people: Person[]; value: string | null; onChange: (v: string | null) => void; none?: string }) {
  return (
    <Select id={id} value={value ?? ""} onChange={(e) => onChange(e.target.value || null)} className="w-full">
      <option value="">{none}</option>{people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
    </Select>
  );
}

/** Line items with a price book picker and running totals. */
export function LineEditor({ lines, onLines, discount, onDiscount, items, taxRate }: {
  lines: DraftLine[]; onLines: (l: DraftLine[]) => void; discount: string; onDiscount: (v: string) => void; items: PriceItem[]; taxRate: number;
}) {
  const set = (key: string, patch: Partial<DraftLine>) => onLines(lines.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  const t = totals(fromDraft(lines).map((l) => ({ ...l, qty: l.qty || 0, price: l.price || 0 })), Number(discount) || 0, taxRate);
  return (
    <div className="space-y-3">
      <ul className="space-y-2">
        {lines.map((l, i) => (
          <li key={l.key} className="grid grid-cols-[1fr_4.5rem_6.5rem_2.25rem] items-center gap-2 rounded-xl border p-2.5 sm:border-0 sm:p-0">
            <Input className="col-span-4 sm:col-span-1" value={l.name} onChange={(e) => set(l.key, { name: e.target.value })} placeholder="Item or service" aria-label={`Line ${i + 1} name`} maxLength={160} />
            <label className="col-start-1 flex items-center gap-1.5 text-[12.5px] text-muted sm:hidden"><input type="checkbox" checked={l.taxable} onChange={(e) => set(l.key, { taxable: e.target.checked })} /> Taxed</label>
            <Input value={l.qty} onChange={(e) => set(l.key, { qty: e.target.value })} type="number" min="0" step="any" inputMode="decimal" aria-label={`Line ${i + 1} quantity`} className="px-2 text-right" />
            <Input value={l.price} onChange={(e) => set(l.key, { price: e.target.value })} type="number" min="0" step="0.01" inputMode="decimal" placeholder="0.00" aria-label={`Line ${i + 1} price`} className="px-2 text-right" />
            <Button type="button" variant="ghost" size="icon" className="text-muted" aria-label={`Remove line ${i + 1}`} onClick={() => onLines(lines.filter((x) => x.key !== l.key))}><Trash2 /></Button>
            <label className="col-span-4 hidden items-center gap-1.5 text-[12px] text-muted sm:flex"><input type="checkbox" checked={l.taxable} onChange={(e) => set(l.key, { taxable: e.target.checked })} /> Taxed
              {l.description && <span className="truncate">· {l.description}</span>}</label>
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap items-center gap-2">
        {items.length > 0 && (
          <Select aria-label="Add from price book" value="" className="min-w-0 max-w-full flex-1 sm:max-w-72" onChange={(e) => {
            const it = items.find((x) => x.id === e.target.value);
            if (it) onLines([...lines.filter((l) => l.name.trim() || l.price), newLine({ name: it.name, description: it.description, price: String(it.price), taxable: it.taxable })]);
          }}>
            <option value="">Add from price book…</option>{items.map((x) => <option key={x.id} value={x.id}>{x.name} · {usd(x.price)}</option>)}
          </Select>
        )}
        <Button type="button" variant="secondary" size="sm" onClick={() => onLines([...lines, newLine()])}><Plus /> Blank line</Button>
      </div>
      <dl className="ml-auto grid max-w-64 grid-cols-2 items-center gap-y-1.5 text-[13.5px]">
        <dt className="text-muted">Subtotal</dt><dd className="tabular text-right">{usd(t.subtotal)}</dd>
        <dt className="text-muted">Discount ($)</dt><dd><Input type="number" min="0" step="0.01" inputMode="decimal" value={discount} onChange={(e) => onDiscount(e.target.value)} aria-label="Discount" className="ml-auto h-8 w-24 px-2 text-right" /></dd>
        {taxRate > 0 && <><dt className="text-muted">Tax ({+(taxRate * 100).toFixed(3)}%)</dt><dd className="tabular text-right">{usd(t.tax)}</dd></>}
        <dt className="font-semibold">Total</dt><dd className="tabular text-right text-[17px] font-semibold">{usd(t.total)}</dd>
      </dl>
    </div>
  );
}
