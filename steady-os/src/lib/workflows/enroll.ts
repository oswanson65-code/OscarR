import "server-only";
import { withSystem, type Tx } from "@/lib/db";
import { enqueue } from "@/lib/jobs/queue";
import { ghlFor, GhlApiError } from "@/lib/ghl/client";
import { nextSendTime } from "@/lib/followup/compliance";
import { canEnroll, stopReason, type EnrollFacts } from "@/lib/workflows/rules";
import { isPlaybookId, type PlaybookId } from "@/lib/workflows/playbooks";
import type { Check } from "@/lib/followup/compliance";

type Any = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

/**
 * Gathers the facts for one contact and workflow and applies the guardrails. `tx` may be a user transaction
 * (row-level security applies: a contact the person cannot see is "not found") or the system.
 */
export async function checkEnrollment(tx: Tx, contactId: string, workflowId: string): Promise<Check & { facts?: EnrollFacts; locationId?: string; workflowName?: string }> {
  const [c] = await tx<Any[]>`
    select c.id, c.location_id, c.ghl_id, c.dnd,
      coalesce((select jsonb_object_agg(channel, status) from (
        select distinct on (channel) channel, status from consent_records r where r.contact_id = c.id order by channel, recorded_at desc) x), '{}') as consent,
      exists (select 1 from opportunities o where o.contact_id = c.id and o.status in ('won', 'lost')) as closed
    from contacts c where c.id = ${contactId}`;
  if (!c) return { ok: false, reason: "Contact not found." };
  const [w] = await tx<Any[]>`
    select w.id, w.name, w.status, w.removed_at, w.location_id, l.playbook
    from ghl_workflows w left join workflow_playbook_links l on l.workflow_id = w.id where w.id = ${workflowId}`;
  if (!w || w.location_id !== c.location_id) return { ok: false, reason: "Workflow not found for this contact's location." };
  const playbook: PlaybookId | null = isPlaybookId(w.playbook) ? w.playbook : null;

  // Enrollment history is read as the system: these are counts used for the guardrails, not shown.
  const [h] = await withSystem((s) => s<Any[]>`
    select
      exists (select 1 from workflow_enrollments e where e.contact_id = ${c.id} and e.workflow_id = ${w.id} and e.status in ('queued', 'enrolled', 'removing')) as active,
      (select extract(epoch from now() - max(e.created_at)) / 86400 from workflow_enrollments e
        where e.contact_id = ${c.id} and e.workflow_id = ${w.id} and e.status in ('queued', 'enrolled', 'removing', 'removed', 'demo')) as days,
      (select w2.name from workflow_enrollments e join ghl_workflows w2 on w2.id = e.workflow_id join workflow_playbook_links l2 on l2.workflow_id = w2.id
        where e.contact_id = ${c.id} and e.workflow_id <> ${w.id} and e.status in ('queued', 'enrolled') and l2.playbook = ${playbook ?? ""} limit 1) as same_playbook`);

  const facts: EnrollFacts = {
    contact: { ghlId: c.ghl_id, dnd: c.dnd, consent: c.consent ?? {}, hasClosedDeal: c.closed },
    workflow: { name: w.name, status: w.status, removed: !!w.removed_at },
    playbook,
    activeInWorkflow: h.active,
    daysSinceLastInWorkflow: h.days === null ? null : Number(h.days),
    activeSamePlaybook: h.same_playbook ?? null,
  };
  return { ...canEnroll(facts), facts, locationId: c.location_id, workflowName: w.name };
}

export class EnrollError extends Error {}

/**
 * Records an enrollment and queues the GoHighLevel call (after quiet hours, since a workflow's first step can be
 * a text). Run after `checkEnrollment` passed. Writes as the system; the caller has already checked permission.
 */
