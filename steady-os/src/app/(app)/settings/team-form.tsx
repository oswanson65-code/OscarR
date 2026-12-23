"use client";
import { useState } from "react";
import { Badge, Card, CardBody, CardHeader, CardTitle, Input } from "@/components/ui/basic";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/backoffice/fields";
import { useRun } from "@/components/backoffice/use-run";
import { saveMember, setMemberActive } from "@/lib/own/pipeline-mutations";

export type Member = { id: string; name: string; email: string; active: boolean };

export function TeamList({ people }: { people: Member[] }) {
  const [v, setV] = useState<{ id: string | null; name: string; email: string }>({ id: null, name: "", email: "" });
  const { pending, run } = useRun();
  const clear = () => setV({ id: null, name: "", email: "" });
  return (
    <Card>
      <CardHeader><CardTitle>People you can assign work to</CardTitle></CardHeader>
      <CardBody className="space-y-3">
        <p className="text-sm text-muted">Leads, deals, visits and jobs can belong to anyone on this list. Being on it does not give someone a sign-in. If they have one, use the same email so their own work shows up for them.</p>
        <ul className="divide-y text-[14px]">
          {people.map((p) => (
            <li key={p.id} className="flex flex-wrap items-center gap-2 py-2">
              <span className="font-medium">{p.name}</span><span className="text-[12.5px] text-muted">{p.email}</span>
              {!p.id.startsWith("own_") && <Badge>From GoHighLevel</Badge>}{!p.active && <Badge tone="warning">Off the list</Badge>}
              <span className="ml-auto flex gap-1">
                {p.id.startsWith("own_") && p.active && <Button type="button" size="sm" variant="ghost" aria-label={`Edit ${p.name}`} onClick={() => setV({ id: p.id, name: p.name, email: p.email })}>Edit</Button>}
                <Button type="button" size="sm" variant="ghost" disabled={pending} aria-label={`${p.active ? "Remove" : "Bring back"} ${p.name}`} onClick={() => run(() => setMemberActive(p.id, !p.active))}>{p.active ? "Remove" : "Bring back"}</Button>
              </span>
            </li>
          ))}
          {people.length === 0 && <li className="py-2 text-muted">Nobody yet.</li>}
        </ul>
        <form className="grid items-end gap-3 border-t pt-3 sm:grid-cols-[1fr_1fr_auto]" onSubmit={(e) => { e.preventDefault(); run(() => saveMember(v), clear); }}>
          <Field label={v.id ? "Name" : "Add someone"}>{(id) => <Input id={id} required maxLength={80} placeholder="Name" value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} />}</Field>
          <Field label="Their email (optional)">{(id) => <Input id={id} type="email" maxLength={200} value={v.email} onChange={(e) => setV({ ...v, email: e.target.value })} />}</Field>
          <span className="flex gap-2">{v.id && <Button type="button" variant="ghost" onClick={clear}>Cancel</Button>}<Button disabled={pending}>{v.id ? "Save" : "Add"}</Button></span>
        </form>
      </CardBody>
    </Card>
  );
}
