"use client";
import { useCompany } from "@/components/company";
import { useState } from "react";
import { Pencil, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input, Select, Textarea } from "@/components/ui/basic";
import { Dialog } from "@/components/ui/dialog";
import { Field } from "@/components/backoffice/fields";
import { useRun } from "@/components/backoffice/use-run";
import { savePriceItem } from "@/lib/backoffice/mutations";
import type { PriceItem } from "@/lib/backoffice/queries";
import { CATEGORIES } from "@/lib/backoffice/types";

export function ItemButton({ item }: { item?: PriceItem }) {
  const { t } = useCompany();
  const start = () => ({ name: item?.name ?? "", description: item?.description ?? "", category: (item?.category ?? "equipment") as keyof typeof CATEGORIES, price: item ? String(item.price) : "", cost: item?.cost == null ? "" : String(item.cost), taxable: item?.taxable ?? true, active: item?.active ?? true });
  const [open, setOpen] = useState(false);
  const [v, setV] = useState(start);
  const { pending, run } = useRun();
  return (
    <Dialog open={open} onOpenChange={(o) => { setOpen(o); if (o) setV(start()); }} title={item ? "Edit item" : "New item"}
      trigger={item ? <Button variant="ghost" size="icon" className="text-muted" aria-label={`Edit ${item.name}`}><Pencil /></Button> : <Button><Plus /> New item</Button>}>
      <form className="grid grid-cols-2 gap-3" onSubmit={(e) => { e.preventDefault(); run(() => savePriceItem({ id: item?.id ?? null, ...v }), () => setOpen(false)); }}>
        <Field label="Name" className="col-span-2">{(id) => <Input id={id} value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} maxLength={160} required />}</Field>
        <Field label="Description the customer sees" className="col-span-2">{(id) => <Textarea id={id} rows={2} value={v.description} onChange={(e) => setV({ ...v, description: e.target.value })} maxLength={1000} />}</Field>
        <Field label="Price ($)">{(id) => <Input id={id} type="number" min="0" step="0.01" inputMode="decimal" value={v.price} onChange={(e) => setV({ ...v, price: e.target.value })} required />}</Field>
        <Field label="Your cost ($, optional)">{(id) => <Input id={id} type="number" min="0" step="0.01" inputMode="decimal" value={v.cost} onChange={(e) => setV({ ...v, cost: e.target.value })} />}</Field>
        <Field label="Category" className="col-span-2">{(id) => <Select id={id} className="w-full" value={v.category} onChange={(e) => setV({ ...v, category: e.target.value as keyof typeof CATEGORIES })}>{Object.entries(CATEGORIES).map(([k, l]) => <option key={k} value={k}>{t(l)}</option>)}</Select>}</Field>
        <label className="flex items-center gap-2 text-[13.5px]"><input type="checkbox" checked={v.taxable} onChange={(e) => setV({ ...v, taxable: e.target.checked })} /> Charge sales tax</label>
        {item && <label className="flex items-center gap-2 text-[13.5px]"><input type="checkbox" checked={v.active} onChange={(e) => setV({ ...v, active: e.target.checked })} /> Still sold</label>}
        <Button className="col-span-2" disabled={pending}>{pending ? "Saving…" : "Save item"}</Button>
      </form>
    </Dialog>
  );
}
