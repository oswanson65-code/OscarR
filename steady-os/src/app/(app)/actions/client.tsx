"use client";
import { useRouter, useSearchParams } from "next/navigation";
import { useTransition } from "react";
import { Check, Clock, RefreshCw, RotateCcw, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/basic";
import { report } from "@/components/ui/toast";
import { refreshActions, updateTask } from "@/lib/server/mutations";

export function ActionFilters({ view, canTeam, status, kind, kinds }: {
  view: string; canTeam: boolean; status: string; kind: string; kinds: { id: string; label: string }[];
}) {
  const router = useRouter();
  const sp = useSearchParams();
  const set = (k: string, v: string) => {
    const p = new URLSearchParams(sp.toString());
    if (v) p.set(k, v); else p.delete(k);
    router.replace(`/actions?${p.toString()}`);
  };
  return (
    <div className="mb-3 flex flex-wrap items-center gap-2">
      {canTeam && (
        <Select value={view} onChange={(e) => set("view", e.target.value === "mine" ? "" : e.target.value)} aria-label="Whose actions">
          <option value="mine">Mine and unassigned</option><option value="team">Whole team</option>
        </Select>
      )}
      <Select value={status} onChange={(e) => set("status", e.target.value === "open" ? "" : e.target.value)} aria-label="Status">
        <option value="open">Open</option><option value="snoozed">Snoozed</option><option value="done">Done (7 days)</option>
      </Select>
      <Select value={kind} onChange={(e) => set("kind", e.target.value)} aria-label="Action type">
        <option value="">All types</option>
        {kinds.map((k) => <option key={k.id} value={k.id}>{k.label}</option>)}
      </Select>
    </div>
  );
}

export function RefreshActionsButton({ lastRun }: { lastRun: string | null }) {
  const [pending, start] = useTransition();
  return (
    <div className="flex items-center gap-2">
      {lastRun && <span className="hidden text-xs text-muted sm:inline">Updated {lastRun}</span>}
      <Button variant="secondary" size="sm" disabled={pending} onClick={() => start(async () => report(await refreshActions()))}>
        <RefreshCw className={pending ? "animate-spin" : ""} aria-hidden /> Refresh
      </Button>
    </div>
  );
}

export function TaskButtons({ id, status }: { id: string; status: string }) {
  const [pending, start] = useTransition();
  const act = (a: "done" | "snooze" | "dismiss" | "reopen", msg: string) =>
    start(async () => {
      const r = await updateTask(id, a);
      report(r.ok ? { ok: true, message: msg } : r);
    });
  if (status !== "open") {
    return (
      <Button variant="ghost" size="sm" disabled={pending} onClick={() => act("reopen", "Reopened")}>
        <RotateCcw aria-hidden /> Reopen
      </Button>
    );
  }
  return (
    <div className="flex shrink-0 gap-1">
      <Button size="sm" disabled={pending} onClick={() => act("done", "Marked done")}><Check aria-hidden /> Done</Button>
      <Button variant="secondary" size="sm" disabled={pending} onClick={() => act("snooze", "Snoozed for 24 hours")} title="Snooze 24 hours">
        <Clock aria-hidden /><span className="sr-only sm:not-sr-only">Snooze</span>
      </Button>
      <Button variant="ghost" size="sm" disabled={pending} onClick={() => act("dismiss", "Dismissed")} title="Dismiss">
        <X aria-hidden /><span className="sr-only">Dismiss</span>
      </Button>
    </div>
  );
}
