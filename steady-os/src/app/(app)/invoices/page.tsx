import Link from "next/link";
import { Plus } from "lucide-react";
import { requirePage } from "@/lib/auth/context";
import { withUser } from "@/lib/db";
import { Badge, Card, EmptyState, PageHeader, Table, Td, Th } from "@/components/ui/basic";
import { Button } from "@/components/ui/button";
import { Pills, StatRow } from "@/components/backoffice/page-parts";
import { localToday } from "@/lib/backoffice/flow";
import { invoiceStatus, shortDay, usd } from "@/lib/backoffice/types";
import { displayName } from "@/lib/server/format";

export const metadata = { title: "Invoices" };
const FILTERS = { all: "All", draft: "To send", open: "Unpaid", overdue: "Overdue", paid: "Paid" };

export default async function InvoicesPage({ searchParams }: { searchParams: Promise<{ status?: string }> }) {
  const ctx = await requirePage("billing.view");
  const q = (await searchParams).status ?? "all";
  const f = q in FILTERS ? q : "all";
  const loc = ctx.location.id;
  const { rows, s, today } = await withUser(ctx.userId, async (tx) => {
    const today = await localToday(tx, loc);
    return {
      today,
      rows: await tx<{ id: string; number: number; title: string; status: string; total: number; amount_paid: number; due_on: string | null; flyra: boolean; full_name: string | null; email: string | null; phone: string | null }[]>`
        select i.id, i.flyra_id is not null as flyra, i.number, i.title, i.status, i.total::float as total, i.amount_paid::float as amount_paid, i.due_on::text, c.full_name, c.email::text, c.phone from invoices i left join contacts c on c.id = i.contact_id
        where i.location_id = ${loc} and case ${f} when 'draft' then i.status = 'draft' and i.flyra_id is null when 'open' then i.status = 'sent' when 'overdue' then i.status = 'sent' and i.due_on < ${today}::date when 'paid' then i.status = 'paid' else true end
        order by i.created_at desc, i.number desc limit 200`,
      s: (await tx<{ owed: number; late: number; late_n: number; drafts: number; got: number; flyra: boolean }[]>`
        select coalesce(sum(total - amount_paid) filter (where status = 'sent'), 0)::float as owed, coalesce(sum(total - amount_paid) filter (where status = 'sent' and due_on < ${today}::date), 0)::float as late,
          count(*) filter (where status = 'sent' and due_on < ${today}::date)::int as late_n, count(*) filter (where status = 'draft' and flyra_id is null)::int as drafts, coalesce(bool_or(flyra_id is not null), false) as flyra,
          (select coalesce(sum(amount), 0) from payments where location_id = ${loc} and received_at > now() - interval '30 days')::float as got from invoices where location_id = ${loc}`)[0],
    };
  });
  return (
    <div>
      <PageHeader title="Invoices" description="Made for you when a job is finished or a plan is due."
        actions={ctx.permissions.has("billing.edit") && <Button asChild><Link href="/invoices/new"><Plus /> New invoice</Link></Button>} />
      <StatRow stats={[["Owed to you", usd(s.owed)], ["Overdue", usd(s.late), `${s.late_n} invoice${s.late_n === 1 ? "" : "s"}`], ["Collected, last 30 days", s.flyra ? "—" : usd(s.got), s.flyra ? "Payments are listed in Flyra" : undefined], ["Ready to send", String(s.drafts)]]} />
      <Pills base="/invoices" param="status" current={f} options={FILTERS} />
      {rows.length === 0 ? <EmptyState title="No invoices here" body="Finish a job with prices on it and its invoice shows up here, ready to send." /> : (
        <Card className="overflow-hidden"><Table>
          <thead><tr><Th>Invoice</Th><Th>Customer</Th><Th className="hidden md:table-cell">Due</Th><Th>Status</Th><Th className="text-right">Owed</Th><Th className="hidden text-right sm:table-cell">Total</Th></tr></thead>
          <tbody>{rows.map((i) => { const st = invoiceStatus(i, today); return (
            <tr key={i.id} className="hover:bg-surface-muted/50">
              <Td><Link href={`/invoices/${i.id}`} className="font-medium hover:text-primary hover:underline">{i.title}</Link><div className="text-[12px] text-muted">{i.flyra ? "From Flyra" : `#${i.number}`}</div></Td>
              <Td>{displayName(i)}</Td><Td className="tabular hidden text-muted md:table-cell">{i.due_on ? shortDay(i.due_on) : "No date"}</Td><Td><Badge tone={st.tone}>{st.label}</Badge></Td>
              <Td className="tabular text-right font-medium">{i.status === "void" ? "—" : usd(i.total - i.amount_paid)}</Td><Td className="tabular hidden text-right text-muted sm:table-cell">{usd(i.total)}</Td>
            </tr>); })}</tbody>
        </Table></Card>
      )}
    </div>
  );
}
