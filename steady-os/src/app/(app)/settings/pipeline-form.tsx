"use client";
import { useCompany } from "@/components/company";
import { useState } from "react";
import { ArrowDown, ArrowUp, Plus, Trash2 } from "lucide-react";
import { Badge, Card, CardBody, CardHeader, CardTitle, Input, Select } from "@/components/ui/basic";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Field } from "@/components/backoffice/fields";
import { useRun } from "@/components/backoffice/use-run";
import { savePipeline, setPipelineVia } from "@/lib/own/pipeline-mutations";

export function PipelineHome({ own, ghl }: { own: boolean; ghl: boolean }) {
  const { t } = useCompany();
  const [open, setOpen] = useState(false);
  const { pending, run } = useRun();
  const to = own ? "gohighlevel" : "steady_os";
  return (
    <Card>
      <CardHeader><CardTitle>Where the pipeline is kept</CardTitle><Badge tone={own ? "success" : "neutral"}>{own ? t("Steady CRM") : "GoHighLevel"}</Badge></CardHeader>
      <CardBody className="space-y-3 text-sm text-muted">
        <p>{own
          ? "Stages, deals and new leads' deals are handled here. Changes made to deals in GoHighLevel are ignored."
          : t("Deals are copied from GoHighLevel, and moving a card here moves it there. Move the pipeline to Steady CRM when you're ready to stop using GoHighLevel for deals. Your stages and deals come along.")}</p>
        {(!own || ghl) && (
          <Dialog open={open} onOpenChange={setOpen} title={own ? "Go back to GoHighLevel's pipeline?" : t("Keep the pipeline in Steady CRM?")} trigger={<Button variant="secondary">{own ? "Go back to GoHighLevel" : t("Move the pipeline to Steady CRM")}</Button>}>
            <p className="text-sm">{own
              ? "Deals that came from GoHighLevel will show what GoHighLevel has for them, so changes made to them here can be replaced. Deals made here stay, but they are not added to GoHighLevel."
              : "From now on, every new lead gets a deal here by itself, and moving a deal no longer changes it in GoHighLevel. GoHighLevel workflows that wait for a stage change won't see changes made here. You can switch back."}</p>
            <div className="mt-4 flex justify-end gap-2"><Button variant="ghost" onClick={() => setOpen(false)}>Not now</Button>
              <Button disabled={pending} onClick={() => run(() => setPipelineVia(to), () => setOpen(false))}>{pending ? "Moving…" : own ? "Yes, go back" : "Yes, move it"}</Button></div>
          </Dialog>
        )}
      </CardBody>
    </Card>
  );
}

type Row = { key: string; id: string | null; name: string; means: string; deals: number };
let n = 0;
export function PipelineEditor({ pipeline, stages, meanings }: { pipeline: { id: string; name: string }; stages: { id: string; name: string; steady_stage: string | null; open: number }[]; meanings: { v: string; l: string }[] }) {
  const { t } = useCompany();
  const [name, setName] = useState(pipeline.name);
  const [rows, setRows] = useState<Row[]>(stages.map((s) => ({ key: s.id, id: s.id, name: s.name, means: s.steady_stage ?? "", deals: s.open })));
  const { pending, run } = useRun();
  const set = (i: number, p: Partial<Row>) => setRows(rows.map((r, j) => (j === i ? { ...r, ...p } : r)));
  const move = (i: number, d: 1 | -1) => { const next = [...rows]; [next[i], next[i + d]] = [next[i + d], next[i]]; setRows(next); };
  const moving = stages.filter((s) => s.open > 0 && !rows.some((r) => r.id === s.id));
  return (
    <Card>
      <CardHeader><CardTitle>{pipeline.name}</CardTitle></CardHeader>
      <CardBody>
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); run(() => savePipeline({ id: pipeline.id, name, stages: rows.map(({ id, name, means }) => ({ id, name, means })) })); }}>
          <Field label="Pipeline name" className="max-w-sm">{(id) => <Input id={id} required maxLength={80} value={name} onChange={(e) => setName(e.target.value)} />}</Field>
          <p className="text-[13px] text-muted">“Counts as” tells reports and automatic steps what a stage means. For example, a booked visit moves the deal to the stage that counts as {t("Water test booked")}.</p>
          <ol className="space-y-2">
            {rows.map((r, i) => (
              <li key={r.key} className="grid grid-cols-[1fr_auto] items-center gap-2 rounded-xl border p-2 sm:grid-cols-[1fr_14rem_auto] sm:border-0 sm:p-0">
                <Input aria-label={`Stage ${i + 1} name`} required maxLength={60} value={r.name} onChange={(e) => set(i, { name: e.target.value })} />
                <Select aria-label={`Stage ${i + 1} counts as`} className="col-start-1 w-full sm:col-start-auto" value={r.means} onChange={(e) => set(i, { means: e.target.value })}><option value="">Counts as nothing special</option>{meanings.map((m) => <option key={m.v} value={m.v}>{m.l}</option>)}</Select>
                <span className="col-start-2 row-start-1 flex sm:col-start-auto sm:row-start-auto">
                  <Button type="button" variant="ghost" size="icon" disabled={i === 0} aria-label={`Move ${r.name || "stage"} up`} onClick={() => move(i, -1)}><ArrowUp /></Button>
                  <Button type="button" variant="ghost" size="icon" disabled={i === rows.length - 1} aria-label={`Move ${r.name || "stage"} down`} onClick={() => move(i, 1)}><ArrowDown /></Button>
                  <Button type="button" variant="ghost" size="icon" disabled={rows.length <= 2} aria-label={`Remove ${r.name || "stage"}`} onClick={() => setRows(rows.filter((_, j) => j !== i))}><Trash2 /></Button>
                </span>
              </li>
            ))}
          </ol>
          {moving.length > 0 && <p className="text-[13px] text-warning" role="status">Open deals in {moving.map((s) => `“${s.name}” (${s.open})`).join(", ")} will move to the stage before it when you save.</p>}
          <div className="flex justify-between"><Button type="button" variant="secondary" disabled={rows.length >= 20} onClick={() => setRows([...rows, { key: `new${n++}`, id: null, name: "", means: "", deals: 0 }])}><Plus /> Add a stage</Button>
            <Button disabled={pending}>{pending ? "Saving…" : "Save pipeline"}</Button></div>
        </form>
      </CardBody>
    </Card>
  );
}
