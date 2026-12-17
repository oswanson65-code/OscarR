import "server-only";
import type { Tx } from "@/lib/db";
import { TOOL_LABELS } from "@/lib/ai/chat";

export type ToolChip = { id: string; label: string; status: "running" | "ok" | "error" | "denied" | "approval" | "invalid_input"; summary?: string | null; approvalId?: string | null };
export type DisplayMessage = { key: string; role: "user" | "assistant" | "notice"; text: string; tools: ToolChip[] };

type Any = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

/** Turns stored API messages into chat bubbles: one assistant bubble per answer, with its lookups as chips. */
export async function threadForDisplay(tx: Tx, threadId: string): Promise<DisplayMessage[]> {
  const rows = await tx<Any[]>`select id, kind, content, text from ai_messages where thread_id = ${threadId} order by id`;
  const calls = new Map((await tx<Any[]>`select tool_use_id, status, result_summary, approval_id from ai_tool_calls where thread_id = ${threadId}`)
    .map((c) => [c.tool_use_id, c]));
  const out: DisplayMessage[] = [];
  let current: DisplayMessage | null = null;
  for (const r of rows) {
    if (r.kind === "user") {
      current = null;
      out.push({ key: `m${r.id}`, role: "user", text: r.text ?? "", tools: [] });
    } else if (r.kind === "notice") {
      current = null;
      out.push({ key: `m${r.id}`, role: "notice", text: r.text ?? "", tools: [] });
    } else if (r.kind === "assistant") {
      if (!current) {
        current = { key: `m${r.id}`, role: "assistant", text: "", tools: [] };
        out.push(current);
      }
      for (const b of r.content as Any[]) {
        if (b.type === "text") current.text += (current.text && !current.text.endsWith("\n") ? "\n\n" : "") + b.text;
        if (b.type === "tool_use") {
          const c = calls.get(b.id);
          current.tools.push({
            id: b.id, label: TOOL_LABELS[b.name] ?? b.name,
            status: c ? (c.status === "approval_requested" ? "approval" : c.status) : "error",
            summary: c?.result_summary ?? null, approvalId: c?.approval_id ?? null,
          });
        }
      }
    }
  }
  return out;
}
