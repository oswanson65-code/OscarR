import { requirePage } from "@/lib/auth/context";
import { withUser } from "@/lib/db";
import { PageHeader } from "@/components/ui/basic";
import { EstimateForm } from "@/components/backoffice/forms";
import { formData } from "@/lib/backoffice/queries";
import { requestNow } from "@/lib/server/format";
import { localToday } from "@/lib/backoffice/flow";

export const metadata = { title: "New estimate" };
export default async function NewEstimate({ searchParams }: { searchParams: Promise<{ contact?: string }> }) {
  const ctx = await requirePage("billing.edit");
  const { contact } = await searchParams;
  const d = await withUser(ctx.userId, async (tx) => {
    const f = await formData(tx, ctx.location.id, contact);
    return { ...f, expires: await localToday(tx, ctx.location.id, new Date(requestNow() + f.settings.estimateValidDays * 86400_000)) };
  });
  return <div className="mx-auto max-w-4xl"><PageHeader title="New estimate" description="Offer up to four options. The customer picks one and approves it online." />
    <EstimateForm contact={d.contact} items={d.items} people={d.people} taxRate={d.settings.taxRate} expiresOn={d.expires} /></div>;
}
