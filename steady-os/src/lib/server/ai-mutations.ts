"use server";
/**
 * Server actions for Steady AI, approvals, lead scoring and automations. Same rules as mutations.ts: permission
 * check on the server, Zod validation, queries as the signed-in user (row-level security), and an audit entry.
 */
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireAction, AuthzError } from "@/lib/auth/context";
import { withSystem, withUser } from "@/lib/db";
import { ApprovalError, decideApproval } from "@/lib/ai/approvals";
import { verifyAnthropic } from "@/lib/ai/provider";
import { recomputeLeadScores } from "@/lib/scoring/recompute";
import { SCORE_FACTORS, sanitizeWeights } from "@/lib/scoring/lead-score";
import { previewAutomation, runAutomations, type Preview } from "@/lib/automations/run";
import { automationTemplate, mergeConfig } from "@/lib/automations/templates";
import type { FollowUpKind } from "@/lib/followup/kinds";
import type { DisplayMessage } from "@/lib/ai/history";

export type ActionResult = { ok: true; message?: string } | { ok: false; error: string };

function fail(e: unknown): ActionResult {
  if (e instanceof AuthzError || e instanceof ApprovalError) return { ok: false, error: e.message };
  if (e instanceof z.ZodError) return { ok: false, error: e.issues.map((i) => i.message).join(". ") };
  console.error(e);
  return { ok: false, error: "Something went wrong. Nothing was changed." };
}

// ------------------------------------------------------------------ approvals

export async function decideApprovalAction(
  approvalId: string, decision: "approve" | "reject", edits: { note?: string; body?: string; subject?: string } = {},
): Promise<ActionResult> {
  try {
    const ctx = await requireAction("ai.approve");
    const e = z.object({
      note: z.string().max(500).optional(),
      body: z.string().trim().min(1, "The message is empty").max(1600).optional(),
      subject: z.string().trim().max(200).optional(),
    }).parse(edits);
    const r = await decideApproval(ctx, approvalId, { decision: z.enum(["approve", "reject"]).parse(decision), note: e.note, editedBody: e.body, editedSubject: e.subject });
    revalidatePath("/approvals");
    revalidatePath("/conversations");
    return { ok: true, message: r.message };
  } catch (e) {
    return fail(e);
  }
}

// ------------------------------------------------------------------ Steady AI threads

export async function loadThread(threadId: string): Promise<{ ok: true; messages: DisplayMessage[]; title: string } | { ok: false; error: string }> {
  try {
    const ctx = await requireAction("ai.use");
    const id = z.string().uuid().parse(threadId);
    const { threadForDisplay } = await import("@/lib/ai/history");
    return await withUser(ctx.userId, async (tx) => {
      const [t] = await tx<{ title: string; profile_id: string }[]>`select title, profile_id from ai_threads where id = ${id}`;
      if (!t || t.profile_id !== ctx.userId) return { ok: false as const, error: "Conversation not found." };
      return { ok: true as const, title: t.title, messages: await threadForDisplay(tx, id) };
    });
  } catch (e) {
    return fail(e) as { ok: false; error: string };
  }
}

export async function renameThread(threadId: string, title: string): Promise<ActionResult> {
  try {
    const ctx = await requireAction("ai.use");
    const id = z.string().uuid().parse(threadId);
    const t = z.string().trim().min(1, "Enter a title").max(120).parse(title);
    await withUser(ctx.userId, (tx) => tx`update ai_threads set title = ${t} where id = ${id} and profile_id = ${ctx.userId}`);
    revalidatePath("/ai");
    return { ok: true };
  } catch (e) {
    return fail(e);
  }
}

export async function archiveThread(threadId: string): Promise<ActionResult> {
  try {
    const ctx = await requireAction("ai.use");
    const id = z.string().uuid().parse(threadId);
    await withUser(ctx.userId, (tx) => tx`update ai_threads set archived = true where id = ${id} and profile_id = ${ctx.userId}`);
    revalidatePath("/ai");
    return { ok: true, message: "Conversation archived" };
  } catch (e) {
    return fail(e);
  }
}

