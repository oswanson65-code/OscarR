"use client";
import { useCompany } from "@/components/company";
import { useMemo, useState } from "react";
import { Card, CardBody, CardHeader, CardTitle, Input, Label } from "@/components/ui/basic";
import { Button } from "@/components/ui/button";
import { simulate, budgetForRevenue, SIM_DEFAULTS, type SimInput } from "@/lib/metrics/simulator";

type Actual = { bookingRate: number | null; showRate: number | null; closeRate: number | null; avgSale: number | null; costPerLead: number | null; directCostPerInstall: number | null };
const usd = (n: number | null) => (n === null ? "—" : n.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 }));
const n0 = (n: number) => Math.round(n).toLocaleString("en-US");

export function GrowthSimulator({ actual }: { actual: Actual }) {
  const { t } = useCompany();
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
    costPerLead: actual.costPerLead ? Math.round(actual.costPerLead) : x.costPerLead,
    directCostPerInstall: actual.directCostPerInstall ?? x.directCostPerInstall,
  }));

  return (
    <Card>
      <CardHeader className="pt-5">
        <div className="min-w-0">
          <CardTitle>Growth simulator</CardTitle>
          <p className="text-[12.5px] text-muted">Play with the numbers. A projection, not business data.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {hasActual && <Button size="sm" variant="secondary" onClick={useActual} title="Booking, show and close rates, average deal and cost per lead from the last 90 days, plus your saved install cost">Use my last 90 days</Button>}
          <Button size="sm" variant="ghost" onClick={() => setI(SIM_DEFAULTS)}>Reset</Button>
        </div>
      </CardHeader>
      <CardBody className="grid gap-6 pt-3 lg:grid-cols-[1fr_1.1fr]">
        <div className="grid grid-cols-1 gap-x-4 gap-y-4 sm:grid-cols-2">
          <Money label="Monthly ad budget" value={i.adBudget} onChange={set("adBudget")} />
          <Money label="Average system sale" value={i.avgSale} onChange={set("avgSale")} />
          <Money label="Direct cost per installation" value={i.directCostPerInstall} onChange={set("directCostPerInstall")} />
          <Money label="Monthly overhead" value={i.monthlyOverhead} onChange={set("monthlyOverhead")} />
          <Slider label="Cost per lead" value={i.costPerLead} min={5} max={200} step={1} display={usd(i.costPerLead)} onChange={set("costPerLead")} />
          <Slider label={t("Water test booking rate")} value={i.bookingRate} min={0} max={1} step={0.01} display={`${Math.round(i.bookingRate * 100)}%`} onChange={set("bookingRate")} />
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
              <li key={l as string} className="rounded-xl bg-surface-muted px-2 py-2.5">
                <div className="tabular text-lg font-semibold">{n0(v as number)}</div>
                <div className="text-[11.5px] text-muted">{l}</div>
                {idx > 0 && <span className="sr-only">then</span>}
              </li>
            ))}
          </ol>
          <div className="flex flex-wrap items-center gap-2 rounded-xl border px-3.5 py-2.5 text-[13px]">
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
      <div className="flex items-baseline justify-between gap-3"><Label htmlFor={id}>{label}</Label><span className="tabular rounded-full bg-primary-soft px-2 py-0.5 text-[12px] font-semibold text-primary">{display}</span></div>
      <input id={id} type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} className="w-full accent-[var(--primary)]" />
    </div>
  );
}
function Out({ label, value, strong, tone }: { label: string; value: string; strong?: boolean; tone?: "danger" }) {
  return (
    <div className={`rounded-xl border px-3.5 py-3 ${strong ? "border-primary/20 bg-primary-soft/60" : ""}`}>
      <div className="text-[12px] text-muted">{label}</div>
      <div className={`tabular mt-0.5 ${strong ? "text-[22px] tracking-[-0.03em]" : "text-[17px]"} font-semibold ${tone === "danger" ? "text-danger" : ""}`}>{value}</div>
    </div>
  );
}
