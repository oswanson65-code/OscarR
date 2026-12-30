import Link from "next/link";
import { notFound } from "next/navigation";
import { requirePage } from "@/lib/auth/context";
import { say, visitKinds } from "@/lib/company/profile";
import { loadFields } from "@/lib/company/load";
import type { FieldValues } from "@/lib/company/fields";
import { FieldValuesForm } from "@/components/crm/field-values";
import { withUser } from "@/lib/db";
import { ScoreBadge } from "@/components/scoring/score-badge";
import { ScoreOverride } from "@/components/scoring/client";
import type { ScoreFactor } from "@/lib/scoring/lead-score";
import { Badge, Card, CardBody, CardHeader, CardTitle, PageHeader } from "@/components/ui/basic";
import { displayName, inTz, money } from "@/lib/server/format";
import { CallButton, CallOutcomes, LeadStatusButton, MessageButton } from "@/components/crm/contact-actions";
import { NoteBox } from "../../conversations/client";
import { EnrollForm, RemoveEnrollmentButton } from "../../workflows/client";
import { localToday } from "@/lib/backoffice/flow";
import { ESTIMATE_STATUS, invoiceStatus, JOB_STATUS, shortDay, usd, type EstimateStatus, type JobStatus } from "@/lib/backoffice/types";
import { PLAYBOOK_BY_ID, isPlaybookId } from "@/lib/workflows/playbooks";

type WorkRow = { kind: "job" | "estimate" | "invoice" | "plan"; id: string; number: number; title: string; status: string; total: number; paid: number; at: Date | null; due: string | null };
type Event = { at: Date; kind: string; title: string; detail: string | null };

