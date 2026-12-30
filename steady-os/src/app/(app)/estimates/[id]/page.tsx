import Link from "next/link";
import { notFound } from "next/navigation";
import { requirePage } from "@/lib/auth/context";
import { withUser } from "@/lib/db";
import { Badge, Card, PageHeader } from "@/components/ui/basic";
import { Button } from "@/components/ui/button";
import { MakeJobButton, SendButtons } from "@/components/backoffice/actions";
import { LinesTable } from "@/components/backoffice/document";
import { EstimateForm } from "@/components/backoffice/forms";
import { formData } from "@/lib/backoffice/queries";
import { publicUrl } from "@/lib/backoffice/flow";
import { ESTIMATE_STATUS, shortDay, totals, usd, type EstimateOption, type EstimateStatus } from "@/lib/backoffice/types";
import { displayName, inTz } from "@/lib/server/format";

export const metadata = { title: "Estimate" };
type Row = { id: string; number: number; title: string; message: string; options: EstimateOption[]; tax: number; deposit_percent: number; status: EstimateStatus; public_token: string | null; flyra_id: string | null; total: number; expires_on: string | null; sent_at: Date | null; viewed_at: Date | null; decided_at: Date | null;
  accepted_option_id: string | null; signed_name: string | null; decline_reason: string | null; salesperson_ghl_user_id: string | null; contact_id: string | null; full_name: string | null; email: string | null; phone: string | null; job_id: string | null; job_number: number | null };

export default async function EstimatePage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ edit?: string }> }) {
  const ctx = await requirePage("billing.view");
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const d = await withUser(ctx.userId, async (tx) => {
    const [e] = await tx<Row[]>`select e.id, e.number, e.title, e.message, e.options, e.tax_rate::float as tax, e.deposit_percent, e.status, e.public_token, e.flyra_id, e.total::float as total, e.expires_on::text, e.sent_at, e.viewed_at, e.decided_at, e.accepted_option_id, e.signed_name, e.decline_reason,
        e.salesperson_ghl_user_id, e.contact_id, c.full_name, c.email::text, c.phone, w.id as job_id, w.number as job_number
      from estimates e left join contacts c on c.id = e.contact_id left join work_orders w on w.estimate_id = e.id where e.id = ${id} and e.location_id = ${ctx.location.id}`;
    return e ? { e, f: await formData(tx, ctx.location.id, e.contact_id) } : null;
  });
  if (!d) notFound();
  const { e, f } = d;
  const canEdit = ctx.permissions.has("billing.edit") && !e.flyra_id;
  const open = !["accepted", "declined"].includes(e.status);
  if ((await searchParams).edit && canEdit && open) {
    return <div className="mx-auto max-w-4xl"><PageHeader title={`Edit estimate #${e.number}`} />
      <EstimateForm contact={f.contact} items={f.items} people={f.people} taxRate={f.settings.taxRate} expiresOn={e.expires_on!}
        value={{ id: e.id, title: e.title, message: e.message, depositPercent: e.deposit_percent, expiresOn: e.expires_on!, salesperson: e.salesperson_ghl_user_id, options: e.options }} /></div>;
  }
  const when = (x: Date) => inTz(x, ctx.location.timezone, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
  const facts = [e.sent_at && `Sent ${when(e.sent_at)}`, e.viewed_at && `Opened ${when(e.viewed_at)}`, e.status === "accepted" && `Approved${e.signed_name ? ` by ${e.signed_name}` : ""}${e.decided_at ? ` ${when(e.decided_at)}` : ""}`, e.status === "declined" && `Declined${e.decided_at ? ` ${when(e.decided_at)}` : ""}${e.decline_reason ? `: ${e.decline_reason}` : ""}`].filter(Boolean);
  return (
    <div className="mx-auto max-w-4xl">
      <PageHeader title={e.title} description={`Estimate #${e.number}`} actions={<Badge tone={ESTIMATE_STATUS[e.status].tone}>{ESTIMATE_STATUS[e.status].label}</Badge>} />
      <div className="mb-4 flex flex-wrap items-center gap-2">
        {canEdit && ["draft", "sent", "viewed"].includes(e.status) && <SendButtons kind="estimate" id={e.id} link={publicUrl("e", e.public_token!)} sent={!!e.sent_at} canMessage={ctx.permissions.has("conversations.reply")} />}
        {canEdit && open && <Button asChild variant="secondary"><Link href={`/estimates/${e.id}?edit=1`}>Edit</Link></Button>}
        {e.job_id ? <Button asChild variant="secondary"><Link href={`/jobs/${e.job_id}`}>Open job #{e.job_number}</Link></Button> : canEdit && e.status === "accepted" && <MakeJobButton estimateId={e.id} />}
      </div>
      <Card className="mb-4 p-5 text-[14px]">
        <div className="font-medium">{e.contact_id ? <Link href={`/customers/${e.contact_id}`} className="hover:underline">{displayName(e)}</Link> : "No customer"}</div>
        <div className="text-muted">{e.expires_on ? `Good until ${shortDay(e.expires_on)}` : "No end date"}{e.deposit_percent > 0 && ` · ${e.deposit_percent}% deposit on approval`}</div>
        {facts.map((x) => <div key={String(x)} className="text-muted">{x}</div>)}
        {e.message && <p className="mt-3 whitespace-pre-wrap">{e.message}</p>}
      </Card>
      {e.flyra_id && <Card className="p-5"><div className="text-[12.5px] text-muted">Total</div><div className="tabular text-[22px] font-semibold">{usd(e.total)}</div><p className="mt-1 text-[13px] text-muted">Made in Flyra. The items are listed there.</p></Card>}
      <div className="grid gap-4 md:grid-cols-2">
        {e.options.map((o) => {
          const t = totals(o.lines, o.discount, e.tax);
          return (
            <Card key={o.id} className={`p-5 ${o.id === e.accepted_option_id ? "border-success ring-1 ring-success" : ""}`}>
              <div className="flex items-center justify-between gap-2"><h2 className="text-[16px] font-semibold">{o.name}</h2>{o.id === e.accepted_option_id ? <Badge tone="success">Chosen</Badge> : o.recommended && <Badge tone="info">Recommended</Badge>}</div>
              {o.description && <p className="text-[13.5px] text-muted">{o.description}</p>}
              <LinesTable lines={o.lines} {...t} />
            </Card>
          );
        })}
      </div>
    </div>
  );
}
