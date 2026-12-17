"use client";
import { useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/basic";
import { report } from "@/components/ui/toast";
import { saveScoringWeights } from "@/lib/server/ai-mutations";

type Factor = { id: string; label: string; standard: number };

export function ScoringWeightsForm({ factors, weights }: { factors: Factor[]; weights: Record<string, number | undefined> }) {
  const [values, setValues] = useState<Record<string, string>>(
    Object.fromEntries(factors.map((f) => [f.id, String(weights[f.id] ?? f.standard)])),
  );
  const [pending, start] = useTransition();
  const save = () => start(async () => {
    const out: Record<string, number> = {};
    for (const f of factors) {
      const n = Number(values[f.id]);
      if (values[f.id] !== "" && Number.isFinite(n) && n !== f.standard) out[f.id] = n;
    }
    report(await saveScoringWeights(out));
  });
  return (
    <form onSubmit={(e) => { e.preventDefault(); save(); }} className="space-y-3">
      <div className="divide-y rounded-md border">
        {factors.map((f) => (
          <div key={f.id} className="flex items-center justify-between gap-3 px-3 py-2 text-[13px]">
            <label htmlFor={`w-${f.id}`} className="flex-1">{f.label}</label>
            <span className="hidden text-[12px] text-muted sm:inline">Standard {f.standard > 0 ? "+" : ""}{f.standard}</span>
            <Input id={`w-${f.id}`} type="number" min={-50} max={50} step={1} className="w-20 text-right"
              value={values[f.id]} onChange={(e) => setValues((v) => ({ ...v, [f.id]: e.target.value }))} />
          </div>
        ))}
      </div>
      <div className="flex gap-2">
        <Button type="submit" disabled={pending}>{pending ? "Saving…" : "Save and rescore"}</Button>
        <Button type="button" variant="ghost" disabled={pending}
          onClick={() => setValues(Object.fromEntries(factors.map((f) => [f.id, String(f.standard)])))}>
          Reset to standard
        </Button>
      </div>
    </form>
  );
}
