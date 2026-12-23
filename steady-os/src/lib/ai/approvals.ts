import "server-only";
import { z } from "zod";
import { withSystem, withUser, type Tx } from "@/lib/db";
import { enqueue, enqueueRecompute } from "@/lib/jobs/queue";
import type { AppContext } from "@/lib/auth/context";
import type { Permission } from "@/lib/auth/permissions";
import { canMessage, nextSendTime } from "@/lib/followup/compliance";
import { loadReach } from "@/lib/followup/recommend";
import { checkEnrollment, createEnrollment, EnrollError } from "@/lib/workflows/enroll";

/**
 * Approval workflow. Steady AI and automations never act directly: they create an approval request, and only a
 * person with `ai.approve` plus the module permission for that action can carry it out. Execution runs as the
 * approving user, so row-level security applies, and every guardrail is checked again at that moment.
 */
export const APPROVAL_KINDS = {
  send_message: { label: "Send a message", permission: "conversations.reply" as Permission },
  move_opportunity: { label: "Move an opportunity", permission: "pipeline.edit" as Permission },
  add_note: { label: "Add an internal note", permission: "customers.view" as Permission },
  create_task: { label: "Create a follow-up task", permission: "actions.view" as Permission },
  enroll_workflow: { label: "Add to a GoHighLevel workflow", permission: "conversations.reply" as Permission },
} as const;
export type ApprovalKind = keyof typeof APPROVAL_KINDS;

export const payloadSchemas = {
  send_message: z.object({
    contactId: z.string().uuid(),
    channel: z.enum(["sms", "email"]),
    body: z.string().trim().min(1).max(1600),
    subject: z.string().trim().max(200).optional(),
  }),
  move_opportunity: z.object({ opportunityId: z.string().uuid(), stageId: z.string().uuid(), stageName: z.string().max(120) }),
  add_note: z.object({ contactId: z.string().uuid(), body: z.string().trim().min(1).max(4000) }),
  create_task: z.object({
    contactId: z.string().uuid().nullable(),
    title: z.string().trim().min(1).max(200),
    action: z.string().trim().min(1).max(500),
    dueAt: z.string().datetime({ offset: true }).nullable(),
  }),
  enroll_workflow: z.object({ contactId: z.string().uuid(), workflowId: z.string().uuid(), workflowName: z.string().max(300) }),
} as const;

export type NewApproval = {
  kind: ApprovalKind;
  title: string;
  summary?: string | null;
  payload: unknown;
  contactId?: string | null;
  source: "steady_ai" | "automation";
  threadId?: string | null;
  automationId?: string | null;
};

/** Creates a pending approval as the requesting user (RLS checks they may use Steady AI in this location). */
export async function createApproval(tx: Tx, ctx: Pick<AppContext, "userId" | "location">, a: NewApproval): Promise<string> {
  const payload = payloadSchemas[a.kind].parse(a.payload);
  const [row] = await tx<{ id: string }[]>`
    insert into approvals (organization_id, location_id, kind, title, summary, payload, contact_id, source, requested_by, thread_id, automation_id)
    values (${ctx.location.organizationId}, ${ctx.location.id}, ${a.kind}, ${a.title.slice(0, 200)}, ${a.summary ?? null},
      ${tx.json(payload as never)}, ${a.contactId ?? null}, ${a.source}, ${ctx.userId}, ${a.threadId ?? null}, ${a.automationId ?? null})
    returning id`;
  await tx`select write_ai_audit(${ctx.location.id}, 'approval.request', 'approval', ${row.id}, ${tx.json({ kind: a.kind, title: a.title, source: a.source })})`;
  return row.id;
}

/** Same, for automations, which run as the system (no signed-in user). */
export async function createSystemApproval(tx: Tx, loc: { id: string; organizationId: string }, a: NewApproval): Promise<string> {
  const payload = payloadSchemas[a.kind].parse(a.payload);
  const [row] = await tx<{ id: string }[]>`
    insert into approvals (organization_id, location_id, kind, title, summary, payload, contact_id, source, automation_id)
    values (${loc.organizationId}, ${loc.id}, ${a.kind}, ${a.title.slice(0, 200)}, ${a.summary ?? null},
      ${tx.json(payload as never)}, ${a.contactId ?? null}, ${a.source}, ${a.automationId ?? null})
    returning id`;
  await tx`insert into audit_log (organization_id, location_id, actor_kind, action, entity, entity_id, after)
    values (${loc.organizationId}, ${loc.id}, 'system', 'approval.request', 'approval', ${row.id}, ${tx.json({ kind: a.kind, title: a.title, source: a.source })})`;
  return row.id;
}

