import { requirePage } from "@/lib/auth/context";
import { withUser } from "@/lib/db";
import { PageHeader } from "@/components/ui/basic";
import { InvoiceForm } from "@/components/backoffice/forms";
import { formData } from "@/lib/backoffice/queries";
import { localToday } from "@/lib/backoffice/flow";
import { requestNow } from "@/lib/server/format";

export const metadata = { title: "New invoice" };
export default async function NewInvoice({ searchParams }: { searchParams: Promise<{ contact?: string }> }) {
  const ctx = await requirePage("billing.edit");
  const { contact } = await searchParams;
  const d = await withUser(ctx.userId, async (tx) => {
    const f = await formData(tx, ctx.location.id, contact);
    return { ...f, due: await localToday(tx, ctx.location.id, new Date(requestNow() + f.settings.invoiceDueDays * 86400_000)) };
  });
  return <div className="mx-auto max-w-4xl"><PageHeader title="New invoice" description="For one-off sales. Jobs and service plans make their own." />
    <InvoiceForm contact={d.contact} items={d.items} taxRate={d.settings.taxRate} dueOn={d.due} /></div>;
}
