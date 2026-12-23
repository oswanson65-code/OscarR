"use client";
import { useCompany } from "@/components/company";
import { visitKinds } from "@/lib/company/profile";
import { useActionState, useEffect, useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { Input, Label, Select, Td } from "@/components/ui/basic";
import { report } from "@/components/ui/toast";
import type { ActionResult } from "@/lib/server/mutations";
import type { Brand } from "@/lib/auth/context";
import {
  inviteUser, mapStage, setMainPipeline, revokeInvitation, saveBrand, saveLocation, saveTarget, setCalendarKind, updateMembership,
} from "./actions";

function useReport(state: ActionResult | null) {
  useEffect(() => { if (state) report(state); }, [state]);
}

export function BrandForm({ brand }: { brand: Brand }) {
  const [state, action, pending] = useActionState(saveBrand, null);
  useReport(state);
  const [primary, setPrimary] = useState(brand.primaryColor);
  const [accent, setAccent] = useState(brand.accentColor);
  return (
    <form action={action} className="space-y-3">
      <div><Label htmlFor="displayName">Display name</Label><Input id="displayName" name="displayName" defaultValue={brand.displayName} required maxLength={80} /></div>
      <div className="grid grid-cols-2 gap-3">
        <div>
          <Label htmlFor="primaryColor">Primary color</Label>
          <div className="flex gap-2">
            <input type="color" aria-label="Pick primary color" value={primary} onChange={(e) => setPrimary(e.target.value)} className="h-9 w-10 rounded border" />
            <Input id="primaryColor" name="primaryColor" value={primary} onChange={(e) => setPrimary(e.target.value)} pattern="#[0-9a-fA-F]{6}" />
          </div>
        </div>
        <div>
          <Label htmlFor="accentColor">Accent color</Label>
          <div className="flex gap-2">
            <input type="color" aria-label="Pick accent color" value={accent} onChange={(e) => setAccent(e.target.value)} className="h-9 w-10 rounded border" />
            <Input id="accentColor" name="accentColor" value={accent} onChange={(e) => setAccent(e.target.value)} pattern="#[0-9a-fA-F]{6}" />
          </div>
        </div>
      </div>
      <div><Label htmlFor="logoUrl">Logo URL (https, optional)</Label><Input id="logoUrl" name="logoUrl" type="url" defaultValue={brand.logoUrl ?? ""} placeholder="https://..." /></div>
      <Button type="submit" disabled={pending}>{pending ? "Saving..." : "Save brand"}</Button>
    </form>
  );
}

export function LocationForm({ l }: { l: { name: string; timezone: string; qs: string; qe: string; zips: string[] } }) {
  const [state, action, pending] = useActionState(saveLocation, null);
  useReport(state);
  const zones = typeof Intl.supportedValuesOf === "function" ? Intl.supportedValuesOf("timeZone").filter((z) => z.startsWith("America/")) : [l.timezone];
  return (
    <form action={action} className="space-y-3">
      <div><Label htmlFor="name">Location name</Label><Input id="name" name="name" defaultValue={l.name} required maxLength={80} /></div>
      <div>
        <Label htmlFor="timezone">Time zone</Label>
        <Select id="timezone" name="timezone" defaultValue={l.timezone} className="w-full">
          {(zones.includes(l.timezone) ? zones : [l.timezone, ...zones]).map((z) => <option key={z} value={z}>{z}</option>)}
        </Select>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <div><Label htmlFor="quietStart">Quiet hours start</Label><Input id="quietStart" name="quietStart" type="time" defaultValue={l.qs} required /></div>
        <div><Label htmlFor="quietEnd">Quiet hours end</Label><Input id="quietEnd" name="quietEnd" type="time" defaultValue={l.qe} required /></div>
      </div>
      <div><Label htmlFor="zips">Service ZIP codes</Label><Input id="zips" name="zips" defaultValue={l.zips.join(", ")} placeholder="28202, 28203, ..." /></div>
      <Button type="submit" disabled={pending}>{pending ? "Saving..." : "Save location"}</Button>
    </form>
  );
}

export function StageSelect({ id, value, options }: { id: string; value: string; options: { v: string; l: string }[] }) {
  const [v, setV] = useState(value);
  const [pending, start] = useTransition();
  return (
    <Select value={v} disabled={pending} aria-label="Steady stage" onChange={(e) => {
      const next = e.target.value; const prev = v; setV(next);
      start(async () => { const r = await mapStage(id, next); report(r); if (!r.ok) setV(prev); });
    }}>
      <option value="">Not mapped</option>
      {options.map((o) => <option key={o.v} value={o.v}>{o.l}</option>)}
    </Select>
  );
}

export function MainPipelineSelect({ value, options }: { value: string; options: { v: string; l: string }[] }) {
  const [v, setV] = useState(value);
  const [pending, start] = useTransition();
  return (
    <Select value={v} disabled={pending} aria-label="Main pipeline" onChange={(e) => {
      const next = e.target.value; const prev = v; setV(next);
      start(async () => { const r = await setMainPipeline(next); report(r); if (!r.ok) setV(prev); });
    }}>
      {!v && <option value="">Choose one</option>}
      {options.map((o) => <option key={o.v} value={o.v}>{o.l}</option>)}
    </Select>
  );
}

export function CalendarKindSelect({ id, value }: { id: string; value: string }) {
  const { company } = useCompany();
  const kinds = visitKinds(company);
  const [v, setV] = useState(value);
  const [pending, start] = useTransition();
  return (
    <Select value={v} disabled={pending} aria-label="Calendar type" onChange={(e) => {
      const next = e.target.value; const prev = v; setV(next);
      start(async () => { const r = await setCalendarKind(id, next); report(r); if (!r.ok) setV(prev); });
    }}>
      <option value="water_test">{kinds.water_test}</option><option value="installation">{kinds.installation}</option>
      <option value="service">Service</option><option value="other">Other</option>
    </Select>
  );
}

export function TargetInput({ metricId, initial, suffix }: { metricId: string; initial: string; suffix: string }) {
  const [v, setV] = useState(initial);
  const [saved, setSaved] = useState(initial);
  const [pending, start] = useTransition();
  const commit = () => {
    if (v.trim() === saved.trim()) return;
    start(async () => { const r = await saveTarget(metricId, v); report(r); if (r.ok) setSaved(v); });
  };
  return (
    <div className="flex items-center gap-2">
      <Input value={v} onChange={(e) => setV(e.target.value)} onBlur={commit} onKeyDown={(e) => e.key === "Enter" && commit()}
        inputMode="decimal" className="w-28" disabled={pending} aria-label="Monthly target" />
      {suffix && <span className="text-xs text-muted">{suffix}</span>}
    </div>
  );
}

export function InviteForm({ roles, isOwner, locationName }: { roles: { v: string; l: string }[]; isOwner: boolean; locationName: string }) {
  const [state, action, pending] = useActionState(inviteUser, null);
  useReport(state);
  return (
    <form action={action} className="flex flex-wrap items-end gap-3">
      <div className="min-w-56 flex-1"><Label htmlFor="email">Email</Label><Input id="email" name="email" type="email" required /></div>
      <div className="flex flex-col">
        <Label htmlFor="role">Role</Label>
        <Select id="role" name="role" defaultValue="sales_rep">
          {roles.filter((r) => isOwner || r.v !== "owner").map((r) => <option key={r.v} value={r.v}>{r.l}</option>)}
        </Select>
      </div>
      <div className="flex flex-col">
        <Label htmlFor="scope">Access to</Label>
        <Select id="scope" name="scope" defaultValue="location">
          <option value="location">{locationName} only</option><option value="organization">All locations</option>
        </Select>
      </div>
      <Button type="submit" disabled={pending}>{pending ? "Inviting..." : "Invite"}</Button>
    </form>
  );
}

export function MembershipControls({ id, role, active, self, roles, canOwner }: {
  id: string; role: string; active: boolean; self: boolean; roles: { v: string; l: string }[]; canOwner: boolean;
}) {
  const [pending, start] = useTransition();
  const locked = self || (role === "owner" && !canOwner);
  return (
    <>
      <Td>
        <Select defaultValue={role} disabled={pending || locked} aria-label="Role"
          onChange={(e) => start(async () => report(await updateMembership(id, { role: e.target.value })))}>
          {roles.filter((r) => canOwner || r.v !== "owner" || r.v === role).map((r) => <option key={r.v} value={r.v}>{r.l}</option>)}
        </Select>
      </Td>
      <Td>
        {self ? <span className="text-xs text-muted">You</span> : (
          <Button variant={active ? "ghost" : "secondary"} size="sm" disabled={pending || locked}
            onClick={() => start(async () => report(await updateMembership(id, { active: !active })))}>
            {active ? "Deactivate" : "Reactivate"}
          </Button>
        )}
      </Td>
    </>
  );
}

export function RevokeInvite({ id }: { id: string }) {
  const [pending, start] = useTransition();
  return <Button variant="ghost" size="sm" disabled={pending} onClick={() => start(async () => report(await revokeInvitation(id)))}>Revoke</Button>;
}
