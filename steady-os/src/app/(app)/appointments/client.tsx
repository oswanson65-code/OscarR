"use client";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/basic";
import { Dialog } from "@/components/ui/dialog";
import { ContactPicker, Field } from "@/components/backoffice/fields";
import { useRun } from "@/components/backoffice/use-run";
import { useCompany } from "@/components/company";
import { visitKinds } from "@/lib/company/profile";
import type { ContactHit } from "@/lib/backoffice/mutations";
import { saveVisit, setVisitStatus } from "@/lib/own/mutations";

export type Visit = { id: string; contact: ContactHit | null; kind: "water_test" | "installation" | "service" | "other"; day: string; time: string; minutes: number; address: string; person: string };

/** Book a visit, or change one that was booked here. */
export function VisitDialog({ visit, people, today }: { visit?: Visit; people: { id: string; name: string }[]; today: string }) {
  const fresh: Visit = visit ?? { id: "", contact: null, kind: "water_test", day: today, time: "09:00", minutes: 60, address: "", person: "" };
  const [open, setOpen] = useState(false);
  const [v, setV] = useState(fresh);
  const [overlapOk, setOverlap] = useState(false);
  const { pending, run } = useRun();
  const { company } = useCompany();
  const set = (k: "kind" | "day" | "time" | "minutes" | "address" | "person") => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setV({ ...v, [k]: e.target.value });
  return (
    <Dialog open={open} onOpenChange={(o) => { setOpen(o); if (o) { setV(fresh); setOverlap(false); } }} title={visit ? "Change this visit" : "Book a visit"}
      trigger={visit ? <Button size="sm" variant="ghost">Change</Button> : <Button size="sm">Book a visit</Button>}>
      <form className="grid grid-cols-2 gap-3" onSubmit={(e) => { e.preventDefault(); run(() => saveVisit({ ...v, id: visit?.id ?? null, contactId: v.contact?.id ?? "", overlapOk }), () => setOpen(false)); }}>
        <div className="col-span-2 space-y-1"><span className="text-[13px] font-medium">Customer</span><ContactPicker value={v.contact} onChange={(contact) => setV({ ...v, contact })} /></div>
        <Field label="Type">{(id) => <Select id={id} value={v.kind} onChange={set("kind")}>{Object.entries(visitKinds(company)).map(([k, l]) => <option key={k} value={k}>{k === "other" ? "Other" : l}</option>)}</Select>}</Field>
        <Field label="Who is going">{(id) => <Select id={id} value={v.person} onChange={set("person")}><option value="">Not decided</option>{people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</Select>}</Field>
        <Field label="Date" className="col-span-2">{(id) => <Input id={id} type="date" value={v.day} onChange={set("day")} required />}</Field>
        <Field label="Time">{(id) => <Input id={id} type="time" value={v.time} onChange={set("time")} required />}</Field>
        <Field label="Length (minutes)">{(id) => <Input id={id} type="number" min="15" max="720" value={v.minutes} onChange={set("minutes")} required />}</Field>
        <Field label="Address" className="col-span-2">{(id) => <Input id={id} maxLength={300} value={v.address} onChange={set("address")} />}</Field>
        <label className="col-span-2 flex items-center gap-2 text-[13.5px]"><input type="checkbox" checked={overlapOk} onChange={(e) => setOverlap(e.target.checked)} />Book it even if something else is at that time</label>
        <Button className="col-span-2" disabled={pending}>{pending ? "Saving…" : visit ? "Save changes" : "Book it"}</Button>
      </form>
    </Dialog>
  );
}

export function VisitStatus({ id, status, past }: { id: string; status: string; past: boolean }) {
  const { pending, run } = useRun();
  const go = (to: Parameters<typeof setVisitStatus>[1], label: string) => <Button key={to} size="sm" variant="ghost" disabled={pending} onClick={() => run(() => setVisitStatus(id, to))}>{label}</Button>;
  if (status === "cancelled" || status === "showed") return null;
  return <>{status === "booked" && !past && go("confirmed", "Confirm")}{past && go("showed", "Done")}{past && status !== "noshow" && go("noshow", "No-show")}{!past && go("cancelled", "Cancel visit")}</>;
}
