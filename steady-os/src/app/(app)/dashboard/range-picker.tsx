"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Input, Select } from "@/components/ui/basic";
import { Button } from "@/components/ui/button";

export function RangePicker({ current, presets }: { current: string; presets: Record<string, string> }) {
  const router = useRouter();
  const [custom, setCustom] = useState(current === "custom");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Select aria-label="Date range" value={custom ? "custom" : current} onChange={(e) => {
        if (e.target.value === "custom") setCustom(true);
        else { setCustom(false); router.push(`/dashboard?range=${e.target.value}`); }
      }}>
        {Object.entries(presets).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        <option value="custom">Custom range…</option>
      </Select>
      {custom && (
        <>
          <Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="w-40" aria-label="From" />
          <Input type="date" value={to} onChange={(e) => setTo(e.target.value)} className="w-40" aria-label="To" />
          <Button size="sm" disabled={!from || !to || from > to} onClick={() => router.push(`/dashboard?from=${from}&to=${to}`)}>Apply</Button>
        </>
      )}
    </div>
  );
}
