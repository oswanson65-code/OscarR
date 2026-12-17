"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/basic";
import { report } from "@/components/ui/toast";
import { overrideLeadScore, refreshLeadScores } from "@/lib/server/ai-mutations";

export function RefreshScoresButton() {
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <Button
      variant="secondary"
      size="sm"
      disabled={pending}
      onClick={() => start(async () => {
        const r = await refreshLeadScores();
        report(r);
        if (r.ok) router.refresh();
      })}
    >
      <RefreshCw className="size-4" /> {pending ? "Scoring…" : "Refresh scores"}
    </Button>
  );
}

/** Lets a manager set a score by hand (with a reason) or go back to the calculated one. */
export function ScoreOverride({ contactId, overridden, current }: { contactId: string; overridden: boolean; current: number | null }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [score, setScore] = useState(String(current ?? ""));
  const [reason, setReason] = useState("");
  const [pending, start] = useTransition();
  const save = (value: number | null) => start(async () => {
    const r = await overrideLeadScore(contactId, value, reason);
    report(r);
    if (r.ok) { setOpen(false); router.refresh(); }
  });
  if (!open) {
    return (
      <div className="flex gap-3 text-[12.5px]">
        <button className="text-primary hover:underline" onClick={() => setOpen(true)}>Set score by hand</button>
        {overridden && <button className="text-primary hover:underline" disabled={pending} onClick={() => save(null)}>Use calculated score</button>}
      </div>
    );
  }
  return (
    <form className="space-y-2" onSubmit={(e) => { e.preventDefault(); save(Number(score)); }}>
      <div className="flex gap-2">
        <div className="w-24">
          <Label htmlFor="ov-score">Score</Label>
          <Input id="ov-score" type="number" min={0} max={100} required value={score} onChange={(e) => setScore(e.target.value)} />
        </div>
        <div className="flex-1">
          <Label htmlFor="ov-reason">Reason</Label>
          <Input id="ov-reason" required maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Spoke with them, ready to buy" />
        </div>
      </div>
      <div className="flex gap-2">
        <Button type="submit" disabled={pending}>Save</Button>
        <Button type="button" variant="ghost" onClick={() => setOpen(false)}>Cancel</Button>
      </div>
    </form>
  );
}
