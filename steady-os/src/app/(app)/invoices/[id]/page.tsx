import Link from "next/link";
import { notFound } from "next/navigation";
import { requirePage } from "@/lib/auth/context";
import { withUser } from "@/lib/db";
import { Badge, Card, PageHeader } from "@/components/ui/basic";
import { PaymentButton, SendButtons, VoidButton } from "@/components/backoffice/actions";
import { LinesTable } from "@/components/backoffice/document";
import { localToday, publicUrl } from "@/lib/backoffice/flow";
import { invoiceStatus, PAYMENT_METHODS, roundMoney, totals, shortDay, usd, type Line, type PaymentMethod } from "@/lib/backoffice/types";
import { displayName, inTz } from "@/lib/server/format";

export const metadata = { title: "Invoice" };
type Row = { id: string; number: number; title: string; status: string; lines: Line[]; discount: number; tax: number; credit: number; total: number; amount_paid: number; due_on: string; public_token: string; sent_at: Date | null; viewed_at: Date | null;
  work_order_id: string | null; contact_id: string | null; full_name: string | null; email: string | null; phone: string | null };

export default async function InvoicePage({ params }: { params: Promise<{ id: string }> }) {
  const ctx = await requirePage("billing.view");
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const tz = ctx.location.timezone;
  const d = await withUser(ctx.userId, async (tx) => {
    const [i] = await tx<Row[]>`select i.id, i.number, i.title, i.status, i.lines, i.discount::float as discount, i.tax::float as tax, i.credit::float as credit, i.total::float as total, i.amount_paid::float as amount_paid, i.due_on::text, i.public_token, i.sent_at, i.viewed_at,
      i.work_order_id, i.contact_id, c.full_name, c.email::text, c.phone from invoices i left join contacts c on c.id = i.contact_id where i.id = ${id} and i.location_id = ${ctx.location.id}`;
    if (!i) return null;
    const pays = await tx<{ id: string; amount: number; method: PaymentMethod; reference: string; received_at: Date; by: string | null }[]>`
      select p.id, p.amount::float as amount, p.method, p.reference, p.received_at, pr.full_name as by from payments p left join profiles pr on pr.id = p.recorded_by where p.invoice_id = ${id} order by p.received_at`;
    return { i, pays, today: await localToday(tx, ctx.location.id) };
  });
  if (!d) notFound();
  const { i, pays, today } = d;
  const st = invoiceStatus(i, today);
  const balance = roundMoney(i.total - i.amount_paid);
  const live = i.status === "draft" || i.status === "sent";
  const canEdit = ctx.permissions.has("billing.edit");
  const when = (x: Date) => inTz(x, tz, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
  return (
    <div className="mx-auto max-w-3xl">
      <PageHeader title={i.title} description={`Invoice #${i.number}`} actions={<Badge tone={st.tone}>{st.label}</Badge>} />
      {canEdit && live && <div className="mb-4 flex flex-wrap items-center gap-2">
        <SendButtons kind="invoice" id={i.id} link={publicUrl("i", i.public_token)} sent={!!i.sent_at} canMessage={ctx.permissions.has("conversations.reply")} />
        <PaymentButton invoiceId={i.id} balance={balance} />{i.amount_paid === 0 && <VoidButton id={i.id} />}</div>}
      <Card className="p-5">
        <div className="mb-2 flex flex-wrap justify-between gap-3 border-b pb-4 text-[14px]">
          <div><div className="font-medium">{i.contact_id ? <Link href={`/customers/${i.contact_id}`} className="hover:underline">{displayName(i)}</Link> : "No customer"}</div>
            {i.work_order_id && ctx.permissions.has("jobs.view") && <Link href={`/jobs/${i.work_order_id}`} className="text-[13px] text-primary hover:underline">Open the job</Link>}</div>
          <div className="text-right text-muted"><div>Due {shortDay(i.due_on)}</div>{i.sent_at && <div className="text-[13px]">Sent {when(i.sent_at)}</div>}{i.viewed_at && <div className="text-[13px]">Opened {when(i.viewed_at)}</div>}</div>
        </div>
        <LinesTable lines={i.lines} subtotal={totals(i.lines).subtotal} discount={i.discount} tax={i.tax} credit={i.credit} paid={i.amount_paid} total={balance} totalLabel="Balance" />
      </Card>
      {pays.length > 0 && <Card className="mt-4 p-5"><h2 className="mb-1 text-[15px] font-semibold">Payments</h2><ul className="divide-y text-[14px]">
        {pays.map((p) => <li key={p.id} className="flex justify-between gap-3 py-2.5"><div>{PAYMENT_METHODS[p.method]}{p.reference && ` · ${p.reference}`}<div className="text-[12.5px] text-muted">{when(p.received_at)}{p.by && ` · recorded by ${p.by}`}</div></div><span className="tabular font-medium">{usd(p.amount)}</span></li>)}</ul></Card>}
    </div>
  );
}
