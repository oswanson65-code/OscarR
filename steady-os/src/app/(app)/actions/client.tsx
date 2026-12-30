"use client";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useTransition } from "react";
import { Check, Clock, RefreshCw, RotateCcw, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/basic";
import { report } from "@/components/ui/toast";
import { cn } from "@/lib/ui/cn";
import { refreshActions, updateTask } from "@/lib/server/mutations";

export function ActionFilters({ view, canTeam, status, group, groups, total }: {
  view: string; canTeam: boolean; status: string; group: string; total: number; groups: { id: string; label: string; n: number }[];
}) {
  const router = useRouter();
  const sp = useSearchParams();
  const href = (k: string, v: string) => {
    const p = new URLSearchParams(sp.toString());
    if (v) p.set(k, v); else p.delete(k);
    return `/actions?${p.toString()}`;
  };
  const chips = [{ id: "", label: "All", n: total }, ...groups];
  return (
    <div className="mb-4 flex flex-wrap items-center gap-2">
      <nav aria-label="Type of work" className="no-scrollbar -mx-4 flex max-w-[100vw] gap-1.5 overflow-x-auto px-4 sm:mx-0 sm:px-0">
        {chips.map((c) => (
          <Link key={c.id} href={href("group", c.id)} replace aria-current={group === c.id ? "true" : undefined}
            className={cn("shrink-0 rounded-full border px-3 py-1.5 text-[13px] font-medium", group === c.id ? "border-primary bg-primary text-primary-foreground" : "bg-surface text-muted hover:text-foreground")}>
            {c.label} <span className="tabular opacity-75">{c.n}</span>
          </Link>
        ))}
      </nav>
      <div className="flex gap-2 sm:ml-auto">
        {canTeam && (
          <Select value={view} onChange={(e) => router.replace(href("view", e.target.value === "mine" ? "" : e.target.value))} aria-label="Whose actions" className="h-9 text-[13px]">
            <option value="mine">Mine and unassigned</option><option value="team">Whole team</option>
          </Select>
        )}
        <Select value={status} onChange={(e) => router.replace(href("status", e.target.value === "open" ? "" : e.target.value))} aria-label="Status" className="h-9 text-[13px]">
          <option value="open">To do</option><option value="snoozed">Snoozed</option><option value="done">Done</option>
        </Select>
      </div>
    </div>
  );
}

export function RefreshActionsButton() {
  const [pending, start] = useTransition();
  return (
    <Button variant="secondary" size="sm" disabled={pending} onClick={() => start(async () => report(await refreshActions()))}>
      <RefreshCw className={pending ? "animate-spin" : ""} aria-hidden /> Refresh
    </Button>
  );
}

export function TaskButtons({ id, status, done = true }: { id: string; status: string; done?: boolean }) {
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
      {done && <Button variant="secondary" size="sm" disabled={pending} onClick={() => act("done", "Marked done")}><Check aria-hidden /> Done</Button>}
      <Button variant="ghost" size="sm" disabled={pending} onClick={() => act("snooze", "Snoozed for 24 hours")} title="Snooze 24 hours">
        <Clock aria-hidden /><span className="sr-only sm:not-sr-only">Snooze</span>
      </Button>
      <Button variant="ghost" size="sm" disabled={pending} onClick={() => act("dismiss", "Dismissed")} title="Dismiss">
        <X aria-hidden /><span className="sr-only">Dismiss</span>
      </Button>
    </div>
  );
}
