"use client";
import { Bar, BarChart, CartesianGrid, Line, ComposedChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";

type Point = { x: string; y: number; y2?: number };
const fmt = (kind: "count" | "currency") => (n: number) =>
  kind === "currency" ? n.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0, notation: n >= 10000 ? "compact" : "standard" }) : n.toLocaleString("en-US");

export function TrendChart({ data, kind, label, label2 }: { data: Point[]; kind: "count" | "currency"; label: string; label2?: string }) {
  const empty = data.every((d) => !d.y && !d.y2);
  if (empty) return <div className="grid h-52 place-items-center text-[13px] text-muted">No data in the last 12 weeks.</div>;
  const f = fmt(kind);
  const common = (
    <>
      <CartesianGrid vertical={false} stroke="var(--chart-grid)" />
      <XAxis dataKey="x" tickLine={false} axisLine={false} tick={{ fontSize: 11, fill: "var(--muted)" }} interval="preserveStartEnd" />
      <YAxis tickLine={false} axisLine={false} tick={{ fontSize: 11, fill: "var(--muted)" }} tickFormatter={f} width={56} allowDecimals={false} />
      <Tooltip formatter={(v, n) => [f(Number(v)), n === "y" ? label : label2]} cursor={{ fill: "var(--surface-muted)" }}
        contentStyle={{ background: "var(--surface)", border: "1px solid var(--border)", borderRadius: 6, fontSize: 12 }} />
    </>
  );
  return (
    <div className="h-52" role="img" aria-label={`${label} per week for the last 12 weeks`}>
      <ResponsiveContainer width="100%" height="100%">
        {label2 ? (
          <ComposedChart data={data}>
            {common}
            <Bar dataKey="y" fill="var(--chart-1)" radius={[2, 2, 0, 0]} maxBarSize={28} />
            <Line dataKey="y2" stroke="var(--chart-2)" strokeWidth={2} dot={false} />
          </ComposedChart>
        ) : (
          <BarChart data={data}>
            {common}
            <Bar dataKey="y" fill="var(--chart-1)" radius={[2, 2, 0, 0]} maxBarSize={28} />
          </BarChart>
        )}
      </ResponsiveContainer>
      {label2 && <div className="mt-1 flex gap-4 text-[11.5px] text-muted"><span><span className="mr-1 inline-block size-2 rounded-sm bg-[var(--chart-1)]" />{label}</span><span><span className="mr-1 inline-block h-0.5 w-3 bg-[var(--chart-2)] align-middle" />{label2}</span></div>}
    </div>
  );
}