export async function createEnrollment(input: {
  contactId: string; workflowId: string; source: "user" | "steady_ai" | "automation";
  requestedBy?: string | null; approvalId?: string | null; automationId?: string | null;
}): Promise<{ id: string; runAfter: Date; demo: boolean }> {
  const row = await withSystem(async (s) => {
    const check = await checkEnrollment(s, input.contactId, input.workflowId);
    if (!check.ok) throw new EnrollError(check.reason);
    const [loc] = await s<{ timezone: string; qs: string; qe: string; is_demo: boolean }[]>`
      select timezone, quiet_hours_start::text as qs, quiet_hours_end::text as qe, is_demo from locations where id = ${check.locationId!}`;
    const runAfter = nextSendTime(new Date(), loc.timezone, loc.qs, loc.qe);
    try {
      const [e] = await s<{ id: string }[]>`
        insert into workflow_enrollments (location_id, contact_id, workflow_id, playbook, status, source, requested_by, approval_id, automation_id, run_after, enrolled_at)
        values (${check.locationId!}, ${input.contactId}, ${input.workflowId}, ${check.facts!.playbook}, ${loc.is_demo ? "demo" : "queued"}, ${input.source},
          ${input.requestedBy ?? null}, ${input.approvalId ?? null}, ${input.automationId ?? null}, ${runAfter}, ${loc.is_demo ? new Date() : null})
        returning id`;
      await s`insert into audit_log (organization_id, location_id, actor_id, actor_kind, action, entity, entity_id, after)
        select organization_id, id, ${input.requestedBy ?? null}, ${input.source === "user" ? "user" : input.source === "steady_ai" ? "ai" : "system"},
          'workflow.enroll', 'contact', ${input.contactId}, ${s.json({ workflowId: input.workflowId, workflow: check.workflowName ?? null, enrollmentId: e.id, approvalId: input.approvalId ?? null })}
        from locations where id = ${check.locationId!}`;
      return { id: e.id, locationId: check.locationId!, runAfter, demo: loc.is_demo };
    } catch (err) {
      if ((err as { code?: string }).code === "23505") throw new EnrollError(`Already in "${check.workflowName}".`);
      throw err;
    }
  });
  if (!row.demo) {
    await enqueue("ghl.workflow.enroll", { enrollmentId: row.id }, { locationId: row.locationId, idempotencyKey: `wf.enroll:${row.id}`, runAfter: row.runAfter });
  }
  return { id: row.id, runAfter: row.runAfter, demo: row.demo };
}

/** Job: adds the contact to the workflow in GoHighLevel. Checks opt-out once more, right before the call. */
export async function runEnrollment(enrollmentId: string) {
  const [e] = await withSystem((s) => s<Any[]>`
    select e.id, e.location_id, e.status, e.contact_id, c.ghl_id as contact_ghl_id, c.dnd, w.ghl_id as workflow_ghl_id, w.status as wf_status, w.removed_at
    from workflow_enrollments e join contacts c on c.id = e.contact_id join ghl_workflows w on w.id = e.workflow_id where e.id = ${enrollmentId}`);
  if (!e || e.status !== "queued") return;
  const stop = e.dnd ? "Customer opted out before the workflow started" : e.removed_at ? "Workflow was deleted in GoHighLevel"
    : e.wf_status !== "published" ? "Workflow is no longer published in GoHighLevel" : !e.contact_ghl_id ? "Contact is not in GoHighLevel" : null;
  if (stop) {
    await withSystem((s) => s`update workflow_enrollments set status = 'failed', error = ${stop} where id = ${e.id}`);
    return;
  }
  const client = await ghlFor(e.location_id);
  try {
    await client.request("POST", `/contacts/${encodeURIComponent(e.contact_ghl_id)}/workflow/${encodeURIComponent(e.workflow_ghl_id)}`, { body: {}, once: "adding the contact to the workflow" });
  } catch (err) {
    if (err instanceof GhlApiError && !err.retryable) {
      await withSystem((s) => s`update workflow_enrollments set status = 'failed', error = ${err.message.slice(0, 500)} where id = ${e.id}`);
    }
    throw err;
  }
  await withSystem((s) => s`update workflow_enrollments set status = 'enrolled', enrolled_at = now(), error = null where id = ${e.id}`);
}

