"use client";
import { useRouter } from "next/navigation";
import { useOptimistic, useState, useTransition } from "react";
import { Plus } from "lucide-react";
import { Input, Select, Textarea } from "@/components/ui/basic";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Field } from "@/components/backoffice/fields";
import { useRun } from "@/components/backoffice/use-run";
import { switchLocation } from "@/app/(app)/shell-actions";
import { addCompany, setFeature } from "@/lib/company/mutations";
import { FEATURES, TEMPLATES, type FeatureId, type TemplateId } from "@/lib/company/profile";

const ZONES = [["America/New_York", "Eastern"], ["America/Chicago", "Central"], ["America/Denver", "Mountain"], ["America/Phoenix", "Arizona"], ["America/Los_Angeles", "Pacific"], ["America/Anchorage", "Alaska"], ["Pacific/Honolulu", "Hawaii"]];

export function AddCompany({ timezone }: { timezone: string }) {
  const fresh = { name: "", template: "home_service" as TemplateId, about: "", visit: "", locationName: "", timezone, ownerEmail: "" };
  const [open, setOpen] = useState(false);
  const [v, setV] = useState(fresh);
  const { pending, run } = useRun();
  const set = (k: keyof typeof fresh) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => setV({ ...v, [k]: e.target.value });
  const zones = ZONES.some(([z]) => z === timezone) ? ZONES : [[timezone, timezone], ...ZONES];
  return (
    <Dialog open={open} onOpenChange={(o) => { setOpen(o); if (o) setV(fresh); }} title="Add a company" description="You become its owner. Its name and words can be changed later in its settings." trigger={<Button><Plus /> Add a company</Button>}>
      <form className="grid grid-cols-2 gap-3" onSubmit={(e) => { e.preventDefault(); run(() => addCompany(v), () => setOpen(false)); }}>
        <Field label="Company name" className="col-span-2">{(id) => <Input id={id} required maxLength={80} value={v.name} onChange={set("name")} />}</Field>
        <Field label="Start from" hint={TEMPLATES[v.template].hint} className="col-span-2">{(id) => <Select id={id} className="w-full" value={v.template} onChange={set("template")}>{Object.entries(TEMPLATES).map(([k, t]) => <option key={k} value={k}>{t.label}</option>)}</Select>}</Field>
        <Field label="What it does (optional)" hint="Tells its AI what the business is. Start it like “a roofing company that…”" className="col-span-2">{(id) => <Textarea id={id} rows={2} maxLength={1000} value={v.about} onChange={set("about")} />}</Field>
        <Field label="Name of its sales visit (optional)" hint={`Left empty, it is called “${TEMPLATES[v.template].profile.visit}”.`} className="col-span-2">{(id) => <Input id={id} maxLength={80} value={v.visit} onChange={set("visit")} />}</Field>
        <Field label="First location">{(id) => <Input id={id} required maxLength={80} placeholder="City or office" value={v.locationName} onChange={set("locationName")} />}</Field>
        <Field label="Time zone">{(id) => <Select id={id} className="w-full" value={v.timezone} onChange={set("timezone")}>{zones.map(([z, l]) => <option key={z} value={z}>{l}</option>)}</Select>}</Field>
        <Field label="Email of another owner (optional)" hint="This gives them this company and no other." className="col-span-2">{(id) => <Input id={id} type="email" maxLength={200} value={v.ownerEmail} onChange={set("ownerEmail")} />}</Field>
        <Button className="col-span-2" disabled={pending}>{pending ? "Setting it up…" : "Add company"}</Button>
      </form>
    </Dialog>
  );
}

export function FeatureSwitch({ companyId, company, feature, on }: { companyId: string; company: string; feature: FeatureId; on: boolean }) {
  const { pending, run } = useRun();
  const [shown, setShown] = useOptimistic(on);
  return <label className="flex items-center gap-2 text-[14px]"><input type="checkbox" checked={shown} disabled={pending} aria-label={`${FEATURES[feature].label} for ${company}`} onChange={(e) => { const to = e.target.checked; run(() => { setShown(to); return setFeature(companyId, feature, to); }); }} />{FEATURES[feature].label}</label>;
}

export function OpenCompany({ locationId, name }: { locationId: string; name: string }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  return <Button size="sm" variant="secondary" disabled={pending} aria-label={`Open ${name}`} onClick={() => start(async () => { await switchLocation(locationId); router.push("/"); router.refresh(); })}>{pending ? "Opening…" : "Open"}</Button>;
}
