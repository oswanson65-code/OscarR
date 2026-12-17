"use client";
import Link from "next/link";
import { ScoreBadge } from "@/components/scoring/score-badge";
import { useRouter } from "next/navigation";
import { useMemo, useState, useTransition } from "react";
import { DndContext, PointerSensor, KeyboardSensor, useDraggable, useDroppable, useSensor, useSensors, type DragEndEvent } from "@dnd-kit/core";
import { CSS } from "@dnd-kit/utilities";
import { formatDistanceToNowStrict } from "date-fns";
import { Badge, Input, Label } from "@/components/ui/basic";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { report } from "@/components/ui/toast";
import { moveOpportunity, setNextAction } from "@/lib/server/mutations";
import { cn } from "@/lib/ui/cn";

export type Stage = { id: string; name: string; position: number; steady_stage: string | null };
export type Opp = {
  id: string; name: string | null; stage_id: string | null; value: number; status: string; source: string | null; next_action: string | null;
  next_action_due: Date | null; stage_entered_at: Date | null; sync_state: string; contact_id: string | null; full_name: string | null;
  phone: string | null; email: string | null; owner_name: string | null; last_message_at: Date | null; appt: string | null; score: number | null;
};
type Conv = { stage_id: string; entered: number; advanced: number; avg_days: number | null };

const usd = (n: number) => n.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });

export function Kanban({ stages, opps, conversion, canEdit }: { stages: Stage[]; opps: Opp[]; conversion: Conv[]; canEdit: boolean }) {
  const router = useRouter();
  const [items, setItems] = useState(opps);
  const [, start] = useTransition();
  const [selected, setSelected] = useState<Opp | null>(null);
  // Reset local (optimistic) order whenever the server sends fresh data.
  const [serverOpps, setServerOpps] = useState(opps);
  if (serverOpps !== opps) { setServerOpps(opps); setItems(opps); }
  const [now] = useState(() => Date.now());
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }), useSensor(KeyboardSensor));
  const convBy = useMemo(() => Object.fromEntries(conversion.map((c) => [c.stage_id, c])), [conversion]);

  const onDragEnd = (e: DragEndEvent) => {
    const id = String(e.active.id);
    const to = e.over ? String(e.over.id) : null;
    const opp = items.find((o) => o.id === id);
    if (!to || !opp || opp.stage_id === to) return;
    const before = items;
    setItems(items.map((o) => (o.id === id ? { ...o, stage_id: to, stage_entered_at: new Date(), sync_state: "pending_push" } : o)));
    start(async () => {
      const r = await moveOpportunity(id, to);
      if (!r.ok) { setItems(before); report(r); } else router.refresh();
    });
  };

  return (
    <>
      <DndContext sensors={sensors} onDragEnd={onDragEnd}>
        <div className="flex gap-3 overflow-x-auto pb-3" role="list" aria-label="Pipeline stages">
          {stages.map((s) => {
            const col = items.filter((o) => o.stage_id === s.id);
            const c = convBy[s.id];
            return (
              <Column key={s.id} stage={s} count={col.length} value={col.reduce((a, o) => a + Number(o.value), 0)}
                conv={c && c.entered >= 5 ? c.advanced / c.entered : null} avgDays={c?.avg_days ?? null}>
                {col.map((o) => <Card key={o.id} opp={o} canEdit={canEdit} now={now} onOpen={() => setSelected(o)} />)}
              </Column>
            );
          })}
          {items.some((o) => !o.stage_id) && (
            <div className="w-64 shrink-0 rounded-lg border border-dashed p-2 text-[12px] text-muted">
              {items.filter((o) => !o.stage_id).length} opportunities have a stage that is not in this pipeline yet. Run a sync from Integrations.
            </div>
          )}
        </div>
      </DndContext>
      {selected && <OppDialog opp={selected} canEdit={canEdit} onClose={() => setSelected(null)} />}
    </>
  );
}

function Column({ stage, count, value, conv, avgDays, children }: { stage: Stage; count: number; value: number; conv: number | null; avgDays: number | null; children: React.ReactNode }) {
  const { setNodeRef, isOver } = useDroppable({ id: stage.id });
  return (
    <section ref={setNodeRef} role="listitem" aria-label={stage.name}
      className={cn("flex w-72 shrink-0 flex-col rounded-lg border bg-surface-muted/60", isOver && "border-ring bg-accent/10")}>
      <header className="border-b px-3 py-2">
        <div className="flex items-center justify-between gap-2">
          <h3 className="truncate text-[13px] font-semibold">{stage.name}</h3>
          <span className="tabular text-[12px] text-muted">{count}</span>
        </div>
        <div className="tabular flex justify-between text-[11.5px] text-muted">
          <span>{usd(value)}</span>
          <span title="Share that moved to a later stage (last 180 days, shown once 5+ entered) · average days in stage">
            {conv === null ? "" : `${Math.round(conv * 100)}% advance`}{avgDays !== null ? ` · ${avgDays.toFixed(1)}d avg` : ""}
          </span>
        </div>
      </header>
      <div className="flex min-h-24 flex-col gap-2 p-2">{children}</div>
    </section>
  );
}