export default async function CustomerPage({ params }: { params: Promise<{ id: string }> }) {
  const ctx = await requirePage("customers.view");
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const tz = ctx.location.timezone;
  const kinds = visitKinds(ctx.company);

  const data = await withUser(ctx.userId, async (tx) => {
    const [c] = await tx<{ id: string; full_name: string | null; email: string | null; phone: string | null; address1: string | null; city: string | null; state: string | null; postal_code: string | null; source: string | null; tags: string[]; dnd: boolean; lifecycle: string; lifecycle_reason: string | null; created: Date; customer_concerns: string | null; owner: string | null; ghl_id: string | null; custom: FieldValues }[]>`
      select c.id, c.custom, c.full_name, c.email::text, c.phone, c.address1, c.city, c.state, c.postal_code, c.source, c.tags, c.dnd, c.lifecycle, c.lifecycle_reason,
        coalesce(c.ghl_created_at, c.created_at) as created, c.customer_concerns, u.name as owner, c.ghl_id
      from contacts c left join ghl_users u on u.location_id = c.location_id and u.ghl_id = c.assigned_ghl_user_id where c.id = ${id} and c.location_id = ${ctx.location.id}`;
    if (!c) return null;
    const [attr] = await tx<{ first_source: string | null; first_campaign: string | null; first_ad: string | null; first_landing_page: string | null; last_source: string | null; last_campaign: string | null; click_ids: Record<string, string> | null }[]>`
      select first_source, first_campaign, first_ad, first_landing_page, last_source, last_campaign, click_ids from lead_attribution where contact_id = ${id}`;
    const consent = await tx<{ channel: string; status: string; method: string | null; recorded_at: Date }[]>`
      select channel, status, method, recorded_at from consent_records where contact_id = ${id} order by recorded_at desc limit 10`;
    const opps = await tx<{ id: string; name: string | null; status: string; value: number; stage: string | null }[]>`
      select o.id, o.name, o.status, o.monetary_value::float as value, s.name as stage from opportunities o left join pipeline_stages s on s.id = o.stage_id
      where o.contact_id = ${id} order by o.updated_at desc`;
    const events = await tx<Event[]>`
      select m.sent_at as at, 'message' as kind,
        initcap(m.direction) || ' ' || upper(m.channel) as title, left(coalesce(m.subject || ': ', '') || coalesce(m.body, ''), 400) as detail
      from messages m where m.contact_id = ${id}
      union all
      select n.created_at, 'note', 'Note by ' || coalesce(p.full_name, 'team'), n.body from internal_notes n left join profiles p on p.id = n.author_id where n.contact_id = ${id}
      union all
      select a.starts_at, 'appointment', case a.kind when 'water_test' then ${kinds.water_test} when 'installation' then ${kinds.installation} when 'service' then ${kinds.service} else ${kinds.other} end || ' · ' || a.status, a.address from appointments a where a.contact_id = ${id}
      union all
      select h.changed_at, 'stage', 'Moved to ' || coalesce(s.name, 'unknown stage') || case when h.source = 'steady_os' then ${` in ${ctx.company.product}`} else '' end,
        case when h.to_status is distinct from h.from_status then 'Status ' || coalesce(h.to_status, '') else null end
      from opportunity_stage_history h join opportunities o on o.id = h.opportunity_id left join pipeline_stages s on s.id = h.to_stage_id where o.contact_id = ${id}
      union all
      select r.recorded_at, 'consent', 'Consent ' || r.status || ' (' || r.channel || ')', r.method from consent_records r where r.contact_id = ${id}
      order by at desc limit 300`;
    const [score] = await tx<{ score: number; factors: ScoreFactor[]; computed_at: Date; override_score: number | null; override_reason: string | null; overridden_by_name: string | null }[]>`
      select ls.score, ls.factors, ls.computed_at, ls.override_score, ls.override_reason, coalesce(p.full_name, p.email) as overridden_by_name
      from lead_scores ls left join profiles p on p.id = ls.overridden_by where ls.contact_id = ${id}`;
    const enrollments = await tx<{ id: string; status: string; name: string; created_at: Date; reason: string | null }[]>`
      select e.id, e.status, w.name, e.created_at, coalesce(e.error, e.remove_reason) as reason from workflow_enrollments e join ghl_workflows w on w.id = e.workflow_id
      where e.contact_id = ${id} order by e.created_at desc limit 10`;
    const workflows = await tx<{ id: string; name: string; playbook: string | null }[]>`
      select w.id, w.name, l.playbook from ghl_workflows w left join workflow_playbook_links l on l.workflow_id = w.id
      where w.location_id = ${ctx.location.id} and w.removed_at is null and w.status = 'published' order by w.name`;
    const work = await tx<WorkRow[]>`
      select 'job' as kind, id, number, title, status, total::float as total, 0::float as paid, starts_at as at, null::text as due, created_at from work_orders where contact_id = ${id}
      union all select 'estimate', id, number, title, status, total::float, 0, null, null, created_at from estimates where contact_id = ${id}
      union all select 'invoice', id, case when flyra_id is null then number else 0 end, title, status, total::float, amount_paid::float, null, due_on::text, created_at from invoices where contact_id = ${id}
      union all select 'plan', id, 0, name, status, price::float, 0, null, next_visit_on::text, created_at from service_plans where contact_id = ${id}
      order by created_at desc limit 40`;
    const today = await localToday(tx, ctx.location.id), fields = await loadFields(tx, ctx.organization.id);
    return { fields, work, today, c, attr, consent, opps, events, score, enrollments, workflows };
  });
  if (!data) notFound();
  const { c } = data;
  const won = data.opps.filter((o) => o.status === "won").reduce((s, o) => s + o.value, 0);

  return (
    <div>
      <PageHeader title={displayName(c)} description={`${c.lifecycle === "customer" ? "Customer" : c.lifecycle === "not_lead" ? `Not a lead (${(c.lifecycle_reason ?? "set aside").toLowerCase()}) · Contact` : "Lead"} since ${inTz(c.created, tz, { month: "short", day: "numeric", year: "numeric" })}${c.owner ? ` · Owner: ${c.owner}` : ""}`}
        actions={<>{c.dnd && <Badge tone="danger">Opted out of messages</Badge>}{!c.ghl_id && ctx.company.features.gohighlevel && <Badge tone="warning">Not yet in GoHighLevel</Badge>}</>} />
      <div className="mb-4 flex flex-wrap items-center gap-2">
        {c.phone && <CallButton phone={c.phone} name={displayName(c)} />}
        {ctx.permissions.has("conversations.reply") && !c.dnd && <MessageButton contactId={c.id} name={displayName(c)} />}
        {ctx.permissions.has("leads.edit") && c.phone && c.lifecycle !== "not_lead" && <CallOutcomes contactId={c.id} className="w-full sm:w-auto" />}
        {ctx.permissions.has("leads.edit") && (c.lifecycle === "lead" || c.lifecycle === "not_lead") && <LeadStatusButton contactId={c.id} isLead={c.lifecycle === "lead"} className="text-muted" />}
      </div>
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[1fr_340px] [&>*]:min-w-0">
        <Card>
          <CardHeader><CardTitle>Timeline</CardTitle><span className="text-[12px] text-muted">{data.events.length} events</span></CardHeader>
          <ol className="divide-y">
            {data.events.length === 0 && <li className="p-4 text-[13px] text-muted">No activity yet.</li>}
            {data.events.map((e, i) => (
              <li key={i} className="grid grid-cols-[120px_1fr] gap-3 px-4 py-2.5 text-[13px]">
                <time className="tabular text-[12px] text-muted">{inTz(e.at, tz, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}</time>
                <div className="min-w-0">
                  <div className="font-medium">{e.title}</div>
                  {e.detail && <div className="whitespace-pre-wrap break-words text-muted">{e.detail}</div>}
                </div>
              </li>
            ))}
          </ol>
        </Card>
        <div className="space-y-4 max-lg:order-first">
          {ctx.permissions.has("jobs.view") && (
            <Card><CardHeader><CardTitle>Work and billing</CardTitle></CardHeader><CardBody className="space-y-3 text-[13px]">
              {data.work.length === 0 && <div className="text-muted">No estimates, jobs or invoices yet.</div>}
              <ul className="space-y-2.5">{data.work.map((w) => <WorkItem key={w.id} w={w} today={data.today} tz={tz} money={ctx.permissions.has("billing.view")} />)}</ul>
              <div className="flex flex-wrap gap-1.5">
                {([["Estimate", "/estimates/new", "billing.edit"], ["Job", "/jobs/new", "jobs.book"], ["Invoice", "/invoices/new", "billing.edit"], ["Service plan", "/plans", "billing.edit"]] as const).filter(([, , p]) => ctx.permissions.has(p)).map(([l, href]) => (
                  <Link key={l} href={`${href}?contact=${c.id}`} className="rounded-full border px-3 py-1.5 text-[12.5px] font-medium hover:border-primary/50 hover:text-primary">+ {l}</Link>
                ))}
              </div>
            </CardBody></Card>
          )}
          <Card><CardHeader><CardTitle>Contact</CardTitle></CardHeader><CardBody className="space-y-1 text-[13px]">
            <div>{c.phone ?? "No phone"}</div><div>{c.email ?? "No email"}</div>
            <div className="text-muted">{[c.address1, c.city, c.state, c.postal_code].filter(Boolean).join(", ") || "No address"}</div>
            {c.customer_concerns && <div className="pt-2"><span className="text-muted">Concerns: </span>{c.customer_concerns}</div>}
            {c.tags.length > 0 && <div className="flex flex-wrap gap-1 pt-2">{c.tags.map((t) => <Badge key={t}>{t}</Badge>)}</div>}
          </CardBody></Card>
          {data.fields.length > 0 && (
            <Card><CardHeader><CardTitle>Details</CardTitle></CardHeader><CardBody><FieldValuesForm contactId={c.id} fields={data.fields} values={c.custom} canEdit={ctx.permissions.has("customers.edit")} /></CardBody></Card>
          )}
          <Card><CardHeader><CardTitle>Lead score</CardTitle>{data.score && <ScoreBadge score={data.score.override_score ?? data.score.score} overridden={data.score.override_score != null} />}</CardHeader><CardBody className="space-y-2 text-[13px]">
            {!data.score && <div className="text-muted">Not scored yet. Scores refresh after each sync, or from the Leads page.</div>}
            {data.score && (
              <>
                {data.score.override_score != null && (
                  <div className="rounded bg-surface-muted px-2 py-1.5 text-[12.5px]">
                    Set by hand to {data.score.override_score}{data.score.overridden_by_name ? ` by ${data.score.overridden_by_name}` : ""}: {data.score.override_reason}. Calculated score: {data.score.score}.
                  </div>
                )}
                <ul className="space-y-0.5">
                  {data.score.factors.map((f) => (
                    <li key={f.id} className="flex justify-between gap-2"><span>{f.label}</span><span className={f.points < 0 ? "tabular text-danger" : "tabular text-success"}>{f.points > 0 ? "+" : ""}{f.points}</span></li>
                  ))}
                </ul>
                <div className="text-[11.5px] text-muted">Rules-based score from this contact&apos;s records. Updated {inTz(data.score.computed_at, tz, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}.</div>
                {ctx.permissions.has("leads.edit") && <ScoreOverride contactId={c.id} overridden={data.score.override_score != null} current={data.score.override_score ?? data.score.score} />}
              </>
            )}
          </CardBody></Card>
          <Card><CardHeader><CardTitle>Lead source</CardTitle></CardHeader><CardBody className="space-y-1 text-[13px]">
            <div><span className="text-muted">Recorded source: </span>{c.source ?? "Unknown"}</div>
            <div><span className="text-muted">First touch: </span>{[data.attr?.first_source, data.attr?.first_campaign, data.attr?.first_ad].filter(Boolean).join(" · ") || "—"}</div>
            <div><span className="text-muted">Last touch: </span>{[data.attr?.last_source, data.attr?.last_campaign].filter(Boolean).join(" · ") || "—"}</div>
            {data.attr?.first_landing_page && <div className="truncate"><span className="text-muted">Landing page: </span>{data.attr.first_landing_page}</div>}
            {data.attr?.click_ids && <div className="text-[12px] text-muted">Click IDs captured: {Object.keys(data.attr.click_ids).join(", ")}</div>}
          </CardBody></Card>
          <Card><CardHeader><CardTitle>Opportunities</CardTitle><span className="tabular text-[12px] text-muted">{money(won)} won (booked)</span></CardHeader><CardBody className="space-y-2 text-[13px]">
            {data.opps.length === 0 && <div className="text-muted">None</div>}
            {data.opps.map((o) => <div key={o.id} className="flex justify-between gap-2"><span>{o.name ?? "Opportunity"} <span className="text-muted">· {o.stage ?? o.status}</span></span><span className="tabular">{money(o.value)}</span></div>)}
            <Link href="/pipeline" className="text-primary hover:underline">Open pipeline</Link>
          </CardBody></Card>
          <Card><CardHeader><CardTitle>Consent</CardTitle></CardHeader><CardBody className="space-y-1 text-[13px]">
            {data.consent.length === 0 ? <div className="text-muted">No consent records. Treat as unknown: do not send automated texts.</div> :
              data.consent.map((r, i) => <div key={i} className="flex justify-between"><span>{r.channel}: {r.status}</span><span className="text-muted">{r.method}</span></div>)}
          </CardBody></Card>
          {ctx.company.features.gohighlevel && <Card><CardHeader><CardTitle>GoHighLevel workflows</CardTitle></CardHeader><CardBody className="space-y-2 text-[13px]">
            {data.enrollments.length === 0 && <div className="text-muted">Not added to any workflow from {ctx.company.product}. Workflows GoHighLevel starts on its own show in GoHighLevel.</div>}
            {data.enrollments.map((e) => (
              <div key={e.id} className="flex items-start justify-between gap-2">
                <div className="min-w-0"><div>{e.name}</div>
                  <div className="text-[12px] text-muted">{({ queued: "Waiting to start", enrolled: "In workflow", removing: "Removing", removed: "Removed", failed: "Failed", demo: "Demo, not sent" } as Record<string, string>)[e.status] ?? e.status} · {inTz(e.created_at, tz, { month: "short", day: "numeric" })}{e.reason ? ` · ${e.reason}` : ""}</div></div>
                {(e.status === "queued" || e.status === "enrolled") && ctx.permissions.has("conversations.reply") && <RemoveEnrollmentButton enrollmentId={e.id} />}
              </div>
            ))}
            {ctx.permissions.has("conversations.reply") && !c.dnd && (
              <EnrollForm contactId={c.id} workflows={data.workflows
                .filter((w) => !isPlaybookId(w.playbook) || PLAYBOOK_BY_ID[w.playbook].enrollable)
                .map((w) => ({ id: w.id, label: isPlaybookId(w.playbook) ? `${say(PLAYBOOK_BY_ID[w.playbook].name, ctx.company)}: ${w.name}` : w.name }))} />
            )}
          </CardBody></Card>}
          <Card><CardBody><NoteBox contactId={c.id} /></CardBody></Card>
        </div>
      </div>
    </div>
  );
}

function WorkItem({ w, today, tz, money: showMoney }: { w: WorkRow; today: string; tz: string; money: boolean }) {
  const st = w.kind === "job" ? JOB_STATUS[w.status as JobStatus] : w.kind === "estimate" ? ESTIMATE_STATUS[w.status as EstimateStatus]
    : w.kind === "invoice" ? invoiceStatus({ status: w.status, total: w.total, amount_paid: w.paid, due_on: w.due }, today)
    : { label: w.status === "active" ? "Active" : w.status === "paused" ? "Paused" : "Cancelled", tone: w.status === "active" ? "success" as const : "neutral" as const };
  const name = { job: "Job", estimate: "Estimate", invoice: "Invoice", plan: "Service plan" }[w.kind];
  return (
    <li className="flex items-start justify-between gap-3">
      <div className="min-w-0"><Link href={w.kind === "plan" ? "/plans" : `/${w.kind}s/${w.id}`} className="font-medium hover:text-primary hover:underline">{w.title}</Link>
        <div className="text-[12px] text-muted">{name}{w.number > 0 && ` #${w.number}`}{w.at && ` · ${inTz(w.at, tz, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}`}{w.kind === "plan" && w.status === "active" && ` · next visit ${shortDay(w.due!)}`}{showMoney && w.total > 0 && ` · ${usd(w.total)}`}</div></div>
      <Badge tone={st.tone} className="shrink-0">{st.label}</Badge>
    </li>
  );
}