/** Calls Anthropic with the configured key and records the real result on the Integrations page. */
export async function testAnthropicConnection(): Promise<ActionResult> {
  try {
    const ctx = await requireAction("integrations.manage");
    const r = await verifyAnthropic();
    await withSystem(async (tx) => {
      await tx`
        insert into integration_connections (organization_id, location_id, provider, status, auth_type, last_sync_at, last_success_at, last_error, last_error_at, connected_by, connected_at)
        values (${ctx.location.organizationId}, ${ctx.location.id}, 'anthropic', ${r.ok ? "connected" : "error"}, 'api_key', now(),
          ${r.ok ? new Date() : null}, ${r.ok ? null : r.error}, ${r.ok ? null : new Date()}, ${ctx.userId}, ${r.ok ? new Date() : null})
        on conflict (provider, coalesce(location_id, '00000000-0000-0000-0000-000000000000'::uuid)) do update set
          status = excluded.status, last_sync_at = now(),
          last_success_at = coalesce(excluded.last_success_at, integration_connections.last_success_at),
          last_error = excluded.last_error, last_error_at = coalesce(excluded.last_error_at, integration_connections.last_error_at),
          connected_at = coalesce(integration_connections.connected_at, excluded.connected_at)`;
      await tx`insert into audit_log (organization_id, location_id, actor_id, action, entity, after)
        values (${ctx.location.organizationId}, ${ctx.location.id}, ${ctx.userId}, 'integration.test', 'anthropic', ${tx.json({ ok: r.ok })})`;
    });
    revalidatePath("/integrations");
    return r.ok ? { ok: true, message: `Connected. ${ctx.company.ai} is using ${r.model}.` } : { ok: false, error: r.error };
  } catch (e) {
    return fail(e);
  }
}

// ------------------------------------------------------------------ lead scoring

export async function overrideLeadScore(contactId: string, score: number | null, reason: string): Promise<ActionResult> {
  try {
    const ctx = await requireAction("leads.edit");
    const id = z.string().uuid().parse(contactId);
    const s = score === null ? null : z.number().int().min(0, "Score must be 0 to 100").max(100, "Score must be 0 to 100").parse(score);
    const why = z.string().trim().max(300).parse(reason);
    if (s !== null && !why) return { ok: false, error: "Say why you are overriding the score." };
    const n = await withUser(ctx.userId, async (tx) => {
      const [before] = await tx<{ location_id: string; override_score: number | null }[]>`select location_id, override_score from lead_scores where contact_id = ${id}`;
      if (!before) return 0;
      await tx`update lead_scores set override_score = ${s}, override_reason = ${s === null ? null : why},
        overridden_by = ${s === null ? null : ctx.userId}, overridden_at = ${s === null ? null : new Date()} where contact_id = ${id}`;
      await tx`select write_audit(${before.location_id}, 'lead_score.override', 'contact', ${id}, ${tx.json({ override: before.override_score })}, ${tx.json({ override: s, reason: why })}, null)`;
      return 1;
    });
    if (!n) return { ok: false, error: "This contact has no score yet. Refresh scores first." };
    revalidatePath(`/customers/${id}`);
    revalidatePath("/leads");
    return { ok: true, message: s === null ? "Override removed" : "Score overridden" };
  } catch (e) {
    return fail(e);
  }
}

export async function saveScoringWeights(weights: Record<string, number>): Promise<ActionResult> {
  try {
    const ctx = await requireAction("settings.manage");
    const clean = sanitizeWeights(weights);
    if (Object.keys(clean).some((k) => !(k in SCORE_FACTORS))) throw new AuthzError("Unknown factor.");
    await withUser(ctx.userId, async (tx) => {
      await tx`insert into lead_scoring_config (location_id, weights, updated_by, updated_at) values (${ctx.location.id}, ${tx.json(clean)}, ${ctx.userId}, now())
        on conflict (location_id) do update set weights = excluded.weights, updated_by = excluded.updated_by, updated_at = now()`;
      await tx`select write_audit(${ctx.location.id}, 'lead_scoring.update', 'location', ${ctx.location.id}, null, ${tx.json(clean)}, null)`;
    });
    await recomputeLeadScores(ctx.location.id);
    revalidatePath("/settings");
    return { ok: true, message: "Saved. Lead scores were recalculated." };
  } catch (e) {
    return fail(e);
  }
}

export async function refreshLeadScores(): Promise<ActionResult> {
  try {
    const ctx = await requireAction("leads.view");
    const r = await recomputeLeadScores(ctx.location.id);
    revalidatePath("/leads");
    return { ok: true, message: `Scored ${r.scored} contacts` };
  } catch (e) {
    return fail(e);
  }
}

// ------------------------------------------------------------------ automations

