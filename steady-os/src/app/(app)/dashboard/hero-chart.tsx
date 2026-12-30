"use client";
import { useEffect, useId, useRef, useState } from "react";
import { cn } from "@/lib/ui/cn";

export type DayPoint = { day: string; leads: number; won: number; collected: number };
type Metric = "won" | "collected" | "leads";
type Props = {
  days: DayPoint[];
  label: string;
  /** null: there is no figure, so its tab isn't shown. */
  totals: Record<Metric, { now: number | null; prev: number | null }>;
  /** This month's booked revenue next to the monthly goal, when one is set. */
  goal: { target: number; sold: number } | null;
};

const TABS: Record<Metric, { tab: string; name: string; note: string }> = {
  won: { tab: "Revenue", name: "Won value", note: " · booked, not yet collected" },
  collected: { tab: "Collected", name: "Money collected", note: "" },
  leads: { tab: "Leads", name: "New leads", note: "" },
};

const usd = (n: number, compact = false) =>
  n.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0, notation: compact && Math.abs(n) >= 10000 ? "compact" : "standard" });
const num = (n: number) => Math.round(n).toLocaleString("en-US");
const fmt = (m: Metric, n: number, compact = false) => (m === "leads" ? num(n) : usd(n, compact));
const dayLabel = (iso: string, long = false) =>
  new Date(iso + "T12:00:00").toLocaleDateString("en-US", long ? { weekday: "short", month: "short", day: "numeric" } : { month: "short", day: "numeric" });

/** Picks a clean axis step (1, 2, 2.5, 5 × 10^n) so the top gridline lands on a round number. */
function axis(v: number, whole: boolean) {
  const raw = Math.max(v, whole ? 4 : 1) / 4;
  const p = 10 ** Math.floor(Math.log10(raw));
  let step = ([1, 2, 2.5, 5, 10].find((k) => k * p >= raw) ?? 10) * p;
  if (whole) step = Math.max(1, Math.ceil(step));
  const n = Math.max(1, Math.ceil(v / step));
  return { max: step * n, ticks: Array.from({ length: n + 1 }, (_, k) => k * step) };
}

