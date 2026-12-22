"use client";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { X } from "lucide-react";
import { Input, Label } from "@/components/ui/basic";
import { Button } from "@/components/ui/button";
import { report } from "@/components/ui/toast";
import { deleteSpend, saveSpend } from "@/lib/server/mutations";
import { saveInstallCost } from "../settings/actions";

export function SpendForm({ sources, month }: { sources: string[]; month: string }) {
  const router = useRouter();
  const [v, setV] = useState({ month, source: "", campaign: "", amount: "" });
  const [pending, start] = useTransition();
  const set = (k: keyof typeof v) => (e: React.ChangeEvent<HTMLInputElement>) => setV({ ...v, [k]: e.target.value });
  return (
    <form className="grid grid-cols-2 items-end gap-3 sm:grid-cols-[10rem_1fr_1fr] [&>div]:min-w-0" onSubmit={(e) => {
      e.preventDefault();
      start(async () => {
        const r = await saveSpend(v);
        report(r);
        if (r.ok) { setV({ ...v, campaign: "", amount: "" }); router.refresh(); }
      });
    }}>
      <div className="space-y-1"><Label htmlFor="sp-month">Month</Label><Input id="sp-month" type="month" value={v.month} max={month} onChange={set("month")} required /></div>
      <div className="space-y-1"><Label htmlFor="sp-source">Source</Label>
        <Input id="sp-source" list="sp-sources" value={v.source} onChange={set("source")} placeholder="Facebook Ads" maxLength={80} required />
        <datalist id="sp-sources">{sources.map((s) => <option key={s} value={s} />)}</datalist>
      </div>
      <div className="space-y-1"><Label htmlFor="sp-campaign">Campaign (optional)</Label><Input id="sp-campaign" value={v.campaign} onChange={set("campaign")} maxLength={120} /></div>
      <div className="space-y-1"><Label htmlFor="sp-amount">Spent ($)</Label><Input id="sp-amount" inputMode="decimal" type="number" min="0" step="0.01" value={v.amount} onChange={set("amount")} required /></div>
      <Button disabled={pending} className="col-span-2 sm:col-span-1 sm:justify-self-start">{pending ? "Saving…" : "Save"}</Button>
      <p className="col-span-full text-[12px] text-muted">Use the same source name your leads show, so cost and leads line up. Saving the same month, source and campaign again replaces the amount.</p>
    </form>
  );
}

export function RemoveSpend({ id, label }: { id: string; label: string }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <Button variant="ghost" size="icon" className="size-7 text-muted" disabled={pending} aria-label={`Remove ${label}`}
      onClick={() => start(async () => { const r = await deleteSpend(id); report(r); if (r.ok) router.refresh(); })}><X /></Button>
  );
}

export function InstallCost({ value, canEdit }: { value: number | null; canEdit: boolean }) {
  const router = useRouter();
  const [v, setV] = useState(value === null ? "" : String(value));
  const [pending, start] = useTransition();
  return (
    <form className="flex items-end gap-2" onSubmit={(e) => { e.preventDefault(); start(async () => { const r = await saveInstallCost(v); report(r); if (r.ok) router.refresh(); }); }}>
      <div className="flex-1 space-y-1"><Label htmlFor="install-cost">Cost per install ($)</Label>
        <Input id="install-cost" type="number" inputMode="decimal" min="0" step="0.01" value={v} onChange={(e) => setV(e.target.value)} disabled={!canEdit} placeholder="1200" /></div>
      {canEdit && <Button variant="secondary" disabled={pending}>{pending ? "Saving…" : "Save"}</Button>}
    </form>
  );
}
