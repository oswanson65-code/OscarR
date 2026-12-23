"use client";
import { useState } from "react";
import { Plus } from "lucide-react";
import { Card, CardBody, Input, Select } from "@/components/ui/basic";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { ContactPicker, Field, PersonSelect } from "@/components/backoffice/fields";
import { useRun } from "@/components/backoffice/use-run";
import type { ContactHit } from "@/lib/backoffice/mutations";
import type { Person } from "@/lib/backoffice/queries";
import { addDeal, closeDeal, editDeal, reopenDeal } from "@/lib/own/pipeline-mutations";

export function NewDealButton({ stages, people }: { stages: { id: string; name: string }[]; people: Person[] }) {
  const empty = { contact: null as ContactHit | null, stageId: stages[0]?.id ?? "", value: "", owner: null as string | null };
  const [open, setOpen] = useState(false);
  const [v, setV] = useState(empty);
  const { pending, run } = useRun();
  return (
    <Dialog open={open} onOpenChange={setOpen} title="New deal" trigger={<Button><Plus /> New deal</Button>}>
      <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); run(() => addDeal({ contactId: v.contact?.id as string, stageId: v.stageId, value: v.value, owner: v.owner ?? "" }), () => { setOpen(false); setV(empty); }); }}>
        <Field label="Customer">{() => <ContactPicker value={v.contact} onChange={(contact) => setV({ ...v, contact })} />}</Field>
        <Field label="Stage">{(id) => <Select id={id} className="w-full" value={v.stageId} onChange={(e) => setV({ ...v, stageId: e.target.value })}>{stages.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</Select>}</Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Value ($)">{(id) => <Input id={id} inputMode="decimal" value={v.value} onChange={(e) => setV({ ...v, value: e.target.value })} />}</Field>
          <Field label="Owner">{(id) => <PersonSelect id={id} people={people} value={v.owner} onChange={(owner) => setV({ ...v, owner })} />}</Field>
        </div>
        <div className="flex justify-end"><Button disabled={pending || !v.contact}>{pending ? "Adding…" : "Add deal"}</Button></div>
      </form>
    </Dialog>
  );
}

const REASONS = ["Too expensive", "Chose someone else", "Not ready yet", "Could not reach them", "They did not need it", "Renting or moving"];
export function DealFields({ id, value, owner, people, onDone }: { id: string; value: number; owner: string | null; people: Person[]; onDone: () => void }) {
  const [v, setV] = useState({ value: String(value || ""), owner });
  const [reason, setReason] = useState("");
  const { pending, run } = useRun();
  return (
    <div className="space-y-4 border-t pt-3">
      <form className="grid grid-cols-2 gap-3" onSubmit={(e) => { e.preventDefault(); run(() => editDeal({ id, value: v.value, owner: v.owner ?? "" }), onDone); }}>
        <Field label="Value ($)">{(fid) => <Input id={fid} inputMode="decimal" value={v.value} onChange={(e) => setV({ ...v, value: e.target.value })} />}</Field>
        <Field label="Owner">{(fid) => <PersonSelect id={fid} people={people} value={v.owner} onChange={(o) => setV({ ...v, owner: o })} />}</Field>
        <div className="col-span-2 flex justify-end"><Button variant="secondary" disabled={pending}>Save value and owner</Button></div>
      </form>
      <form className="flex items-end gap-2 border-t pt-3" onSubmit={(e) => { e.preventDefault(); run(() => closeDeal(id, reason), onDone); }}>
        <Field label="Lost it? Say why" className="flex-1">{(fid) => <><Input id={fid} list={`${fid}-r`} required maxLength={200} value={reason} onChange={(e) => setReason(e.target.value)} /><datalist id={`${fid}-r`}>{REASONS.map((r) => <option key={r} value={r} />)}</datalist></>}</Field>
        <Button variant="secondary" disabled={pending}>Mark as lost</Button>
      </form>
    </div>
  );
}

export function ClosedDeals({ deals, canEdit }: { deals: { id: string; name: string; status: string; reason: string | null; value: string; when: string }[]; canEdit: boolean }) {
  const { pending, run } = useRun();
  return (
    <Card className="mt-5"><CardBody className="pt-4">
      <h2 className="mb-2 text-[14px] font-semibold">Recently closed</h2>
      <ul className="divide-y text-[13px]">{deals.map((d) => (
        <li key={d.id} className="flex flex-wrap items-center gap-2 py-2"><span className="font-medium">{d.name}</span><span className="text-muted">{d.status === "won" ? "Won" : "Lost"}{d.reason ? `: ${d.reason}` : ""} · {d.value} · {d.when}</span>
          {canEdit && <Button size="sm" variant="ghost" className="ml-auto" disabled={pending} aria-label={`Reopen ${d.name}`} onClick={() => run(() => reopenDeal(d.id))}>Reopen</Button>}</li>
      ))}</ul>
    </CardBody></Card>
  );
}
