"use client";
import { useCompany } from "@/components/company";
import { useRouter, useSearchParams } from "next/navigation";
import { useActionState, useEffect, useState, useTransition } from "react";
import { DropdownMenu } from "radix-ui";
import { MoreHorizontal, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input, Label, Select, Textarea } from "@/components/ui/basic";
import { Dialog } from "@/components/ui/dialog";
import { report, toast } from "@/components/ui/toast";
import { assignContact, createLead, logContactAttempt, setLeadStatus, type ActionResult } from "@/lib/server/mutations";

export function LeadFilters({ status, days, q, source, sources }: { status: string; days: number; q: string; source: string; sources: string[] }) {
  const router = useRouter();
  const sp = useSearchParams();
  const { t } = useCompany();
  const [text, setText] = useState(q);
  const set = (k: string, v: string) => {
    const p = new URLSearchParams(sp.toString());
    if (v) p.set(k, v); else p.delete(k);
    router.replace(`/leads?${p.toString()}`);
  };
  useEffect(() => {
    const timer = setTimeout(() => text !== q && set("q", text), 300);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text]);
  return (
    <div className="mb-3 flex flex-wrap items-center gap-2">
      <Input value={text} onChange={(e) => setText(e.target.value)} placeholder="Search name, phone or email" className="w-full sm:w-64" aria-label="Search leads" />
      <Select value={status} onChange={(e) => set("status", e.target.value === "all" ? "" : e.target.value)} aria-label="Contact status">
        <option value="all">All statuses</option><option value="uncontacted">Not contacted</option><option value="contacted">Contacted</option><option value="booked">{t("Water test booked")}</option><option value="not_leads">Not leads (set aside)</option>
      </Select>
      <Select value={String(days)} onChange={(e) => set("days", e.target.value)} aria-label="Created within">
        <option value="7">Last 7 days</option><option value="30">Last 30 days</option><option value="90">Last 90 days</option><option value="365">Last 12 months</option>
      </Select>
      <Select value={source} onChange={(e) => set("source", e.target.value)} aria-label="Lead source">
        <option value="">All sources</option>
        {sources.map((s) => <option key={s} value={s}>{s}</option>)}
      </Select>
    </div>
  );
}

export function NewLeadButton({ startOpen = false }: { startOpen?: boolean }) {
  const { company, t } = useCompany();
  const [open, setOpenState] = useState(startOpen);
  const router = useRouter();
  // Opened from the Create button: closing clears the link, so Create can open it again.
  const setOpen = (o: boolean) => { setOpenState(o); if (!o && startOpen) router.replace("/leads"); };
  const [state, action, pending] = useActionState<ActionResult | null, FormData>(async (prev, form) => {
    const r = await createLead(prev, form);
    if (r.ok) { report(r); setOpen(false); router.refresh(); }
    return r;
  }, null);
  return (
    <Dialog open={open} onOpenChange={setOpen} title="New lead" description={company.features.gohighlevel ? t("Creates the contact in Steady CRM and in GoHighLevel.") : undefined} trigger={<Button><Plus /> New lead</Button>}>
      <form action={action} className="space-y-3">
        <div className="grid grid-cols-2 gap-3">
          <div className="space-y-1"><Label htmlFor="firstName">First name</Label><Input id="firstName" name="firstName" required maxLength={80} /></div>
          <div className="space-y-1"><Label htmlFor="lastName">Last name</Label><Input id="lastName" name="lastName" maxLength={80} /></div>
          <div className="space-y-1"><Label htmlFor="phone">Phone</Label><Input id="phone" name="phone" type="tel" maxLength={30} /></div>
          <div className="space-y-1"><Label htmlFor="email">Email</Label><Input id="email" name="email" type="email" maxLength={200} /></div>
          <div className="space-y-1"><Label htmlFor="postalCode">ZIP code</Label><Input id="postalCode" name="postalCode" maxLength={10} /></div>
          <div className="space-y-1"><Label htmlFor="source">Source</Label>
            <Select id="source" name="source" className="w-full" defaultValue="Phone call">
              {["Phone call", "Referral", "Door hanger / QR code", "Website form", "Google Business Profile", "Walk-in or event", "Manual entry"].map((s) => <option key={s}>{s}</option>)}
            </Select>
          </div>
        </div>
        <div className="space-y-1"><Label htmlFor="concerns">{company.profile.concernsLabel}</Label><Textarea id="concerns" name="concerns" rows={2} maxLength={2000} placeholder={company.profile.concernsExample} /></div>
        <label className="flex items-start gap-2 text-[13px]">
          <input type="checkbox" name="smsConsent" className="mt-0.5" />
          <span>The customer agreed to receive text messages from {company.name}{company.name.endsWith(".") ? "" : "."}</span>
        </label>
        {state && !state.ok && <p role="alert" className="text-[13px] text-danger">{state.error}</p>}
        <div className="flex justify-end gap-2"><Button type="button" variant="secondary" onClick={() => setOpen(false)}>Cancel</Button><Button disabled={pending}>{pending ? "Saving…" : "Create lead"}</Button></div>
      </form>
    </Dialog>
  );
}

export function LeadRowActions({ contactId, owner, users }: { contactId: string; owner: string | null; users: { ghl_id: string; name: string | null }[] }) {
  const { company } = useCompany();
  const router = useRouter();
  const [pending, start] = useTransition();
  const run = (fn: () => Promise<ActionResult>) => start(async () => { const r = await fn(); report(r); if (r.ok) router.refresh(); });
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild><Button variant="ghost" size="icon" aria-label="Lead actions" disabled={pending}><MoreHorizontal /></Button></DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content align="end" className="z-50 min-w-52 rounded-md border bg-surface p-1 text-[13px] shadow-lg">
          <DropdownMenu.Label className="px-2 py-1 text-[11px] text-muted">Log a call</DropdownMenu.Label>
          {([["no_answer", "No answer"], ["left_voicemail", "Left voicemail"], ["reached", "Reached the customer"]] as const).map(([k, l]) => (
            <DropdownMenu.Item key={k} onSelect={() => run(() => logContactAttempt(contactId, k))} className="cursor-pointer rounded px-2 py-1.5 outline-none data-[highlighted]:bg-surface-muted">{l}</DropdownMenu.Item>
          ))}
          <DropdownMenu.Separator className="my-1 h-px bg-border" />
          <DropdownMenu.Item onSelect={() => run(() => setLeadStatus(contactId, false))} className="cursor-pointer rounded px-2 py-1.5 outline-none data-[highlighted]:bg-surface-muted">Not a lead</DropdownMenu.Item>
          <DropdownMenu.Separator className="my-1 h-px bg-border" />
          <DropdownMenu.Label className="px-2 py-1 text-[11px] text-muted">Assign to</DropdownMenu.Label>
          {users.length === 0 && <div className="px-2 py-1.5 text-muted">{company.features.gohighlevel ? "No GoHighLevel users synced yet" : "Add your team under Settings, Users"}</div>}
          {users.map((u) => (
            <DropdownMenu.Item key={u.ghl_id} onSelect={() => u.ghl_id === owner ? toast("Already assigned") : run(() => assignContact(contactId, u.ghl_id))} className="cursor-pointer rounded px-2 py-1.5 outline-none data-[highlighted]:bg-surface-muted">
              {u.name ?? u.ghl_id}{u.ghl_id === owner ? " ✓" : ""}
            </DropdownMenu.Item>
          ))}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}
