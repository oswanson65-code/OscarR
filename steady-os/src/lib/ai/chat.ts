import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";
import { withUser } from "@/lib/db";
import type { AppContext } from "@/lib/auth/context";
import { provider, NotConfiguredError, type AiProvider } from "@/lib/ai/provider";
import { contextBlock, systemPrompt } from "@/lib/ai/prompt";
import { TOOL_BY_NAME, toolDefinitions, toolsFor, type AiTool } from "@/lib/ai/tools";

type Block = Anthropic.Beta.BetaContentBlock;
type Param = Anthropic.Beta.BetaMessageParam;

export type ChatEvent =
  | { type: "thread"; id: string; title: string }
  | { type: "text"; delta: string }
  | { type: "tool"; id: string; name: string; label: string; status: "running" | "ok" | "error" | "denied" | "approval"; summary?: string }
  | { type: "approval"; id: string; title: string }
  | { type: "notice"; text: string }
  | { type: "done" }
  | { type: "error"; message: string };

export const MAX_TOOL_ROUNDS = 8;
const MAX_STORED_MESSAGES = 160;
const MAX_RESULT_CHARS = 60_000;

export const TOOL_LABELS: Record<string, string> = {
  get_business_metrics: "Reading dashboard metrics",
  run_growth_scenario: "Running the growth simulator",
  search_contacts: "Searching contacts",
  get_contact_details: "Opening a customer record",
  list_opportunities: "Reading the pipeline",
  list_appointments: "Reading appointments",
  get_action_center: "Reading the action center",
  get_follow_up_recommendations: "Finding follow-ups",
  get_team_performance: "Comparing the team",
  get_lead_sources: "Comparing lead sources",
  propose_message: "Drafting a message for approval",
  propose_stage_change: "Proposing a pipeline change",
  propose_note: "Proposing a note",
  propose_task: "Proposing a task",
  search_company_knowledge: "Searching the library",
  open_company_document: "Reading a document",
  get_my_training: "Checking training",
  report_knowledge_gap: "Sending the question to management",
};

/**
 * After a mid-answer fallback to another model, blocks the first model produced before the `fallback` block
 * (other than text) must not be echoed back, and its tool calls never ran. Keep the fallback block where it is.
 */
export function replayable(content: Block[]): Block[] {
  const last = content.map((b) => b.type).lastIndexOf("fallback" as Block["type"]);
  if (last < 0) return content;
  return content.filter((b, i) => i >= last || b.type === "text");
}

const textOf = (content: Block[]) => content.filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === "text").map((b) => b.text).join("");

export const chatInput = z.object({
  threadId: z.string().uuid().nullable().optional(),
  message: z.string().trim().min(1, "Type a question first").max(8000),
  page: z.string().max(200).nullable().optional(),
});

/**
 * Runs one user turn: stores the question, lets the model call allow-listed tools (each run as this user, under
 * row-level security, and logged), streams the answer, and stores every message exactly as exchanged.
 */
