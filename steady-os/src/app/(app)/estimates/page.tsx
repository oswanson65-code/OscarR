import Link from "next/link";
import { Plus } from "lucide-react";
import { requirePage } from "@/lib/auth/context";
import { withUser } from "@/lib/db";
import { Badge, Card, EmptyState, PageHeader, Table, Td, Th } from "@/components/ui/basic";
import { Button } from "@/components/ui/button";
import { Pills, StatRow } from "@/components/backoffice/page-parts";
import { ESTIMATE_STATUS, usd, type EstimateStatus } from "@/lib/backoffice/types";
import { displayName, inTz } from "@/lib/server/format";

export const metadata = { title: "Estimates" };
const FILTERS = { open: "Waiting on customer", draft: "Drafts", accepted: "Approved", closed: "Declined or expired", all: "All" };
const IN: Record<string, string[]> = { open: ["sent", "viewed"], draft: ["draft"], accepted: ["accepted"], closed: ["declined", "expired"], all: Object.keys(ESTIMATE_STATUS) };

export default async function EstimatesPage({ searchParams }: { searchParams: Promise<{ status?: string }> }) {
  const ctx = await requirePage("billing.view");
  const f = (await searchParams).status ?? "all";
  const status = f in IN ? f : "all";
  const loc = ctx.location.id;
  const { rows, s } = await withUser(ctx.userId, async (tx) => ({
    rows: await tx<{ id: string; number: number; title: string; status: EstimateStatus; total: number; created_at: Date; full_name: string | null; email: string | null; phone: string | null; options: number }[]>`
      select e.id, e.number, e.title, e.status, e.total::float as total, e.created_at, c.full_name, c.email::text, c.phone, jsonb_array_length(e.options) as options
      from estimates e left join contacts c on c.id = e.contact_id where e.location_id = ${loc} and e.status = any(${IN[status]}) order by e.created_at desc limit 200`,
    s: (await tx<{ open: number; open_n: number; won: number; decided: number; accepted: number }[]>`
      select coalesce(sum(total) filter (where status in ('sent', 'viewed')), 0)::float as open, count(*) filter (where status in ('sent', 'viewed'))::int as open_n,
        coalesce(sum(total) filter (where status = 'accepted' and decided_at > now() - interval '30 days'), 0)::float as won,
        count(*) filter (where status in ('accepted', 'declined', 'expired') and created_at > now() - interval '90 days')::int as decided,
        count(*) filter (where status = 'accepted' and created_at > now() - interval '90 days')::int as accepted from estimates where location_id = ${loc}`)[0],
  }));
  return (
    <div>
      <PageHeader title="Estimates" description="Customers open these from a link, pick an option and approve it. The job is booked for you."
        actions={ctx.permissions.has("billing.edit") && <Button asChild><Link href="/estimates/new"><Plus /> New estimate</Link></Button>} />
      <StatRow stats={[["Waiting on customers", usd(s.open), `${s.open_n} estimate${s.open_n === 1 ? "" : "s"}`], ["Approved, last 30 days", usd(s.won)], ["Approval rate, last 90 days", s.decided ? `${Math.round((s.accepted / s.decided) * 100)}%` : "—", `${s.accepted} of ${s.decided} decided`]]} />
      <Pills base="/estimates" param="status" current={status} options={FILTERS} />
      {rows.length === 0 ? <EmptyState title="No estimates here" body="Build one with up to four options, send it by text or email, and the customer can approve it from their phone." /> : (
        <Card className="overflow-hidden"><Table>
          <thead><tr><Th>Estimate</Th><Th>Customer</Th><Th className="hidden md:table-cell">Created</Th><Th>Status</Th><Th className="text-right">Amount</Th></tr></thead>
          <tbody>{rows.map((e) => (
            <tr key={e.id} className="hover:bg-surface-muted/50">
              <Td><Link href={`/estimates/${e.id}`} className="font-medium hover:text-primary hover:underline">{e.title}</Link><div className="text-[12px] text-muted">#{e.number}{e.options > 1 && ` · ${e.options} options`}</div></Td>
              <Td>{displayName(e)}</Td><Td className="hidden text-muted md:table-cell">{inTz(e.created_at, ctx.location.timezone, { month: "short", day: "numeric" })}</Td>
              <Td><Badge tone={ESTIMATE_STATUS[e.status].tone}>{ESTIMATE_STATUS[e.status].label}</Badge></Td><Td className="tabular text-right font-medium">{usd(e.total)}</Td>
            </tr>))}</tbody>
        </Table></Card>
      )}
    </div>
  );
}
