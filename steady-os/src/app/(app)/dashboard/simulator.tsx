"use client";
import { useMemo, useState } from "react";
import { Card, CardBody, CardHeader, CardTitle, Input, Label } from "@/components/ui/basic";
import { Button } from "@/components/ui/button";
import { simulate, budgetForRevenue, SIM_DEFAULTS, type SimInput } from "@/lib/metrics/simulator";

type Actual = { bookingRate: number | null; showRate: number | null; closeRate: number | null; avgSale: number | null };
const usd = (n: number | null) => (n === null ? "—" : n.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 }));
const n0 = (n: number) => Math.round(n).toLocaleString("en-US");

export function GrowthSimulator({ actual }: { actual: Actual }) {
  const [i, setI] = useState<SimInput>(SIM_DEFAULTS);
  const [target, setTarget] = useState(100000);
  const out = useMemo(() => simulate(i), [i]);
  const need = useMemo(() => budgetForRevenue(target, i), [target, i]);
  const set = (k: keyof SimInput) => (v: number) => setI((x) => ({ ...x, [k]: v }));
  const hasActual = Object.values(actual).some((v) => v !== null);

  const useActual = () => setI((x) => ({
    ...x,
    bookingRate: actual.bookingRate ?? x.bookingRate,
    showRate: actual.showRate ?? x.showRate,
    closeRate: actual.closeRate ?? x.closeRate,
    avgSale: actual.avgSale ? Math.round(actual.avgSale) : x.avgSale,
  }));

  return (
    <Card>
      <CardHeader>
        <div>
          <CardTitle>Growth simulator</CardTitle>
          <p className="text-[12px] text-muted">Projection from the assumptions below. Not business data.</p>
        </div>
        <div className="flex gap-2">
          {hasActual && <Button size="sm" variant="secondary" onClick={useActual} title="Booking, show and close rates and average deal from the last 90 days of synced data">Use my last 90 days</Button>}
          <Button size="sm" variant="ghost" onClick={() => setI(SIM_DEFAULTS)}>Reset</Button>
        </div>
      </CardHeader>
      <CardBody className="grid gap-6 lg:grid-cols-[1fr_1.1fr]">
        <div className="grid grid-cols-2 gap-x-4 gap-y-3">
          <Money label="Monthly ad budget" value={i.adBudget} onChange={set("adBudget")} />
          <Money label="Average system sale" value={i.avgSale} onChange={set("avgSale")} />
          <Money label="Direct cost per installation" value={i.directCostPerInstall} onChange={set("directCostPerInstall")} />
          <Money label="Monthly overhead" value={i.monthlyOverhead} onChange={set("monthlyOverhead")} />
          <Slider label="Cost per lead" value={i.costPerLead} min={5} max={200} step={1} display={usd(i.costPerLead)} onChange={set("costPerLead")} />
          <Slider label="Water test booking rate" value={i.bookingRate} min={0} max={1} step={0.01} display={`${Math.round(i.bookingRate * 100)}%`} onChange={set("bookingRate")} />
          <Slider label="Appointment show rate" value={i.showRate} min={0} max={1} step={0.01} display={`${Math.round(i.showRate * 100)}%`} onChange={set("showRate")} />
          <Slider label="Sales closing rate" value={i.closeRate} min={0} max={1} step={0.01} display={`${Math.round(i.closeRate * 100)}%`} onChange={set("closeRate")} />
        </div>
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <Out label="Projected monthly revenue" value={usd(out.revenue)} strong />
            <Out label="Estimated operating profit" value={usd(out.operatingProfit)} strong tone={out.operatingProfit < 0 ? "danger" : undefined} />
            <Out label="Customer acquisition cost" value={usd(out.cac)} />
            <Out label="Operating margin" value={out.operatingMargin === null ? "—" : `${(out.operatingMargin * 100).toFixed(1)}%`} />
          </div>
          <ol className="grid grid-cols-4 gap-2 text-center" aria-label="Projected funnel">
            {[["Leads", out.leads], ["Booked tests", out.bookedTests], ["Completed tests", out.completedTests], ["Systems sold", out.systemsSold]].map(([l, v], idx) => (
              <li key={l as string} className="rounded-md bg-surface-muted px-2 py-2">
                <div className="tabular text-lg font-semibold">{n0(v as number)}</div>
                <div className="text-[11.5px] text-muted">{l}</div>
                {idx > 0 && <span className="sr-only">then</span>}
              </li>
            ))}
          </ol>
          <div className="flex flex-wrap items-center gap-2 rounded-md border px-3 py-2 text-[13px]">
            <span>Ad budget needed for</span>
            <Input type="number" min={0} step={5000} value={target} onChange={(e) => setTarget(Number(e.target.value) || 0)} className="h-8 w-28" aria-label="Revenue target" />
            <span>a month:</span>
            <strong className="tabular">{need === null ? "—" : usd(need)}</strong>
          </div>
          <details className="text-[12px] text-muted">
            <summary className="cursor-pointer">How this is calculated</summary>
            <p className="mt-1">Leads = budget ÷ cost per lead. Booked = leads × booking rate. Completed = booked × show rate. Sold = completed × closing rate.
              Revenue = sold × average sale. Operating profit = revenue − ad budget − sold × direct cost − overhead. CAC = ad budget ÷ sold.
              Operating profit excludes income taxes and any cost not entered here.</p>
          </details>
        </div>
      </CardBody>
    </Card>
  );
}

function Money({ label, value, onChange }: { label: string; value: number; onChange: (v: number) => void }) {
  const id = label.replace(/\W+/g, "-").toLowerCase();
  return (
    <div className="space-y-1">
      <Label htmlFor={id}>{label}</Label>
      <div className="relative">
        <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-[13px] text-muted">$</span>
        <Input id={id} type="number" min={0} step={100} value={value} onChange={(e) => onChange(Math.max(0, Number(e.target.value) || 0))} className="pl-5 tabular" />
      </div>
    </div>
  );
}
function Slider({ label, value, min, max, step, display, onChange }: { label: string; value: number; min: number; max: number; step: number; display: string; onChange: (v: number) => void }) {
  const id = label.replace(/\W+/g, "-").toLowerCase();
  return (
    <div className="space-y-1">
      <div className="flex justify-between"><Label htmlFor={id}>{label}</Label><span className="tabular text-[13px] font-medium">{display}</span></div>
      <input id={id} type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} className="w-full accent-[var(--primary)]" />
    </div>
  );
}
function Out({ label, value, strong, tone }: { label: string; value: string; strong?: boolean; tone?: "danger" }) {
  return (
    <div className="rounded-md border px-3 py-2">
      <div className="text-[12px] text-muted">{label}</div>
      <div className={`tabular ${strong ? "text-xl" : "text-base"} font-semibold ${tone === "danger" ? "text-danger" : ""}`}>{value}</div>
    </div>
  );
}
