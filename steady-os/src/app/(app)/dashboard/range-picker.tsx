"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { CalendarRange } from "lucide-react";
import { Input } from "@/components/ui/basic";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/ui/cn";

const SHORT: Record<string, string> = { "7d": "7D", "30d": "30D", mtd: "MTD", last_month: "Last mo", qtd: "QTD", ytd: "YTD" };

export function RangePicker({ current, presets, base = "/dashboard" }: { current: string; presets: Record<string, string>; base?: string }) {
  const router = useRouter();
  const [custom, setCustom] = useState(current === "custom");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  return (
    <div className="flex flex-col items-end gap-2">
      <div role="group" aria-label="Date range" className="no-scrollbar flex max-w-full overflow-x-auto rounded-full border bg-surface p-1 shadow-card">
        {Object.entries(presets).map(([k, l]) => (
          <Link key={k} href={`${base}${base.includes("?") ? "&" : "?"}range=${k}`} title={l} aria-label={l} aria-current={current === k && !custom ? "true" : undefined}
            onClick={() => setCustom(false)}
            className={cn("shrink-0 rounded-full px-3 py-1.5 text-[12.5px] font-medium transition-colors",
              current === k && !custom ? "bg-primary text-white shadow-[0_2px_8px_-2px_rgb(37_99_255/.6)]" : "text-muted hover:text-foreground")}>
            {SHORT[k] ?? l}
          </Link>
        ))}
        <button onClick={() => setCustom((c) => !c)} aria-pressed={custom} aria-label="Custom range"
          className={cn("shrink-0 rounded-full px-2.5 py-1.5 transition-colors", custom ? "bg-primary text-white" : "text-muted hover:text-foreground")}>
          <CalendarRange className="size-4" />
        </button>
      </div>
      {custom && (
        <div className="flex flex-wrap items-center justify-end gap-2">
          <Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="h-9 w-40" aria-label="From" />
          <Input type="date" value={to} onChange={(e) => setTo(e.target.value)} className="h-9 w-40" aria-label="To" />
          <Button size="sm" disabled={!from || !to || from > to} onClick={() => router.push(`${base}${base.includes("?") ? "&" : "?"}from=${from}&to=${to}`)}>Apply</Button>
        </div>
      )}
    </div>
  );
}
