import "server-only";
import { claim, complete, fail, type JobRow } from "@/lib/jobs/queue";
import { importEntity, processWebhookEvent, pushContactAssignment, pushNewContact, pushOpportunity, sendMessage, type ImportEntity } from "@/lib/ghl/sync";
import { recomputeActions } from "@/lib/actions/engine";
import { recomputeLeadScores } from "@/lib/scoring/recompute";
import { runAutomations } from "@/lib/automations/run";
import { GhlApiError, NotConnectedError } from "@/lib/ghl/client";
import { withSystem } from "@/lib/db";
import { syncWorkflows } from "@/lib/workflows/sync";
import { enforceEnrollmentStops, runEnrollment, runRemoval } from "@/lib/workflows/enroll";

type Handler = (job: JobRow) => Promise<unknown>;

export const handlers: Record<string, Handler> = {
  "ghl.import": (j) => importEntity(j.location_id!, j.payload.entity as ImportEntity, (j.payload.cursor as never) ?? null, (j.payload.mode as "initial" | "reconcile") ?? "initial"),
  "ghl.webhook": (j) => processWebhookEvent(Number(j.payload.eventId)),
  "ghl.push.opportunity": (j) => pushOpportunity(String(j.payload.opportunityId)),
  "ghl.push.contact": (j) => pushNewContact(String(j.payload.contactId)),
  "ghl.send.message": (j) => sendMessage(String(j.payload.messageId)),
  "ghl.push.contact_assignment": (j) => pushContactAssignment(String(j.payload.contactId)),
  "ghl.workflows.sync": (j) => syncWorkflows(j.location_id!),
  "ghl.workflow.enroll": (j) => runEnrollment(String(j.payload.enrollmentId)),
  "ghl.workflow.remove": (j) => runRemoval(String(j.payload.enrollmentId)),
  // Data changed: refresh lead scores first (the action center uses them), then the action list, then automations.
  "actions.recompute": async (j) => {
    // Opt-outs and closed deals end workflow enrollments first, before anything new is proposed.
    await enforceEnrollmentStops(j.location_id!);
    await recomputeLeadScores(j.location_id!);
    await recomputeActions(j.location_id!);
    await runAutomations(j.location_id!);
  },
};

/** Runs ready jobs until the time budget is used. Called by Vercel Cron every minute and after webhooks. */
export async function runWorker({ budgetMs = 50_000, batch = 10 } = {}) {
  const started = Date.now();
  const stats = { succeeded: 0, retried: 0, dead: 0 };
  while (Date.now() - started < budgetMs) {
    const jobs = await claim(batch);
    if (jobs.length === 0) break;
    for (const job of jobs) {
      const handler = handlers[job.type];
      try {
        if (!handler) throw new Error(`No handler for job type ${job.type}`);
        await handler(job);
        await complete(job.id);
        stats.succeeded++;
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        // A missing connection or a 4xx other than rate limiting will not fix itself by retrying.
        const retryable = !(e instanceof NotConnectedError) && !(e instanceof GhlApiError && !e.retryable);
        const dead = await fail(job, msg, retryable);
        if (dead) {
          stats.dead++;
          await notifyFailure(job, msg);
        } else stats.retried++;
      }
    }
  }
  return stats;
}

async function notifyFailure(job: JobRow, msg: string) {
  if (!job.location_id) return;
  await withSystem(async (tx) => {
    if (job.type === "ghl.push.opportunity") {
      await tx`update opportunities set sync_state = 'push_failed' where id = ${String(job.payload.opportunityId)}`;
    }
    if (job.type === "ghl.send.message") {
      await tx`update messages set status = 'failed' where id = ${String(job.payload.messageId)}`;
    }
    if (job.type === "ghl.workflow.enroll") {
      await tx`update workflow_enrollments set status = 'failed', error = ${msg.slice(0, 500)} where id = ${String(job.payload.enrollmentId)} and status = 'queued'`;
    }
    if (job.type === "ghl.push.contact") {
      await tx`update contacts set sync_state = 'push_failed' where id = ${String(job.payload.contactId)}`;
    }
    // Tell the people who manage integrations for this location.
    await tx`
      insert into notifications (profile_id, location_id, kind, title, body, link)
      select distinct m.profile_id, ${job.location_id}, 'sync_failure', 'A GoHighLevel sync step failed',
             ${`${job.type}: ${msg.slice(0, 300)}`}, '/integrations'
      from memberships m join locations l on l.organization_id = m.organization_id
      join role_permissions rp on rp.role = m.role and rp.permission = 'integrations.manage'
      where l.id = ${job.location_id} and m.active and (m.location_id is null or m.location_id = l.id)`;
  });
}
