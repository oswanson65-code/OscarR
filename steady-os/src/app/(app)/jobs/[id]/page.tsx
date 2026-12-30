import Link from "next/link";
import { notFound } from "next/navigation";
import { MapPin, TriangleAlert } from "lucide-react";
import { requirePage } from "@/lib/auth/context";
import { withUser } from "@/lib/db";
import { Badge, Card, PageHeader } from "@/components/ui/basic";
import { Button } from "@/components/ui/button";
import { CallButton, MessageButton } from "@/components/crm/contact-actions";
import { Checklist, JobButtons, MakeInvoiceButton } from "@/components/backoffice/actions";
import { LinesTable } from "@/components/backoffice/document";
import { JobForm } from "@/components/backoffice/forms";
import { formData } from "@/lib/backoffice/queries";
import { JOB_KINDS, JOB_STATUS, shortDay, totals, type JobKind, type JobStatus, type Line } from "@/lib/backoffice/types";
import { displayName, inTz } from "@/lib/server/format";

export const metadata = { title: "Job" };
type Row = { id: string; number: number; title: string; kind: JobKind; status: JobStatus; starts_at: Date | null; ends_at: Date | null; date: string | null; time: string | null; hours: number | null; due_on: string | null; address: string | null; must_read: string; notes: string;
  checklist: { label: string; done: boolean }[]; lines: Line[]; discount: number; tax: number; total: number; completed_at: Date | null; estimate_id: string | null; plan_id: string | null; assigned_ghl_user_id: string | null; tech: string | null;
  contact_id: string | null; full_name: string | null; email: string | null; phone: string | null; dnd: boolean | null; flyra_id: string | null; description: string; crew: string[] };