const automationPatch = z.object({
  enabled: z.boolean().optional(),
  mode: z.enum(["test", "live"]).optional(),
  handledInGhl: z.boolean().optional(),
  config: z.object({
    action: z.enum(["message", "ghl_workflow"]).default("message"),
    workflowId: z.string().uuid().nullable().default(null),
    channel: z.enum(["auto", "sms", "email"]),
    template: z.string().trim().min(1, "Write the message").max(1000),
    subject: z.string().trim().max(200),
    delayMinutes: z.number().int().min(0).max(1440),
    maxPerRun: z.number().int().min(1).max(100),
  }).optional(),
});

export async function updateAutomation(automationId: string, patch: z.input<typeof automationPatch>): Promise<ActionResult> {
  try {
    const ctx = await requireAction("automations.manage");
    const id = z.string().uuid().parse(automationId);
    const p = automationPatch.parse(patch);
    await withUser(ctx.userId, async (tx) => {
      const [a] = await tx<{ template: FollowUpKind; enabled: boolean; mode: string; config: unknown; handled_in_ghl: boolean; location_id: string }[]>`
        select template, enabled, mode, config, handled_in_ghl, location_id from automations where id = ${id} and location_id = ${ctx.location.id} for update`;
      if (!a) throw new AuthzError("Automation not found.");
      const handled = p.handledInGhl ?? a.handled_in_ghl;
      const config = p.config ? mergeConfig(a.template, p.config, ctx.company) : mergeConfig(a.template, a.config, ctx.company);
      if (config.action === "ghl_workflow") {
        if (!config.workflowId) throw new AuthzError("Choose the GoHighLevel workflow to add contacts to.");
        const [w] = await tx<{ status: string }[]>`select status from ghl_workflows where id = ${config.workflowId} and location_id = ${a.location_id} and removed_at is null`;
        if (!w) throw new AuthzError("That workflow is not in this location's GoHighLevel account.");
      }
      // "Handled in GoHighLevel" blocks Steady OS messages. Adding contacts to a workflow is the workflow's own start, so it may run.
      const enabled = handled && config.action === "message" ? false : p.enabled ?? a.enabled;
      const handledSource = p.handledInGhl === undefined ? undefined : p.handledInGhl ? "manual" : null;
      await tx`update automations set enabled = ${enabled}, mode = ${p.mode ?? a.mode}, handled_in_ghl = ${handled},
        handled_source = ${handledSource === undefined ? tx`handled_source` : handledSource},
        config = ${tx.json(config as never)}, updated_by = ${ctx.userId} where id = ${id}`;
      await tx`select write_audit(${a.location_id}, 'automation.update', 'automation', ${id},
        ${tx.json({ enabled: a.enabled, mode: a.mode, handledInGhl: a.handled_in_ghl })}, ${tx.json({ enabled, mode: p.mode ?? a.mode, handledInGhl: handled, configChanged: !!p.config })}, null)`;
    });
    revalidatePath("/automation");
    return { ok: true, message: "Saved" };
  } catch (e) {
    return fail(e);
  }
}

export async function previewAutomationAction(automationId: string): Promise<{ ok: true; items: Preview[] } | { ok: false; error: string }> {
  try {
    const ctx = await requireAction("automations.manage");
    const id = z.string().uuid().parse(automationId);
    const items = await withUser(ctx.userId, async (tx) => {
      const [a] = await tx<{ template: FollowUpKind; config: unknown }[]>`select template, config from automations where id = ${id} and location_id = ${ctx.location.id}`;
      if (!a || !automationTemplate(a.template, ctx.company)) throw new AuthzError("Automation not found.");
      return previewAutomation(tx, ctx.location.id, a.template, a.config, ctx.location.timezone);
    });
    return { ok: true, items };
  } catch (e) {
    return fail(e) as { ok: false; error: string };
  }
}

export async function runAutomationsNow(): Promise<ActionResult> {
  try {
    const ctx = await requireAction("automations.manage");
    await recomputeLeadScores(ctx.location.id);
    const r = await runAutomations(ctx.location.id, { force: true });
    revalidatePath("/automation");
    revalidatePath("/approvals");
    return { ok: true, message: r.ran === 0 ? "No automations are on." : `Ran ${r.ran} automation${r.ran === 1 ? "" : "s"}. ${r.created} new approval request${r.created === 1 ? "" : "s"}.` };
  } catch (e) {
    return fail(e);
  }
}
