import "server-only";
import { claim, complete, enqueue, fail, type JobRow } from "@/lib/jobs/queue";
import { IMPORT_ORDER, importEntity, processWebhookEvent, pushContactAssignment, pushNewContact, pushOpportunity, pushOptOut, sendMessage, type ImportEntity } from "@/lib/ghl/sync";
import { recomputeActions } from "@/lib/actions/engine";
import { recomputeLeadScores } from "@/lib/scoring/recompute";
import { reclassifyContacts } from "@/lib/leads/reclassify";
import { runAutomations } from "@/lib/automations/run";
import { GhlApiError, NotConnectedError } from "@/lib/ghl/client";
import { FlyraError } from "@/lib/flyra/client";
import { pushDeal, pushLead } from "@/lib/flyra/push";
import { runSync, startSync, syncFailed, type Progress } from "@/lib/flyra/sync";
import { withSystem } from "@/lib/db";
import { runBackOffice } from "@/lib/backoffice/run";
import { sendAlert } from "@/lib/own/alerts";
import { ensureDeals } from "@/lib/own/pipeline";
import { fetchMetaLead } from "@/lib/own/meta";
import { runFollowups } from "@/lib/own/followups";
import { SendError } from "@/lib/messaging/send";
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
  "ghl.push.opt_out": (j) => pushOptOut(String(j.payload.contactId), j.payload.optedOut === true),
  "flyra.start": (j) => startSync(j.location_id!, j.payload.force === true),
  "flyra.sync": (j) => runSync(j.location_id!, j.payload as Progress),
  "flyra.push.lead": (j) => pushLead(String(j.payload.contactId)),
  "flyra.push.deal": (j) => pushDeal(String(j.payload.opportunityId)),
  "ghl.workflows.sync": (j) => syncWorkflows(j.location_id!),
  "ghl.workflow.enroll": (j) => runEnrollment(String(j.payload.enrollmentId)),
  "ghl.workflow.remove": (j) => runRemoval(String(j.payload.enrollmentId)),
  "own.alert": (j) => sendAlert(j.location_id!, String(j.payload.text)),
  "meta.lead": (j) => fetchMetaLead(j.location_id!, j.payload as { leadId: string; formId: string | null; adId: string | null }),
  // Data changed: sort leads from everyone else, refresh lead scores (the action center uses them), then the action list, then automations.
  "actions.recompute": async (j) => {
    // Opt-outs and closed deals end workflow enrollments first, before anything new is proposed.
    await enforceEnrollmentStops(j.location_id!);
    await reclassifyContacts(j.location_id!);
    await ensureDeals(j.location_id!);
    await recomputeLeadScores(j.location_id!);
    // Plans, bills and reminders come first so new work is on the list. If they fail, the list is still rebuilt before the error is reported.
    const backOffice = await runBackOffice(j.location_id!).then(() => runFollowups(j.location_id!)).then(() => null, (e: unknown) => e);
    await recomputeActions(j.location_id!);
    await runAutomations(j.location_id!);
    if (backOffice) throw backOffice;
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
        // GoHighLevel was switched off after this change was queued: it stays here, and that is not a failure.
        if (e instanceof NotConnectedError && await keepHere(job)) { await complete(job.id); stats.succeeded++; continue; }
        const msg = e instanceof Error ? e.message : String(e);
        // A missing connection or a 4xx other than rate limiting will not fix itself by retrying.
        const retryable = !(e instanceof NotConnectedError) && !((e instanceof GhlApiError || e instanceof SendError || e instanceof FlyraError) && !e.retryable);
        const dead = await fail(job, msg, retryable);
        if (dead) {
          stats.dead++;
          // Reporting a failure must never stop the other jobs in this batch.
          await notifyFailure(job, msg).catch((err) => console.error("could not record a job failure", err));
          await continueImport(job, e).catch((err) => console.error("could not continue the import", err));
        } else stats.retried++;
      }
    }
  }
  return stats;
}

/** True when GoHighLevel was disconnected on purpose, so a change meant for it has nowhere to go. An expired sign-in is still reported. */
async function keepHere(job: JobRow): Promise<boolean> {
  if (job.type.startsWith("flyra.")) return true;
  if (!job.type.startsWith("ghl.push.") || !job.location_id) return false;
  return withSystem(async (tx) => {
    const [c] = await tx<{ status: string }[]>`select status::text from integration_connections where location_id = ${job.location_id} and provider = 'gohighlevel'`;
    if (c && c.status !== "disconnected") return false;
    if (job.type === "ghl.push.opportunity") await tx`update opportunities set sync_state = 'local_only' where id = ${String(job.payload.opportunityId)}`;
    if (job.type === "ghl.push.contact") await tx`update contacts set sync_state = 'local_only' where id = ${String(job.payload.contactId)}`;
    return true;
  });
}

/** One part of a sync failing for good (say, a missing permission) must not keep the parts after it from running. */
async function continueImport(job: JobRow, e: unknown) {
  if (job.type !== "ghl.import" || e instanceof NotConnectedError) return;
  const next = IMPORT_ORDER[IMPORT_ORDER.indexOf(job.payload.entity as ImportEntity) + 1];
  if (next) await enqueue("ghl.import", { entity: next, cursor: null, mode: job.payload.mode }, { locationId: job.location_id });
}

async function notifyFailure(job: JobRow, msg: string) {
  if (!job.location_id) return;
  // A missed refresh is tried again by itself and shown on the Integrations page.
  if (job.type === "flyra.sync") return syncFailed(job.location_id, msg);
  await withSystem(async (tx) => {
    if (job.type === "ghl.push.opportunity") {
      await tx`update opportunities set sync_state = 'push_failed' where id = ${String(job.payload.opportunityId)}`;
    }
    if (job.type === "flyra.push.deal") await tx`update opportunities set sync_state = 'push_failed' where id = ${String(job.payload.opportunityId)} and ghl_id is null`;
    if (job.type === "ghl.send.message") {
      await tx`update messages set status = 'failed' where id = ${String(job.payload.messageId)} and status <> 'unconfirmed'`;
    }
    if (job.type === "ghl.workflow.enroll") {
      await tx`update workflow_enrollments set status = 'failed', error = ${msg.slice(0, 500)} where id = ${String(job.payload.enrollmentId)} and status = 'queued'`;
    }
    if (job.type === "ghl.push.contact") {
      await tx`update contacts set sync_state = 'push_failed' where id = ${String(job.payload.contactId)}`;
    }
    const title = ({ "ghl.send.message": "A message did not send", "meta.lead": "A Facebook lead could not be read", "own.alert": "A text alert to your cell did not send", "flyra.push.lead": "A new lead did not reach Flyra", "flyra.push.deal": "A pipeline change did not reach Flyra" } as Record<string, string>)[job.type]
      ?? (job.type.startsWith("ghl.") ? "A GoHighLevel sync step failed" : "Something in the background failed");
    // Tell the people who manage integrations for this location.
    await tx`
      insert into notifications (profile_id, location_id, kind, title, body, link)
      select distinct m.profile_id, ${job.location_id}::uuid, 'sync_failure', ${title},
             ${job.type.startsWith("ghl.") ? `${job.type}: ${msg.slice(0, 300)}` : msg.slice(0, 300)}, ${/^(ghl|flyra)\./.test(job.type) ? "/integrations" : "/settings?tab=leads"}
      from memberships m join locations l on l.organization_id = m.organization_id
      join role_permissions rp on rp.role = m.role and rp.permission = 'integrations.manage'
      where l.id = ${job.location_id} and m.active and (m.location_id is null or m.location_id = l.id)`;
  });
}