export default async function JobPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ edit?: string }> }) {
  const ctx = await requirePage("jobs.view");
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const tz = ctx.location.timezone;
  const d = await withUser(ctx.userId, async (tx) => {
    const [j] = await tx<Row[]>`select w.id, w.number, w.title, w.kind, w.status, w.starts_at, w.ends_at, to_char(w.starts_at at time zone ${tz}, 'YYYY-MM-DD') as date, to_char(w.starts_at at time zone ${tz}, 'HH24:MI') as time,
        (extract(epoch from (w.ends_at - w.starts_at)) / 3600)::float as hours, w.due_on::text, w.address, w.must_read, w.notes, w.checklist, w.lines, w.discount::float as discount, w.tax_rate::float as tax, w.total::float as total, w.completed_at,
        w.estimate_id, w.plan_id, w.flyra_id, w.description,
        array(select coalesce(k.name, 'Team member') from ghl_users k where k.location_id = w.location_id and k.ghl_id = any(w.crew) and k.ghl_id is distinct from w.assigned_ghl_user_id order by k.name) as crew, w.assigned_ghl_user_id, u.name as tech, w.contact_id, c.full_name, c.email::text, c.phone, c.dnd
      from work_orders w left join contacts c on c.id = w.contact_id left join ghl_users u on u.location_id = w.location_id and u.ghl_id = w.assigned_ghl_user_id where w.id = ${id} and w.location_id = ${ctx.location.id}`;
    if (!j) return null;
    const [inv] = await tx<{ id: string; number: number }[]>`select id, number from invoices where work_order_id = ${id} and status <> 'void'`;
    return { j, inv, f: await formData(tx, ctx.location.id, j.contact_id) };
  });
  if (!d) notFound();
  const { j, inv, f } = d;
  const canEdit = ctx.permissions.has("jobs.edit");
  const canBook = ctx.permissions.has("jobs.book");
  const seesMoney = ctx.permissions.has("billing.view");
  const editsMoney = ctx.permissions.has("billing.edit");
  const open = j.status !== "completed" && j.status !== "cancelled";
  if ((await searchParams).edit && canBook && open) {
    return <div className="mx-auto max-w-4xl"><PageHeader title={`Edit job #${j.number}`} />
      <JobForm contact={f.contact} items={f.items} people={f.people} taxRate={j.tax} showPrices={editsMoney}
        flyra={f.flyra} value={{ id: j.id, kind: j.kind, title: j.title, date: j.date ?? "", time: j.time ?? "", hours: j.hours ?? 2, assignee: j.assigned_ghl_user_id, address: j.address ?? "", mustRead: j.must_read, notes: j.notes, lines: editsMoney ? j.lines : [], discount: editsMoney ? j.discount : 0 }} /></div>;
  }
  const t = totals(j.lines, j.discount, j.tax);
  return (
    <div className="mx-auto max-w-4xl">
      <PageHeader title={j.title} description={`Job #${j.number} · ${JOB_KINDS[j.kind]}`} actions={<Badge tone={JOB_STATUS[j.status].tone}>{JOB_STATUS[j.status].label}</Badge>} />
      {j.must_read && <div role="note" className="mb-4 flex items-start gap-2.5 rounded-2xl border border-warning/40 bg-warning/10 px-4 py-3 text-[14px]"><TriangleAlert className="mt-0.5 size-4 shrink-0 text-warning" /><span><strong>Read first:</strong> {j.must_read}</span></div>}
      <div className="mb-4 flex flex-wrap items-center gap-2">
        {canEdit && <JobButtons id={j.id} status={j.status} scheduled={!!j.starts_at} canCancel={canBook} />}
        {canBook && open && <Button asChild variant="secondary"><Link href={`/jobs/${j.id}?edit=1`}>{j.starts_at ? "Edit" : "Set a time"}</Link></Button>}
        {inv && seesMoney && <Button asChild variant="secondary"><Link href={`/invoices/${inv.id}`}>Invoice #{inv.number}</Link></Button>}
        {!inv && !j.flyra_id && j.status !== "cancelled" && j.total > 0 && ctx.permissions.has("billing.edit") && <MakeInvoiceButton jobId={j.id} />}
      </div>
      <div className="grid gap-4 md:grid-cols-2 [&>*]:min-w-0">
        <Card className="space-y-3 p-5 text-[14px]">
          <div>
            <div className="text-[12.5px] text-muted">When</div>
            <div className="font-medium">{j.starts_at ? `${inTz(j.starts_at, tz, { weekday: "long", month: "long", day: "numeric", hour: "numeric", minute: "2-digit" })} to ${inTz(j.ends_at!, tz, { hour: "numeric", minute: "2-digit" })}` : j.due_on ? `Due around ${shortDay(j.due_on)}, no time yet` : "No time yet"}</div>
            <div className="text-muted">{j.tech ? [j.tech, ...j.crew].join(", ") : "No technician yet"}{j.completed_at && ` · Finished ${inTz(j.completed_at, tz, { month: "short", day: "numeric" })}`}</div>
          </div>
          <div>
            <div className="text-[12.5px] text-muted">Customer</div>
            <div className="font-medium">{j.contact_id ? <Link href={`/customers/${j.contact_id}`} className="hover:underline">{displayName(j)}</Link> : "No customer"}</div>
            {j.address && <a className="mt-1 flex items-start gap-1.5 text-primary hover:underline" target="_blank" rel="noreferrer" href={`https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(j.address)}`}><MapPin className="mt-0.5 size-4 shrink-0" />{j.address}</a>}
          </div>
          <div className="flex gap-2">{j.phone && <CallButton phone={j.phone} name={displayName(j)} variant="secondary" />}{j.contact_id && !j.dnd && ctx.permissions.has("conversations.reply") && <MessageButton contactId={j.contact_id} name={displayName(j)} />}</div>
          {j.description && <div><div className="text-[12.5px] text-muted">What to do</div><p className="whitespace-pre-wrap">{j.description}</p></div>}
          {j.notes && <div><div className="text-[12.5px] text-muted">Notes</div><p className="whitespace-pre-wrap">{j.notes}</p></div>}
          <div className="flex flex-wrap gap-x-4 text-[13px]">
            {j.estimate_id && seesMoney && <Link href={`/estimates/${j.estimate_id}`} className="text-primary hover:underline">From an approved estimate</Link>}
            {j.plan_id && <span className="text-muted">Covered by a service plan</span>}
          </div>
        </Card>
        <Card className="p-5"><h2 className="mb-2 text-[15px] font-semibold">Checklist</h2>
          {j.checklist.length ? <Checklist jobId={j.id} items={j.checklist} canEdit={canEdit && open} /> : <p className="text-[13.5px] text-muted">No checklist for this type of job.</p>}</Card>
        {seesMoney && j.lines.length > 0 && <Card className="p-5 md:col-span-2"><h2 className="text-[15px] font-semibold">What is being done</h2><LinesTable lines={j.lines} {...t} /></Card>}
      </div>
    </div>
  );
}