export class ApprovalError extends Error {}

type Decision = { decision: "approve" | "reject"; note?: string | null; editedBody?: string | null; editedSubject?: string | null };

/**
 * Approves (and immediately carries out) or rejects a pending approval. Returns a message for the person.
 * The approval row is locked for the whole transaction, so two people cannot act on it twice.
 */
export async function decideApproval(ctx: AppContext, approvalId: string, d: Decision): Promise<{ message: string; status: string }> {
  if (!ctx.permissions.has("ai.approve")) throw new ApprovalError("You do not have permission to approve actions.");
  const id = z.string().uuid().parse(approvalId);

  const out = await withUser(ctx.userId, async (tx) => {
    const [a] = await tx<{ id: string; kind: ApprovalKind; status: string; payload: unknown; location_id: string; expires_at: Date; source: string; title: string }[]>`
      select id, kind, status, payload, location_id, expires_at, source, title from approvals where id = ${id} for update`;
    if (!a) throw new ApprovalError("Approval not found.");
    if (a.location_id !== ctx.location.id) throw new ApprovalError("Switch to this approval's location to decide it.");
    if (a.status !== "pending") throw new ApprovalError(`This request was already ${a.status}.`);
    if (a.expires_at.getTime() < Date.now()) {
      await tx`update approvals set status = 'expired' where id = ${id}`;
      throw new ApprovalError("This request expired. Ask Steady AI again if it is still needed.");
    }
    const note = d.note?.trim().slice(0, 500) || null;

    if (d.decision === "reject") {
      await tx`update approvals set status = 'rejected', decided_by = ${ctx.userId}, decided_at = now(), decision_note = ${note} where id = ${id}`;
      await tx`select write_audit(${a.location_id}, 'approval.reject', 'approval', ${id}, null, ${tx.json({ kind: a.kind, note })}, null)`;
      return { message: "Rejected. Nothing was done.", status: "rejected", jobs: [] as Job[] };
    }

    const need = APPROVAL_KINDS[a.kind].permission;
    if (!ctx.permissions.has(need)) throw new ApprovalError("You do not have permission to carry out this action.");

    let payload = payloadSchemas[a.kind].parse(a.payload);
    if (a.kind === "send_message" && (d.editedBody || d.editedSubject)) {
      payload = payloadSchemas.send_message.parse({ ...payload, body: d.editedBody ?? (payload as { body: string }).body, subject: d.editedSubject ?? (payload as { subject?: string }).subject });
    }

    const res = await EXECUTE[a.kind](tx, ctx, payload as never, { approvalId: id, source: a.source });
    await tx`update approvals set status = ${res.status}, decided_by = ${ctx.userId}, decided_at = now(), decision_note = ${note},
      executed_at = now(), payload = ${tx.json(payload as never)}, result = ${tx.json(res.result as never)} where id = ${id}`;
    await tx`select write_audit(${a.location_id}, 'approval.approve', 'approval', ${id}, null, ${tx.json({ kind: a.kind, source: a.source, result: res.result })}, null)`;
    return { message: res.message, status: res.status, jobs: res.jobs };
  });

  for (const j of out.jobs) await enqueue(j.type, j.payload, { locationId: ctx.location.id, idempotencyKey: j.key, runAfter: j.runAfter });
  await enqueueRecompute(ctx.location.id);
  return { message: out.message, status: out.status };
}

type Job = { type: string; payload: Record<string, unknown>; key: string; runAfter?: Date };
type ExecResult = { status: "executed" | "scheduled"; message: string; result: Record<string, unknown>; jobs: Job[] };
type Executor<K extends ApprovalKind> = (
  tx: Tx, ctx: AppContext, p: z.infer<(typeof payloadSchemas)[K]>, meta: { approvalId: string; source: string },
) => Promise<ExecResult>;