export function HeroChart({ days, label, totals, goal }: Props) {
  const [metric, setMetric] = useState<Metric>("won");
  const [hover, setHover] = useState<number | null>(null);
  const [width, setWidth] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  const gid = useId().replace(/:/g, "");

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setWidth(Math.round(e.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const values = days.map((d) => d[metric]);
  const total = totals[metric].now ?? 0;
  const prev = totals[metric].prev;
  const change = prev !== null && prev !== 0 ? (total - prev) / Math.abs(prev) : null;
  const avg = days.length ? total / days.length : 0;
  const peakIdx = values.length ? values.indexOf(Math.max(...values)) : -1;
  const peak = peakIdx >= 0 ? values[peakIdx] : 0;

  const H = 230, padL = 44, padR = 8, padT = 14, padB = 26;
  const geo = (() => {
    if (!width || values.length === 0) return null;
    const pts = values.length === 1 ? [values[0], values[0]] : values;
    const { max, ticks } = axis(Math.max(...pts), metric === "leads");
    const iw = Math.max(1, width - padL - padR), ih = H - padT - padB;
    const x = (i: number) => padL + (pts.length === 1 ? 0 : (i * iw) / (pts.length - 1));
    const y = (v: number) => padT + ih * (1 - v / max);
    // Smooth curve that never overshoots below zero: horizontal tangents at every point.
    let d = `M${x(0)},${y(pts[0])}`;
    for (let i = 1; i < pts.length; i++) {
      const mx = (x(i - 1) + x(i)) / 2;
      d += ` C${mx},${y(pts[i - 1])} ${mx},${y(pts[i])} ${x(i)},${y(pts[i])}`;
    }
    const area = `${d} L${x(pts.length - 1)},${H - padB} L${x(0)},${H - padB} Z`;
    // As many day labels as fit without touching, counted back from the last day.
    const every = Math.max(1, Math.ceil((pts.length * 58) / iw));
    const xl = pts.map((_, i) => i).filter((i) => (pts.length - 1 - i) % every === 0 && (i === 0 || x(i) >= padL + 24));
    return { d, area, x, y, ticks, xl, max };
  })();

  const onMove = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!geo || values.length < 2) return;
    const r = e.currentTarget.getBoundingClientRect();
    const rel = (e.clientX - r.left - padL) / Math.max(1, r.width - padL - padR);
    setHover(Math.max(0, Math.min(values.length - 1, Math.round(rel * (values.length - 1)))));
  };

  const hv = hover !== null ? values[hover] : null;
  const summary = `${TABS[metric].name} per day, ${label}: total ${fmt(metric, total)}, daily average ${fmt(metric, avg)}, best day ${fmt(metric, peak)}.`;

  return (
    <section className="relative bg-surface overflow-hidden h-full rounded-2xl border shadow-card" aria-label="Revenue and leads">
      <div className="flex flex-wrap items-start justify-between gap-4 px-5 pt-5 md:px-7 md:pt-6">
        <div className="min-w-0">
          <div role="tablist" aria-label="Chart metric" className="inline-flex rounded-full border bg-surface/80 p-1 text-[13px] shadow-card backdrop-blur">
            {(Object.keys(TABS) as Metric[]).filter((m) => m !== "collected" || totals[m].now !== null).map((m) => (
              <button key={m} role="tab" aria-selected={metric === m} onClick={() => { setMetric(m); setHover(null); }}
                className={cn("rounded-full px-3.5 py-1.5 font-medium transition-colors", metric === m ? "bg-primary-soft text-primary" : "text-muted hover:text-foreground")}>
                {TABS[m].tab}
              </button>
            ))}
          </div>
          <div className="mt-4 text-[12px] font-medium text-muted">{label}</div>
          <div className="tabular mt-1 text-[44px] font-semibold leading-none tracking-[-0.045em] md:text-[56px]" aria-live="polite">
            {fmt(metric, total)}
          </div>
          <div className="mt-2.5 flex flex-wrap items-center gap-2 text-[12.5px]">
            {change !== null ? (
              <span className={cn("tabular inline-flex items-center rounded-full px-2 py-0.5 font-semibold", change >= 0 ? "bg-success/12 text-success" : "bg-danger/10 text-danger")}>
                {change >= 0 ? "+" : "−"}{Math.abs(change * 100).toFixed(1)}%
              </span>
            ) : null}
            <span className="text-muted">
              {change !== null ? `vs ${fmt(metric, prev ?? 0)} the period before` : "No earlier period to compare"}
              {TABS[metric].note}
            </span>
          </div>
        </div>
        <dl className="grid grid-cols-2 gap-x-7 gap-y-1 text-right">
          <dt className="text-[11.5px] font-medium text-muted">Avg / day</dt>
          <dt className="text-[11.5px] font-medium text-muted">Best day</dt>
          <dd className="tabular text-[17px] font-semibold tracking-[-0.02em]">{fmt(metric, avg)}</dd>
          <dd className="tabular text-[17px] font-semibold tracking-[-0.02em]">{fmt(metric, peak)}</dd>
          <dd className="col-start-2 text-[11.5px] text-muted">{peakIdx >= 0 && peak > 0 ? dayLabel(days[peakIdx].day) : "—"}</dd>
        </dl>
      </div>

      {goal && metric === "won" && (
        <div className="mx-5 mt-4 flex items-center gap-3 text-[12.5px] md:mx-7">
          <span className="shrink-0 text-muted">This month&apos;s goal</span>
          <span className="h-2 flex-1 overflow-hidden rounded-full bg-primary/12"><span className="block h-full rounded-full bg-primary" style={{ width: `${Math.min(100, (goal.sold / goal.target) * 100)}%` }} /></span>
          <span className="tabular shrink-0 font-medium">{usd(goal.sold)} of {usd(goal.target)}</span>
        </div>
      )}

      <div ref={box} className="relative mt-2 px-2 pb-3 md:px-4" role="img" aria-label={summary}>
        {geo && (
          <svg width={width} height={H} className="block overflow-visible" onPointerMove={onMove} onPointerLeave={() => setHover(null)} aria-hidden>
            <defs>
              <linearGradient id={`${gid}a`} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0" stopColor="var(--primary)" stopOpacity=".22" />
                <stop offset="1" stopColor="var(--primary)" stopOpacity="0" />
              </linearGradient>
              <linearGradient id={`${gid}l`} x1="0" y1="0" x2="1" y2="0">
                <stop offset="0" stopColor="var(--sky)" />
                <stop offset="1" stopColor="var(--primary)" />
              </linearGradient>
            </defs>
            {geo.ticks.map((t) => (
              <g key={t}>
                <line x1={padL} x2={width - padR} y1={geo.y(t)} y2={geo.y(t)} stroke="var(--chart-grid)" strokeDasharray={t === 0 ? undefined : "3 4"} />
                <text x={padL - 10} y={geo.y(t) + 4} textAnchor="end" fontSize="11" fill="var(--muted)" className="tabular">{fmt(metric, t, true)}</text>
              </g>
            ))}
            {geo.xl.map((i) => (
              <text key={i} x={geo.x(i)} y={H - 6} fontSize="11" fill="var(--muted)"
                textAnchor={i === 0 ? "start" : i === values.length - 1 ? "end" : "middle"}>
                {days[Math.min(i, days.length - 1)] ? dayLabel(days[Math.min(i, days.length - 1)].day) : ""}
              </text>
            ))}
            <path key={`a${metric}`} d={geo.area} fill={`url(#${gid}a)`} className="animate-fade" />
            <path key={`l${metric}`} d={geo.d} fill="none" stroke={`url(#${gid}l)`} strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" pathLength={1} className="animate-draw" />
            {hover !== null && hv !== null && (
              <g>
                <line x1={geo.x(hover)} x2={geo.x(hover)} y1={padT} y2={H - padB} stroke="var(--primary)" strokeOpacity=".35" />
                <circle cx={geo.x(hover)} cy={geo.y(hv)} r="5.5" fill="var(--surface)" stroke="var(--primary)" strokeWidth="2.5" />
              </g>
            )}
          </svg>
        )}
        {geo && hover !== null && hv !== null && (
          <div className="pointer-events-none absolute top-0 z-10 -translate-x-1/2 rounded-xl border bg-surface px-3 py-2 shadow-pop"
            style={{ left: Math.min(Math.max(geo.x(hover) + 16, 80), width - 60) }}>
            <div className="text-[11px] text-muted">{dayLabel(days[hover].day, true)}</div>
            <div className="tabular text-[15px] font-semibold">{fmt(metric, hv)}</div>
          </div>
        )}
        {!geo && <div style={{ height: H }} />}
      </div>
    </section>
  );
}
