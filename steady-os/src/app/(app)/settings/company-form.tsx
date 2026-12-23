"use client";
import { useState } from "react";
import { Badge, Card, CardBody, CardHeader, CardTitle, Input, Select, Textarea } from "@/components/ui/basic";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/backoffice/fields";
import { useRun } from "@/components/backoffice/use-run";
import { FIELD_KINDS, type CustomField, type FieldKind } from "@/lib/company/fields";
import { removeField, saveField, saveProfile } from "@/lib/company/mutations";
import { words, type Profile } from "@/lib/company/profile";

type TextKey = { [K in keyof Profile]: Profile[K] extends string ? K : never }[keyof Profile];
type Row = { k: TextKey; label: string; hint?: string; long?: boolean };
const VISIT: Row[] = [
  { k: "visit", label: "Name of your sales visit", hint: "For example consultation, inspection or survey. Used in menus, stages, reminders and reports." },
  { k: "visitOffer", label: "How you offer it to a new lead", hint: "Completes “We'd love to set up your …”" },
  { k: "visitPitch", label: "One line on why it is worth it (optional)" },
  { k: "install", label: "Name of the main job", hint: "For example installation, repair or treatment." },
];
const WORDS: Row[] = [
  { k: "topic", label: "What customers ask about", hint: "Completes “Any questions about …”" },
  { k: "work", label: "Your kind of work (optional)", hint: "Completes “your … estimate”" },
  { k: "bookingIntro", label: "Booking page: what happens on the visit", long: true },
  { k: "concernsQuestion", label: "Booking page: question about what they need" },
  { k: "concernsLabel", label: "What that answer is called on a lead" },
  { k: "concernsExample", label: "Example shown in that box" },
  { k: "serviceWords", label: "Words that show a lead is serious (optional)", hint: "Separate them with commas. A lead who uses one gets a higher score.", long: true },
];
const FORMS: Row[] = [
  { k: "estimateExample", label: "Example estimate title" }, { k: "jobExample", label: "Example job title" },
  { k: "planName", label: "Usual name of a service plan" }, { k: "planVisit", label: "Usual name of a plan visit" },
];
const AI: Row[] = [
  { k: "about", label: "What the company is and does", hint: "Completes “the CRM of this company, …”", long: true },
  { k: "voice", label: "How it works and sounds", long: true },
  { k: "aiRules", label: "What the AI must never say (optional)", long: true },
];

export function CompanyForm({ profile, fields }: { profile: Profile; fields: CustomField[] }) {
  const [v, setV] = useState(profile);
  const { pending, run } = useRun();
  const w = words({ profile: { ...v, visit: v.visit || "visit" } });
  const rows = (list: Row[]) => list.map((r) => (
    <Field key={r.k} label={r.label} hint={r.hint}>{(id) => {
      const p = { id, value: v[r.k], onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setV({ ...v, [r.k]: e.target.value }) };
      return r.long ? <Textarea rows={3} maxLength={1000} {...p} /> : <Input maxLength={200} {...p} />;
    }}</Field>
  ));
  return (
    <div className="grid items-start gap-4 lg:grid-cols-2">
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); run(() => saveProfile(v)); }}>
        <Card><CardHeader><CardTitle>Your visit</CardTitle></CardHeader><CardBody className="space-y-3">
          {rows(VISIT)}
          <label className="flex items-center gap-2 text-[14px]"><input type="checkbox" checked={v.visitFree} onChange={(e) => setV({ ...v, visitFree: e.target.checked })} />The visit is free</label>
          <p className="rounded-xl bg-surface-muted/60 px-3 py-2 text-[13px]">A reminder will say: “…is coming by Tuesday at 2:00 PM for your {w.freeVisit}.”</p>
          <p className="text-[12.5px] text-muted">Messages you already saved under Booking and messages keep their own words. Change those there.</p>
        </CardBody></Card>
        <Card><CardHeader><CardTitle>Your words</CardTitle></CardHeader><CardBody className="space-y-3">{rows(WORDS)}</CardBody></Card>
        <Card><CardHeader><CardTitle>Your forms</CardTitle></CardHeader><CardBody className="grid gap-3 sm:grid-cols-2">{rows(FORMS)}</CardBody></Card>
        <Card><CardHeader><CardTitle>What the AI knows about you</CardTitle></CardHeader><CardBody className="space-y-3">{rows(AI)}</CardBody></Card>
        <Button className="w-full" disabled={pending}>{pending ? "Saving…" : "Save"}</Button>
      </form>
      <Fields fields={fields} />
    </div>
  );
}

const EMPTY = { id: null as string | null, label: "", kind: "text" as FieldKind, options: "" };

function Fields({ fields }: { fields: CustomField[] }) {
  const [v, setV] = useState(EMPTY);
  const { pending, run } = useRun();
  const save = () => saveField({ id: v.id, label: v.label, kind: v.kind, options: v.options.split("\n").map((o) => o.trim()).filter(Boolean) });
  return (
    <Card>
      <CardHeader><CardTitle>Extra customer fields</CardTitle></CardHeader>
      <CardBody className="space-y-3">
        <p className="text-[13px] text-muted">Anything your business needs to know about a customer that isn&apos;t here yet. Each field shows on every customer&apos;s page.</p>
        <ul className="divide-y text-[14px]">
          {fields.map((f) => (
            <li key={f.id} className="flex flex-wrap items-center gap-2 py-2">
              <span className="font-medium">{f.label}</span><Badge>{FIELD_KINDS[f.kind]}</Badge>
              <span className="ml-auto flex gap-1">
                <Button type="button" size="sm" variant="ghost" aria-label={`Edit ${f.label}`} onClick={() => setV({ id: f.id, label: f.label, kind: f.kind, options: f.options.join("\n") })}>Edit</Button>
                <Button type="button" size="sm" variant="ghost" disabled={pending} aria-label={`Remove ${f.label}`} onClick={() => run(() => removeField(f.id), () => v.id === f.id && setV(EMPTY))}>Remove</Button>
              </span>
            </li>
          ))}
          {fields.length === 0 && <li className="py-2 text-muted">None yet.</li>}
        </ul>
        <form className="grid gap-3 border-t pt-3 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); run(save, () => setV(EMPTY)); }}>
          <Field label={v.id ? "Field name" : "Add a field"}>{(id) => <Input id={id} required maxLength={80} placeholder="Name" value={v.label} onChange={(e) => setV({ ...v, label: e.target.value })} />}</Field>
          <Field label="Type of answer">{(id) => <Select id={id} className="w-full" disabled={!!v.id} value={v.kind} onChange={(e) => setV({ ...v, kind: e.target.value as FieldKind })}>{Object.entries(FIELD_KINDS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</Select>}</Field>
          {v.kind === "choice" && <Field label="Choices, one per line" className="sm:col-span-2">{(id) => <Textarea id={id} rows={4} required value={v.options} onChange={(e) => setV({ ...v, options: e.target.value })} />}</Field>}
          <span className="flex gap-2 sm:col-span-2"><Button disabled={pending}>{v.id ? "Save field" : "Add field"}</Button>{v.id && <Button type="button" variant="ghost" onClick={() => setV(EMPTY)}>Cancel</Button>}</span>
        </form>
      </CardBody>
    </Card>
  );
}
