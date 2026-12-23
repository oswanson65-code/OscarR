import Link from "next/link";
import { requirePage } from "@/lib/auth/context";
import { withUser } from "@/lib/db";
import { Badge, Card, EmptyState, PageHeader, Table, Td, Th } from "@/components/ui/basic";
import { StatRow } from "@/components/backoffice/page-parts";
import { formData } from "@/lib/backoffice/queries";
import { shortDay, usd } from "@/lib/backoffice/types";
import { displayName } from "@/lib/server/format";
import { NewPlanButton, PlanControls } from "./client";

export const metadata = { title: "Service plans" };
const every = (n: number) => (n === 1 ? "month" : n === 12 ? "year" : `${n} months`);

export default async function PlansPage({ searchParams }: { searchParams: Promise<{ contact?: string; new?: string }> }) {
  const ctx = await requirePage("billing.view");
  const { contact, new: fresh } = await searchParams;
  const loc = ctx.location.id;
  const { rows, f } = await withUser(ctx.userId, async (tx) => ({
    rows: await tx<{ id: string; name: string; price: number; bill: number; visit: number; status: string; next_bill_on: string; next_visit_on: string; paused_until: string | null; contact_id: string | null; full_name: string | null; email: string | null; phone: string | null }[]>`
      select p.id, p.name, p.price::float as price, p.bill_every_months as bill, p.visit_every_months as visit, p.status, p.next_bill_on::text, p.next_visit_on::text, p.paused_until::text, p.contact_id, c.full_name, c.email::text, c.phone
      from service_plans p left join contacts c on c.id = p.contact_id where p.location_id = ${loc} order by array_position(array['active', 'paused', 'cancelled'], p.status), p.next_visit_on limit 500`,
    f: await formData(tx, loc, contact),
  }));
  const active = rows.filter((r) => r.status === "active");
  const mrr = active.reduce((s, r) => s + r.price / r.bill, 0);
  const canEdit = ctx.permissions.has("billing.edit");
  return (
    <div>
      <PageHeader title="Service plans" description="Filters, salt and maintenance that bill and book themselves." actions={canEdit && <NewPlanButton key={fresh ?? contact ?? ""} contact={f.contact} people={f.people} today={f.today} startOpen={!!f.contact || !!fresh} />} />
      <StatRow stats={[["Monthly recurring revenue", usd(mrr)], ["Yearly run rate", usd(mrr * 12)], ["Active plans", String(active.length), `${rows.filter((r) => r.status === "paused").length} paused`]]} />
      {rows.length === 0 ? <EmptyState title="No service plans yet" body="The best time to offer one is right after an install. Each plan bills on schedule and puts its visits on the calendar two weeks ahead." /> : (
        <Card className="overflow-hidden"><Table>
          <thead><tr><Th>Plan</Th><Th>Price</Th><Th className="hidden md:table-cell">Next bill</Th><Th className="hidden md:table-cell">Next visit</Th><Th>Status</Th>{canEdit && <Th><span className="sr-only">Actions</span></Th>}</tr></thead>
          <tbody>{rows.map((p) => (
            <tr key={p.id}>
              <Td><div className="font-medium">{p.contact_id ? <Link href={`/customers/${p.contact_id}`} className="hover:underline">{displayName(p)}</Link> : "No customer"}</div><div className="text-[12.5px] text-muted">{p.name}</div></Td>
              <Td className="tabular whitespace-nowrap">{usd(p.price)}<div className="text-[12px] text-muted">every {every(p.bill)}</div></Td>
              <Td className="tabular hidden md:table-cell">{p.status === "active" ? shortDay(p.next_bill_on) : "—"}</Td><Td className="tabular hidden md:table-cell">{p.status === "active" ? shortDay(p.next_visit_on) : "—"}</Td>
              <Td><Badge tone={p.status === "active" ? "success" : p.status === "paused" ? "warning" : "neutral"}>{p.status === "active" ? "Active" : p.status === "paused" ? (p.paused_until ? `Paused to ${shortDay(p.paused_until)}` : "Paused") : "Cancelled"}</Badge></Td>
              {canEdit && <Td><PlanControls id={p.id} status={p.status} today={f.today} /></Td>}
            </tr>))}</tbody>
        </Table></Card>
      )}
    </div>
  );
}
