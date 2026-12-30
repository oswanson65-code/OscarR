import Link from "next/link";
import { notFound } from "next/navigation";
import { requirePage } from "@/lib/auth/context";
import { withUser } from "@/lib/db";
import { METRIC_BY_ID, formatMetric, readable } from "@/lib/metrics/definitions";
import { COMPUTE, DRILL, previousRange } from "@/lib/metrics/registry";
import { Card, CardBody, EmptyState, PageHeader, Table, Td, Th } from "@/components/ui/basic";
import { inTz, requestNow } from "@/lib/server/format";

export default async function MetricPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ from?: string; to?: string; label?: string }> }) {
  const ctx = await requirePage("dashboard.view");
  const { id } = await params;
  const sp = await searchParams;
  const def = METRIC_BY_ID[id];
  if (!def || def.status !== "live" || !readable(id, ctx.permissions)) notFound();
  const now = requestNow();
  const from = new Date(sp.from ?? now - 30 * 86400_000);
  const to = new Date(sp.to ?? now);
  if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime()) || from >= to) notFound();
  const range = { from, to };

  const { value, prev, rows } = await withUser(ctx.userId, async (tx) => ({
    value: await COMPUTE[id](tx, ctx.location.id, range),
    prev: def.snapshot ? null : await COMPUTE[id](tx, ctx.location.id, previousRange(range)),
    rows: await DRILL[id](tx, ctx.location.id, range),
  }));

  return (
    <div className="space-y-4">
      <Link href="/reports" className="text-[13px] text-primary hover:underline">← Reports</Link>
      <PageHeader title={def.label} description={def.snapshot ? "Current value" : sp.label ?? `${from.toLocaleDateString()} to ${to.toLocaleDateString()}`} />
      <div className="grid gap-3 md:grid-cols-3">
        <Card><CardBody><div className="text-[12px] text-muted">Value</div><div className="tabular text-2xl font-semibold">{formatMetric(value, def.format)}</div>
          {!def.snapshot && <div className="text-[12px] text-muted">Previous period: {formatMetric(prev, def.format)}</div>}</CardBody></Card>
        <Card className="md:col-span-2"><CardBody className="space-y-1.5 text-[13px]">
          <div><span className="font-medium">Formula. </span>{def.formula}</div>
          <div><span className="font-medium">Data source. </span>{def.source}</div>
          <div className="text-muted">Only records you are allowed to see in {ctx.location.name} are counted.</div>
        </CardBody></Card>
      </div>
      {rows.length === 0 ? <EmptyState title="No records behind this number" body="Nothing in this period yet." /> : (
        <Card>
          <Table>
            <thead><tr><Th>Record</Th><Th>Detail</Th><Th>When</Th></tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} className="hover:bg-surface-muted/50">
                  <Td><Link href={r.href} className="font-medium hover:underline">{r.label}</Link></Td>
                  <Td className="text-muted">{r.detail}</Td>
                  <Td className="tabular text-muted">{r.at ? inTz(r.at, ctx.location.timezone, { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" }) : "—"}</Td>
                </tr>
              ))}
            </tbody>
          </Table>
          {rows.length >= 500 && <p className="border-t px-3 py-2 text-[12px] text-muted">Showing the first 500 records.</p>}
        </Card>
      )}
    </div>
  );
}