/** Marks an enrollment for removal and queues the GoHighLevel call. Safe to call twice. */
export async function requestRemoval(enrollmentId: string, reason: string, actorId: string | null = null) {
  const [e] = await withSystem((s) => s<{ id: string; location_id: string; status: string; contact_id: string }[]>`
    update workflow_enrollments set status = case when status = 'queued' then 'removed' else 'removing' end,
      remove_reason = ${reason.slice(0, 300)}, removed_at = case when status = 'queued' then now() else removed_at end
    where id = ${enrollmentId} and status in ('queued', 'enrolled')
    returning id, location_id, status, contact_id`);
  if (!e) return false;
  await withSystem((s) => s`insert into audit_log (organization_id, location_id, actor_id, actor_kind, action, entity, entity_id, after)
    select organization_id, id, ${actorId}, ${actorId ? "user" : "system"}, 'workflow.remove', 'contact', ${e.contact_id}, ${s.json({ enrollmentId, reason })}
    from locations where id = ${e.location_id}`);
  if (e.status === "removing") {
    await enqueue("ghl.workflow.remove", { enrollmentId: e.id }, { locationId: e.location_id, idempotencyKey: `wf.remove:${e.id}` });
  }
  return true;
}

/** Job: takes the contact out of the workflow in GoHighLevel. */
export async function runRemoval(enrollmentId: string) {
  const [e] = await withSystem((s) => s<Any[]>`
    select e.id, e.location_id, e.status, c.ghl_id as contact_ghl_id, w.ghl_id as workflow_ghl_id
    from workflow_enrollments e join contacts c on c.id = e.contact_id join ghl_workflows w on w.id = e.workflow_id where e.id = ${enrollmentId}`);
  if (!e || e.status !== "removing") return;
  const client = await ghlFor(e.location_id);
  try {
    await client.request("DELETE", `/contacts/${encodeURIComponent(e.contact_ghl_id)}/workflow/${encodeURIComponent(e.workflow_ghl_id)}`, { body: {} });
  } catch (err) {
    // 404/400: the contact already left the workflow in GoHighLevel. Anything else retries.
    if (!(err instanceof GhlApiError && (err.status === 404 || err.status === 400))) throw err;
  }
  await withSystem((s) => s`update workflow_enrollments set status = 'removed', removed_at = now() where id = ${e.id}`);
}

/**
 * Ends enrollments that must stop: the customer opted out or revoked consent, or (for sales sequences) the deal was
 * won or lost. Runs after every sync and nightly, so it also catches changes made directly in GoHighLevel.
 */
export async function enforceEnrollmentStops(locationId: string) {
  const rows = await withSystem((s) => s<Any[]>`
    select e.id, e.playbook, e.enrolled_at, e.created_at, c.dnd,
      exists (select 1 from (select distinct on (channel) channel, status from consent_records r where r.contact_id = c.id order by channel, recorded_at desc) x
        where x.status = 'revoked' and x.channel = 'all') as revoked,
      (select max(coalesce(o.won_at, o.stage_entered_at, o.updated_at)) from opportunities o where o.contact_id = c.id and o.status in ('won', 'lost')) as closed_at
    from workflow_enrollments e join contacts c on c.id = e.contact_id
    where e.location_id = ${locationId} and e.status in ('queued', 'enrolled')`);
  let stopped = 0;
  for (const r of rows) {
    const reason = stopReason(
      { playbook: isPlaybookId(r.playbook) ? r.playbook : null, enrolledAt: r.enrolled_at ?? r.created_at },
      { dnd: r.dnd, consentRevoked: r.revoked, closedAt: r.closed_at ? new Date(r.closed_at) : null },
    );
    if (reason && (await requestRemoval(r.id, reason))) stopped++;
  }
  return stopped;
}