export async function runChat(ctx: AppContext, input: z.infer<typeof chatInput>, emit: (e: ChatEvent) => void, opts: { signal?: AbortSignal; ai?: AiProvider } = {}) {
  const ai = opts.ai ?? provider();
  const allowed = toolsFor(ctx.permissions);
  const toolDefs = toolDefinitions(allowed, ctx.company);

  // 1. Thread and history.
  const { threadId, history } = await withUser(ctx.userId, async (tx) => {
    let id = input.threadId ?? null;
    if (id) {
      const [t] = await tx<{ id: string; location_id: string; profile_id: string }[]>`select id, location_id, profile_id from ai_threads where id = ${id}`;
      if (!t || t.profile_id !== ctx.userId) throw new ChatError("Conversation not found.");
      if (t.location_id !== ctx.location.id) throw new ChatError("This conversation belongs to another location. Switch location or start a new conversation.");
    } else {
      const title = input.message.replace(/\s+/g, " ").slice(0, 80);
      [{ id }] = await tx<{ id: string }[]>`
        insert into ai_threads (organization_id, location_id, profile_id, title) values (${ctx.location.organizationId}, ${ctx.location.id}, ${ctx.userId}, ${title}) returning id`;
      emit({ type: "thread", id: id!, title });
    }
    const rows = await tx<{ kind: string; content: unknown }[]>`
      select kind, content from ai_messages where thread_id = ${id} and kind <> 'notice' order by id`;
    if (rows.length > MAX_STORED_MESSAGES) throw new ChatError("This conversation is very long. Start a new one to keep answers fast and accurate.");
    const userBlocks: Anthropic.Beta.BetaContentBlockParam[] = [
      { type: "text", text: `<context>\n${contextBlock({ locationName: ctx.location.name, isDemo: ctx.location.isDemo, timezone: ctx.location.timezone, userName: ctx.fullName ?? ctx.email, roles: ctx.roles, now: new Date(), page: input.page })}\n</context>` },
      { type: "text", text: input.message },
    ];
    await tx`insert into ai_messages (thread_id, location_id, kind, content, text) values (${id}, ${ctx.location.id}, 'user', ${tx.json(userBlocks as never)}, ${input.message})`;
    await tx`update ai_threads set updated_at = now() where id = ${id}`;
    const history: Param[] = rows.map((r) => ({ role: r.kind === "assistant" ? "assistant" : "user", content: r.content as never }));
    history.push({ role: "user", content: userBlocks });
    return { threadId: id!, history };
  });

  // 2. The tool loop.
  const messages = history;
  for (let round = 0; ; round++) {
    const msg = await ai.streamTurn({
      system: systemPrompt(ctx.company), messages, tools: toolDefs, signal: opts.signal,
      onText: (delta) => emit({ type: "text", delta }),
    });
    const content = replayable(msg.content);

    if (msg.stop_reason === "refusal") {
      await saveNotice(ctx, threadId, REFUSED(ctx));
      emit({ type: "notice", text: REFUSED(ctx) });
      break;
    }
    const toolUses = content.filter((b): b is Anthropic.Beta.BetaToolUseBlock => b.type === "tool_use");
    if (toolUses.length > 0 && msg.stop_reason === "max_tokens") {
      // A tool call cut off mid-input must never run.
      await saveNotice(ctx, threadId, "The answer was cut off. Ask again, or narrow the question.");
      emit({ type: "notice", text: "The answer was cut off. Ask again, or narrow the question." });
      break;
    }
    if (msg.stop_reason === "pause_turn") {
      await saveMessages(ctx, threadId, [{ kind: "assistant", content, text: textOf(content), model: msg.model, usage: msg.usage }]);
      messages.push({ role: "assistant", content });
      continue;
    }
    if (toolUses.length === 0) {
      await saveMessages(ctx, threadId, [{ kind: "assistant", content, text: textOf(content), model: msg.model, usage: msg.usage }]);
      if (msg.stop_reason === "max_tokens") emit({ type: "notice", text: "The answer hit its length limit." });
      break;
    }

    // Run every requested tool (in order), then return all results in one message.
    const results: Anthropic.Beta.BetaToolResultBlockParam[] = [];
    for (const tu of toolUses) results.push(await runTool(ctx, threadId, tu, allowed, emit));
    await saveMessages(ctx, threadId, [
      { kind: "assistant", content, text: textOf(content), model: msg.model, usage: msg.usage },
      { kind: "tool_results", content: results, text: null },
    ]);
    messages.push({ role: "assistant", content }, { role: "user", content: results });

    if (round + 1 >= MAX_TOOL_ROUNDS) {
      await saveNotice(ctx, threadId, TOO_LONG(ctx));
      emit({ type: "notice", text: TOO_LONG(ctx) });
      break;
    }
  }
  emit({ type: "done" });
  return { threadId };
}

export class ChatError extends Error {}
const REFUSED = (ctx: AppContext) => `${ctx.company.ai} could not help with that request. Try rephrasing it.`;
const TOO_LONG = (ctx: AppContext) => `${ctx.company.ai} stopped after many lookups. Ask a narrower question to continue.`;

