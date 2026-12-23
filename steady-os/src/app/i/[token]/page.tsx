import { notFound } from "next/navigation";
import { Badge, Card } from "@/components/ui/basic";
import { Button } from "@/components/ui/button";
import { LinesTable } from "@/components/backoffice/document";
import { PublicShell } from "@/components/backoffice/public-shell";
import { openPublicInvoice } from "@/lib/backoffice/flow";
import { roundMoney, totals, usd } from "@/lib/backoffice/types";

export const metadata = { title: { absolute: "Your invoice" }, robots: { index: false, follow: false }, referrer: "no-referrer" as const };

export default async function PublicInvoice({ params }: { params: Promise<{ token: string }> }) {
  const i = await openPublicInvoice((await params).token);
  if (!i) notFound();
  const balance = roundMoney(i.total - i.amount_paid);
  const due = new Date(`${i.due_on}T12:00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC", month: "long", day: "numeric", year: "numeric" });
  return (
    <PublicShell brand={i.brand} name={i.company} home={i.home}>
      <div className="flex items-start justify-between gap-4">
        <div><h1 className="text-[26px] font-semibold leading-tight tracking-[-0.03em]">{i.title}</h1><p className="mt-1 text-[14px] text-muted">Invoice #{i.number}{i.full_name && ` for ${i.full_name}`}</p></div>
        {i.status === "paid" && <Badge tone="success">Paid</Badge>}
      </div>
      <Card className="mt-5 p-5">
        <div className="text-[13px] text-muted">{i.status === "paid" ? "Paid in full, thank you!" : `Due ${due}`}</div>
        <div className="tabular text-[40px] font-semibold leading-tight tracking-[-0.04em]">{usd(balance)}</div>
        {balance > 0 && (i.paymentUrl || i.paymentInstructions) && (
          <div className="mt-3 space-y-3 border-t pt-4 text-[14.5px]">
            {i.paymentUrl && <Button asChild className="h-12 w-full text-[15px]"><a href={i.paymentUrl} rel="noreferrer">Pay now</a></Button>}
            {i.paymentInstructions && <div><div className="font-medium">How to pay</div><p className="whitespace-pre-wrap text-muted">{i.paymentInstructions}</p></div>}
          </div>
        )}
        {balance > 0 && !i.paymentUrl && !i.paymentInstructions && <p className="mt-2 text-[14px] text-muted">Reply to our message or call us and we will take your payment.</p>}
      </Card>
      <Card className="mt-4 p-5"><h2 className="text-[16px] font-semibold">Details</h2>
        <LinesTable lines={i.lines} subtotal={totals(i.lines).subtotal} discount={i.discount} tax={i.tax} credit={i.credit} paid={i.amount_paid} total={balance} totalLabel="Balance" /></Card>
    </PublicShell>
  );
}