const sendMessage: Executor<"send_message"> = async (tx, ctx, p, meta) => {
  const [c] = await tx<{ id: string; location_id: string }[]>`select id, location_id from contacts where id = ${p.contactId} and location_id = ${ctx.location.id}`;
  if (!c) throw new ApprovalError("Contact not found.");
  const reach = (await loadReach(tx, [c.id])).get(c.id)!;
  const check = canMessage(reach, p.channel);
  if (!check.ok) throw new ApprovalError(`Not sent: ${check.reason}`);

  let [conv] = await tx<{ id: string }[]>`select id from conversations where contact_id = ${c.id} order by last_message_at desc nulls last limit 1`;
  if (!conv) {
    // Users cannot insert conversations directly; the system creates the local thread for this contact.
    [conv] = await withSystem((s) => s<{ id: string }[]>`insert into conversations (location_id, contact_id) values (${c.location_id}, ${c.id}) returning id`);
  }
  const [loc] = await tx<{ timezone: string; qs: string; qe: string }[]>`
    select timezone, quiet_hours_start::text as qs, quiet_hours_end::text as qe from locations where id = ${c.location_id}`;
  const now = new Date();
  const sendAt = nextSendTime(now, loc.timezone, loc.qs, loc.qe);
  const scheduled = sendAt.getTime() > now.getTime();
  const status = ctx.location.isDemo ? "demo_not_sent" : scheduled ? "scheduled" : "pending";

  const [m] = await tx<{ id: string }[]>`
    insert into messages (location_id, conversation_id, contact_id, channel, direction, body, subject, status, sent_by, sent_at)
    values (${c.location_id}, ${conv.id}, ${c.id}, ${p.channel}, 'outbound', ${p.body}, ${p.subject ?? null}, ${status}, ${ctx.userId}, ${sendAt})
    returning id`;
  await tx`update conversations set last_message_at = ${sendAt}, last_message_preview = left(${p.body}, 200), last_message_direction = 'outbound', unread_count = 0 where id = ${conv.id}`;
  await tx`update contacts set first_contacted_at = coalesce(first_contacted_at, ${sendAt}) where id = ${c.id}`;
  await tx`select write_audit(${c.location_id}, 'message.send', 'message', ${m.id}, null, ${tx.json({ channel: p.channel, length: p.body.length, approvalId: meta.approvalId, source: meta.source })}, null)`;

  const jobs: Job[] = ctx.location.isDemo ? [] : [{ type: "ghl.send.message", payload: { messageId: m.id }, key: `send:${m.id}`, runAfter: sendAt }];
  const when = new Intl.DateTimeFormat("en-US", { timeZone: loc.timezone, weekday: "short", hour: "numeric", minute: "2-digit" }).format(sendAt);
  return {
    status: scheduled && !ctx.location.isDemo ? "scheduled" : "executed",
    message: ctx.location.isDemo ? "Approved. Demo location, so nothing was sent."
      : scheduled ? `Approved. It is quiet hours, so it will send at ${when}.` : "Approved and sending.",
    result: { messageId: m.id, conversationId: conv.id, sendAt: sendAt.toISOString() },
    jobs,
  };
};

const moveOpportunity: Executor<"move_opportunity"> = async (tx, ctx, p, meta) => {
  const [o] = await tx<{ stage_id: string | null; status: string; location_id: string; ghl_id: string | null }[]>`
    select stage_id, status, location_id, ghl_id from opportunities where id = ${p.opportunityId} for update`;
  if (!o) throw new ApprovalError("Opportunity not found.");
  const [s] = await tx<{ pipeline_id: string; steady_stage: string | null; name: string }[]>`
    select pipeline_id, steady_stage, name from pipeline_stages where id = ${p.stageId} and location_id = ${o.location_id}`;
  if (!s) throw new ApprovalError("That stage no longer exists.");
  if (o.stage_id === p.stageId) return { status: "executed", message: `Already in ${s.name}.`, result: { unchanged: true }, jobs: [] };
  const status = s.steady_stage === "closed_won" ? "won" : s.steady_stage === "closed_lost" ? "lost" : "open";
  await tx`update opportunities set stage_id = ${p.stageId}, pipeline_id = ${s.pipeline_id}, status = ${status}, stage_entered_at = now(),
    won_at = case when ${status} = 'won' then coalesce(won_at, now()) else null end,
    sync_state = ${o.ghl_id && !ctx.location.isDemo ? "pending_push" : "local_only"} where id = ${p.opportunityId}`;
  await tx`insert into opportunity_stage_history (opportunity_id, location_id, from_stage_id, to_stage_id, from_status, to_status, changed_by, source)
    values (${p.opportunityId}, ${o.location_id}, ${o.stage_id}, ${p.stageId}, ${o.status}, ${status}, ${ctx.userId}, 'steady_os')`;
  await tx`select write_audit(${o.location_id}, 'opportunity.move', 'opportunity', ${p.opportunityId}, ${tx.json({ stageId: o.stage_id, status: o.status })}, ${tx.json({ stageId: p.stageId, status, approvalId: meta.approvalId })}, null)`;
  const jobs: Job[] = o.ghl_id && !ctx.location.isDemo ? [{ type: "ghl.push.opportunity", payload: { opportunityId: p.opportunityId }, key: `push.opp:${meta.approvalId}` }] : [];
  return { status: "executed", message: `Approved. Moved to ${s.name}.`, result: { stage: s.name }, jobs };
};