async function runTool(
  ctx: AppContext, threadId: string, tu: Anthropic.Beta.BetaToolUseBlock, allowed: AiTool[], emit: (e: ChatEvent) => void,
): Promise<Anthropic.Beta.BetaToolResultBlockParam> {
  const label = TOOL_LABELS[tu.name] ?? tu.name;
  const tool = TOOL_BY_NAME.get(tu.name);
  const started = Date.now();
  const log = (status: string, summary: string, extra: { count?: number; approvalId?: string } = {}) =>
    withUser(ctx.userId, (tx) => tx`
      insert into ai_tool_calls (thread_id, location_id, profile_id, tool_use_id, tool_name, input, status, result_summary, record_count, approval_id, duration_ms)
      values (${threadId}, ${ctx.location.id}, ${ctx.userId}, ${tu.id}, ${tu.name}, ${tx.json((tu.input ?? {}) as never)}, ${status}, ${summary.slice(0, 500)},
        ${extra.count ?? null}, ${extra.approvalId ?? null}, ${Date.now() - started})`);

  // Allow-list and permission check: a tool the user may not use is refused even if the model asks for it.
  if (!tool || !allowed.includes(tool)) {
    await log("denied", "Not allowed for this user");
    emit({ type: "tool", id: tu.id, name: tu.name, label, status: "denied" });
    return { type: "tool_result", tool_use_id: tu.id, is_error: true, content: "This tool is not available to this user. Do not retry it; tell the user what you could not check." };
  }
  const parsed = tool.schema.safeParse(tu.input ?? {});
  if (!parsed.success) {
    await log("invalid_input", parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; "));
    return { type: "tool_result", tool_use_id: tu.id, is_error: true, content: `Invalid input: ${parsed.error.issues.map((i) => `${i.path.join(".")} ${i.message}`).join("; ")}` };
  }

  emit({ type: "tool", id: tu.id, name: tu.name, label, status: "running" });
  try {
    const out = await withUser(ctx.userId, async (tx) => {
      const r = await tool.run(parsed.data, { tx, ctx, threadId });
      await tx`
        insert into ai_tool_calls (thread_id, location_id, profile_id, tool_use_id, tool_name, input, status, result_summary, record_count, approval_id, duration_ms)
        values (${threadId}, ${ctx.location.id}, ${ctx.userId}, ${tu.id}, ${tu.name}, ${tx.json(parsed.data as never)},
          ${r.approvalId ? "approval_requested" : "ok"}, ${r.summary.slice(0, 500)}, ${r.count ?? null}, ${r.approvalId ?? null}, ${Date.now() - started})`;
      return r;
    });
    emit({ type: "tool", id: tu.id, name: tu.name, label, status: out.approvalId ? "approval" : "ok", summary: out.summary });
    if (out.approvalId) emit({ type: "approval", id: out.approvalId, title: out.summary });
    let text = JSON.stringify(out.data);
    if (text.length > MAX_RESULT_CHARS) text = text.slice(0, MAX_RESULT_CHARS) + "\n[truncated: ask for fewer records]";
    return { type: "tool_result", tool_use_id: tu.id, content: text };
  } catch (e) {
    console.error(`[steady-ai] tool ${tu.name} failed`, e);
    await log("error", e instanceof Error ? e.message : String(e)).catch(() => {});
    emit({ type: "tool", id: tu.id, name: tu.name, label, status: "error" });
    return { type: "tool_result", tool_use_id: tu.id, is_error: true, content: "The lookup failed on the server. Tell the user this part could not be checked." };
  }
}

type Row = { kind: "assistant" | "tool_results"; content: unknown; text: string | null; model?: string; usage?: unknown };

async function saveMessages(ctx: AppContext, threadId: string, rows: Row[]) {
  await withUser(ctx.userId, async (tx) => {
    for (const r of rows) {
      await tx`insert into ai_messages (thread_id, location_id, kind, content, text, model, usage)
        values (${threadId}, ${ctx.location.id}, ${r.kind}, ${tx.json(r.content as never)}, ${r.text}, ${r.model ?? null}, ${r.usage ? tx.json(r.usage as never) : null})`;
    }
    await tx`update ai_threads set updated_at = now() where id = ${threadId}`;
  });
}

async function saveNotice(ctx: AppContext, threadId: string, text: string) {
  await withUser(ctx.userId, (tx) => tx`
    insert into ai_messages (thread_id, location_id, kind, content, text) values (${threadId}, ${ctx.location.id}, 'notice', ${tx.json([] as never)}, ${text})`);
}

export function friendlyError(e: unknown): string {
  if (e instanceof ChatError || e instanceof NotConfiguredError) return e.message;
  if (e instanceof Anthropic.RateLimitError) return "Steady AI is busy right now. Try again in a minute.";
  if (e instanceof Anthropic.AuthenticationError) return "The Anthropic API key was rejected. An owner can check it under Integrations.";
  if (e instanceof Anthropic.APIUserAbortError) return "Stopped.";
  if (e instanceof Anthropic.APIError) return "Steady AI could not finish this answer. Try again.";
  return "Something went wrong. Try again.";
}
