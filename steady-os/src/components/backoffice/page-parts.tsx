import Link from "next/link";
import { Card } from "@/components/ui/basic";
import { cn } from "@/lib/ui/cn";

/** A row of headline numbers: [label, value, hint?]. */
export function StatRow({ stats }: { stats: [string, string, string?][] }) {
  return (
    <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-flow-col lg:auto-cols-fr lg:grid-cols-none">
      {stats.map(([label, value, hint]) => (
        <Card key={label} className="px-4 py-3.5">
          <div className="text-[12px] font-medium leading-snug text-muted">{label}</div>
          <div className="tabular mt-1 text-[22px] font-semibold leading-tight tracking-[-0.03em]">{value}</div>
          {hint && <div className="mt-0.5 text-[12px] text-muted">{hint}</div>}
        </Card>
      ))}
    </div>
  );
}

export function Pills({ base, param, current, options, extra = "" }: { base: string; param: string; current: string; options: Record<string, string>; extra?: string }) {
  return (
    <nav aria-label="Filter" className="no-scrollbar -mx-4 mb-4 flex gap-1.5 overflow-x-auto px-4 md:mx-0 md:px-0">
      {Object.entries(options).map(([k, l]) => (
        <Link key={k} href={`${base}?${param}=${k}${extra}`} aria-current={k === current ? "page" : undefined}
          className={cn("whitespace-nowrap rounded-full border px-3.5 py-1.5 text-[13px] font-medium", k === current ? "border-primary bg-primary text-primary-foreground" : "bg-surface text-muted hover:text-foreground")}>{l}</Link>
      ))}
    </nav>
  );
}
