"use client";
import { useCompany } from "@/components/company";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/basic";
import { Dialog } from "@/components/ui/dialog";
import { Confirm } from "@/components/backoffice/actions";
import { ContactPicker, Field, PersonSelect } from "@/components/backoffice/fields";
import { useRun } from "@/components/backoffice/use-run";
import { createPlan, setPlanStatus, type ContactHit } from "@/lib/backoffice/mutations";
import type { Person } from "@/lib/backoffice/queries";

const EVERY = [[1, "Every month"], [2, "Every 2 months"], [3, "Every 3 months"], [6, "Every 6 months"], [12, "Every year"]] as const;

export function NewPlanButton({ contact, people, today, startOpen }: { contact: ContactHit | null; people: Person[]; today: string; startOpen: boolean }) {
  const { company } = useCompany();
  const router = useRouter();
  const [open, setOpenState] = useState(startOpen);
  // Opened from a link: closing clears the link, so the Create button can open it again.
  const setOpen = (o: boolean) => { setOpenState(o); if (!o && startOpen) router.replace("/plans"); };
  const [c, setC] = useState(contact);
  const [v, setV] = useState({ name: company.profile.planName, visitTitle: company.profile.planVisit, price: "", taxable: false, billEvery: "1", visitEvery: "6", startOn: today, visitTime: "", assignee: null as string | null });
  const { pending, run } = useRun();
  const on = (k: "name" | "visitTitle" | "price" | "billEvery" | "visitEvery" | "startOn" | "visitTime") => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setV({ ...v, [k]: e.target.value });
  return (
    <Dialog open={open} onOpenChange={setOpen} title="New service plan" description="Set it once. Bills and visits are created on time without anyone remembering." trigger={<Button><Plus /> New plan</Button>}>
      <form className="grid grid-cols-2 gap-3" onSubmit={(e) => { e.preventDefault(); run(() => createPlan({ ...v, contactId: c?.id ?? null, billEvery: Number(v.billEvery), visitEvery: Number(v.visitEvery) }), () => setOpen(false)); }}>
        <Field label="Customer" className="col-span-2">{() => <ContactPicker value={c} onChange={setC} />}</Field>
        <Field label="Plan name" className="col-span-2">{(id) => <Input id={id} value={v.name} onChange={on("name")} required maxLength={160} />}</Field>
        <Field label="Price per bill ($)">{(id) => <Input id={id} type="number" min="0" step="0.01" inputMode="decimal" value={v.price} onChange={on("price")} required placeholder="39" />}</Field>
        <Field label="Bill">{(id) => <Select id={id} className="w-full" value={v.billEvery} onChange={on("billEvery")}>{EVERY.map(([n, l]) => <option key={n} value={n}>{l}</option>)}</Select>}</Field>
        <Field label="Visit is called">{(id) => <Input id={id} value={v.visitTitle} onChange={on("visitTitle")} required maxLength={160} />}</Field>
        <Field label="Visit">{(id) => <Select id={id} className="w-full" value={v.visitEvery} onChange={on("visitEvery")}>{EVERY.map(([n, l]) => <option key={n} value={n}>{l}</option>)}</Select>}</Field>
        <Field label="Starts">{(id) => <Input id={id} type="date" min={today} value={v.startOn} onChange={on("startOn")} required />}</Field>
        <Field label="Usual visit time" hint="Empty: you pick each time.">{(id) => <Input id={id} type="time" value={v.visitTime} onChange={on("visitTime")} />}</Field>
        <Field label="Technician" className="col-span-2">{(id) => <PersonSelect id={id} people={people} value={v.assignee} onChange={(assignee) => setV({ ...v, assignee })} />}</Field>
        <label className="col-span-2 flex items-center gap-2 text-[13.5px]"><input type="checkbox" checked={v.taxable} onChange={(e) => setV({ ...v, taxable: e.target.checked })} /> Charge sales tax on this plan</label>
        <Button className="col-span-2" disabled={pending}>{pending ? "Starting…" : "Start plan"}</Button>
      </form>
    </Dialog>
  );
}

export function PlanControls({ id, status, today }: { id: string; status: string; today: string }) {
  const [open, setOpen] = useState(false);
  const [until, setUntil] = useState("");
  const { pending, run } = useRun();
  if (status === "cancelled") return null;
  return (
    <div className="flex justify-end gap-1">
      {status === "paused" ? <Button size="sm" variant="secondary" disabled={pending} onClick={() => run(() => setPlanStatus(id, "active"))}>Resume</Button> : (
        <Dialog open={open} onOpenChange={setOpen} title="Pause this plan" description="Nothing is billed or booked while it is paused." trigger={<Button size="sm" variant="secondary" disabled={pending}>Pause</Button>}>
          <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); run(() => setPlanStatus(id, "paused", until || null), () => setOpen(false)); }}>
            <Field label="Resume on (optional)" hint="Leave empty to resume it yourself.">{(fid) => <Input id={fid} type="date" min={today} value={until} onChange={(e) => setUntil(e.target.value)} />}</Field>
            <Button className="w-full">Pause plan</Button>
          </form>
        </Dialog>
      )}
      <Confirm label="Cancel" title="Cancel this plan?" body="No more bills or visits are created. Visits already on the schedule stay there." disabled={pending} onYes={() => run(() => setPlanStatus(id, "cancelled"))} />
    </div>
  );
}