const addNote: Executor<"add_note"> = async (tx, ctx, p, meta) => {
  const [c] = await tx<{ location_id: string }[]>`select location_id from contacts where id = ${p.contactId} and location_id = ${ctx.location.id}`;
  if (!c) throw new ApprovalError("Contact not found.");
  const [n] = await tx<{ id: string }[]>`insert into internal_notes (location_id, contact_id, body, author_id) values (${c.location_id}, ${p.contactId}, ${p.body}, ${ctx.userId}) returning id`;
  await tx`select write_audit(${c.location_id}, 'note.create', 'note', ${n.id}, null, ${tx.json({ approvalId: meta.approvalId })}, null)`;
  return { status: "executed", message: "Approved. Note added.", result: { noteId: n.id }, jobs: [] };
};

const createTask: Executor<"create_task"> = async (tx, ctx, p, meta) => {
  if (p.contactId) {
    const [c] = await tx`select 1 from contacts where id = ${p.contactId} and location_id = ${ctx.location.id}`;
    if (!c) throw new ApprovalError("Contact not found.");
  }
  // Tasks are written by the system (users only update them); the checks above ran as the approving user.
  const [t] = await withSystem((s) => s<{ id: string }[]>`
    insert into tasks (location_id, kind, title, recommended_action, priority_score, priority_reasons, owner_id, due_at, contact_id, dedupe_key)
    values (${ctx.location.id}, 'custom', ${p.title}, ${p.action}, 50, ${["Follow-up task approved from Steady AI (+50)"]}, ${ctx.userId},
      ${p.dueAt ? new Date(p.dueAt) : null}, ${p.contactId}, ${`custom:${meta.approvalId}`})
    returning id`);
  await tx`select write_audit(${ctx.location.id}, 'task.create', 'task', ${t.id}, null, ${tx.json({ approvalId: meta.approvalId })}, null)`;
  return { status: "executed", message: "Approved. Task added to your action center.", result: { taskId: t.id }, jobs: [] };
};

const enrollWorkflow: Executor<"enroll_workflow"> = async (tx, ctx, p, meta) => {
  // Checked as the approving user (they must be able to see the contact), then recorded by the system.
  const check = await checkEnrollment(tx, p.contactId, p.workflowId);
  if (!check.ok) throw new ApprovalError(`Not added: ${check.reason}`);
  try {
    const r = await createEnrollment({
      contactId: p.contactId, workflowId: p.workflowId, source: meta.source === "automation" ? "automation" : "steady_ai",
      requestedBy: ctx.userId, approvalId: meta.approvalId,
    });
    const scheduled = r.runAfter.getTime() > Date.now() + 60_000;
    return {
      status: scheduled && !r.demo ? "scheduled" : "executed",
      message: r.demo ? "Approved. Demo location, so nothing was sent to GoHighLevel."
        : scheduled ? `Approved. It is quiet hours, so the contact joins "${p.workflowName}" in the morning.` : `Approved. Adding the contact to "${p.workflowName}" in GoHighLevel.`,
      result: { enrollmentId: r.id, runAfter: r.runAfter.toISOString() },
      jobs: [],
    };
  } catch (e) {
    if (e instanceof EnrollError) throw new ApprovalError(`Not added: ${e.message}`);
    throw e;
  }
};

const EXECUTE: { [K in ApprovalKind]: Executor<K> } = {
  enroll_workflow: enrollWorkflow,
  send_message: sendMessage,
  move_opportunity: moveOpportunity,
  add_note: addNote,
  create_task: createTask,
};