function Card({ opp, canEdit, onOpen, now }: { opp: Opp; canEdit: boolean; onOpen: () => void; now: number }) {
  const { attributes, listeners, setNodeRef, transform, isDragging } = useDraggable({ id: opp.id, disabled: !canEdit });
  const days = opp.stage_entered_at ? (now - new Date(opp.stage_entered_at).getTime()) / 86400000 : null;
  const [apptStatus, apptAt] = opp.appt?.split("|") ?? [];
  const overdue = opp.next_action_due && new Date(opp.next_action_due).getTime() < now;
  return (
    <article ref={setNodeRef} style={{ transform: CSS.Translate.toString(transform) }} {...listeners} {...attributes}
      className={cn("cursor-grab rounded-md border bg-surface p-2.5 text-[12.5px] shadow-sm active:cursor-grabbing", isDragging && "z-10 opacity-80 shadow-lg")}>
      <div className="flex items-start justify-between gap-2">
        <button onClick={onOpen} onPointerDown={(e) => e.stopPropagation()} className="text-left text-[13px] font-medium hover:underline">
          {opp.full_name ?? opp.name ?? "Unnamed"}
        </button>
        <span className="tabular shrink-0 font-medium">{usd(Number(opp.value))}</span>
      </div>
      <div className="mt-0.5 truncate text-muted">{[opp.phone, opp.email].filter(Boolean).join(" · ") || "No contact details"}</div>
      <div className="mt-1.5 flex flex-wrap gap-1">
        {opp.score != null && <ScoreBadge score={opp.score} />}
        {opp.source && <Badge>{opp.source}</Badge>}
        {apptStatus && <Badge tone={apptStatus === "confirmed" || apptStatus === "showed" ? "success" : apptStatus === "noshow" ? "danger" : "info"}>
          Appt {apptStatus}{apptAt ? ` ${new Date(apptAt).toLocaleDateString("en-US", { month: "short", day: "numeric" })}` : ""}
        </Badge>}
        {opp.sync_state === "pending_push" && <Badge tone="warning">Syncing</Badge>}
        {opp.sync_state === "push_failed" && <Badge tone="danger">Sync failed</Badge>}
      </div>
      <dl className="mt-1.5 grid grid-cols-2 gap-x-2 text-[11.5px] text-muted">
        <dt className="sr-only">Owner</dt><dd className="truncate">{opp.owner_name ?? "Unassigned"}</dd>
        <dt className="sr-only">Time in stage</dt><dd className={cn("text-right", days !== null && days > 7 && "text-warning")}>{days === null ? "" : `${Math.floor(days)}d in stage`}</dd>
        <dt className="sr-only">Last communication</dt><dd className="col-span-2 truncate">{opp.last_message_at ? `Last message ${formatDistanceToNowStrict(new Date(opp.last_message_at))} ago` : "No messages yet"}</dd>
      </dl>
      {opp.next_action && <div className={cn("mt-1.5 truncate rounded bg-surface-muted px-1.5 py-1 text-[11.5px]", overdue && "text-danger")}>Next: {opp.next_action}</div>}
    </article>
  );
}

function OppDialog({ opp, canEdit, onClose }: { opp: Opp; canEdit: boolean; onClose: () => void }) {
  const router = useRouter();
  const [text, setText] = useState(opp.next_action ?? "");
  const [due, setDue] = useState(opp.next_action_due ? new Date(opp.next_action_due).toISOString().slice(0, 16) : "");
  const [pending, start] = useTransition();
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={opp.full_name ?? opp.name ?? "Opportunity"} description={`${usd(Number(opp.value))} · ${opp.status}`}>
      <div className="space-y-3">
        {opp.contact_id && <Link href={`/customers/${opp.contact_id}`} className="text-[13px] text-primary hover:underline">Open customer profile and timeline</Link>}
        <div className="space-y-1"><Label htmlFor="na">Next action</Label><Input id="na" value={text} onChange={(e) => setText(e.target.value)} disabled={!canEdit} maxLength={300} placeholder="Call to review the water test results" /></div>
        <div className="space-y-1"><Label htmlFor="nad">Due</Label><Input id="nad" type="datetime-local" value={due} onChange={(e) => setDue(e.target.value)} disabled={!canEdit} /></div>
        {canEdit && (
          <div className="flex justify-end">
            <Button disabled={pending} onClick={() => start(async () => {
              const r = await setNextAction(opp.id, text, due ? new Date(due).toISOString() : null);
              report(r);
              if (r.ok) { onClose(); router.refresh(); }
            })}>{pending ? "Saving…" : "Save next action"}</Button>
          </div>
        )}
        <p className="text-[12px] text-muted">Lead score and estimate status arrive with Phase 2 (scoring) and Phase 4 (estimates).</p>
      </div>
    </Dialog>
  );
}
