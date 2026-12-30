import { requirePage } from "@/lib/auth/context";
import { withUser } from "@/lib/db";
import { PageHeader } from "@/components/ui/basic";
import { JobForm } from "@/components/backoffice/forms";
import { formData } from "@/lib/backoffice/queries";

export const metadata = { title: "New job" };
export default async function NewJob({ searchParams }: { searchParams: Promise<{ contact?: string; date?: string }> }) {
  const ctx = await requirePage("jobs.edit");
  const sp = await searchParams;
  const d = await withUser(ctx.userId, (tx) => formData(tx, ctx.location.id, sp.contact));
  return <div className="mx-auto max-w-4xl"><PageHeader title="New job" description="Put an install, service visit or delivery on the schedule." />
    <JobForm contact={d.contact} items={d.items} people={d.people} taxRate={d.settings.taxRate} date={/^\d{4}-\d{2}-\d{2}$/.test(sp.date ?? "") ? sp.date : ""} flyra={d.flyra} showPrices={ctx.permissions.has("billing.edit")} /></div>;
}
