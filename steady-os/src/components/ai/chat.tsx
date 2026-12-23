"use client";
import { useCompany } from "@/components/company";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { ArrowUp, Check, CircleAlert, Hourglass, Loader2, ShieldAlert, Sparkles, Square } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/ui/cn";
import type { DisplayMessage, ToolChip } from "@/lib/ai/history";

type Event =
  | { type: "thread"; id: string; title: string }
  | { type: "text"; delta: string }
  | { type: "tool"; id: string; name: string; label: string; status: ToolChip["status"]; summary?: string }
  | { type: "approval"; id: string; title: string }
  | { type: "notice"; text: string }
  | { type: "done" }
  | { type: "error"; message: string };

export const STARTERS = [
  "What should I focus on today?",
  "What is keeping us from $100,000 in monthly revenue?",
  "Show me every lead that has not been contacted.",
  "Which customers are most likely to buy this week?",
  "Summarize my outstanding estimates.",
  "Which salespeople have the highest closing rates this month?",
];

/**
 * The Steady AI conversation. Streams answers from /api/ai/chat, shows each lookup as it runs, and links any
 * action Steady AI proposed to the approval queue. Used full-page (/ai) and in the side panel.
 */
export function Chat({
  threadId: initialThreadId, initial, compact = false, page, initialPrompt, onThread,
}: {
  threadId: string | null; initial: DisplayMessage[]; compact?: boolean; page?: string; initialPrompt?: string; onThread?: (id: string, title: string) => void;
}) {
  const { company, t } = useCompany();
  const router = useRouter();
  const [threadId, setThreadId] = useState(initialThreadId);
  const [messages, setMessages] = useState<DisplayMessage[]>(initial);
  const [input, setInput] = useState(initialPrompt ?? "");
  const [busy, setBusy] = useState(false);
  const abort = useRef<AbortController | null>(null);
  const end = useRef<HTMLDivElement>(null);
  const area = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    end.current?.scrollIntoView({ block: "end" });
  }, [messages]);

  const update = (fn: (m: DisplayMessage) => DisplayMessage) =>
    setMessages((all) => {
      const copy = [...all];
      copy[copy.length - 1] = fn(copy[copy.length - 1]);
      return copy;
    });

  async function send(text: string) {
    const q = text.trim();
    if (!q || busy) return;
    setInput("");
    setBusy(true);
    const k = Date.now();
    setMessages((m) => [...m, { key: `u${k}`, role: "user", text: q, tools: [] }, { key: `a${k}`, role: "assistant", text: "", tools: [] }]);
    const ctrl = new AbortController();
    abort.current = ctrl;
    let current = threadId;
    try {
      const res = await fetch("/api/ai/chat", {
        method: "POST", headers: { "content-type": "application/json" }, signal: ctrl.signal,
        body: JSON.stringify({ threadId: current, message: q, page: page ?? (typeof window !== "undefined" ? window.location.pathname : null) }),
      });
      if (!res.ok || !res.body) {
        const err = await res.json().catch(() => ({ error: t("Steady AI is unavailable right now.") }));
        update((m) => ({ ...m, role: "notice", text: err.error ?? t("Steady AI is unavailable right now.") }));
        return;
      }
      const reader = res.body.getReader();
      const dec = new TextDecoder();
      let buf = "";
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        let nl: number;
        while ((nl = buf.indexOf("\n")) >= 0) {
          const line = buf.slice(0, nl).trim();
          buf = buf.slice(nl + 1);
          if (!line) continue;
          const e = JSON.parse(line) as Event;
          if (e.type === "thread") {
            current = e.id;
            setThreadId(e.id);
            onThread?.(e.id, e.title);
          } else if (e.type === "text") {
            update((m) => ({ ...m, text: m.text + e.delta }));
          } else if (e.type === "tool") {
            update((m) => {
              const tools = m.tools.filter((t) => t.id !== e.id);
              const prev = m.tools.find((t) => t.id === e.id);
              const chip = { id: e.id, label: e.label, status: e.status, summary: e.summary ?? null, approvalId: prev?.approvalId ?? null };
              const idx = m.tools.findIndex((t) => t.id === e.id);
              if (idx >= 0) tools.splice(idx, 0, chip); else tools.push(chip);
              // A new lookup after some text starts a new paragraph.
              return { ...m, tools, text: m.text && !m.text.endsWith("\n\n") && e.status === "running" ? m.text + "\n\n" : m.text };
            });
          } else if (e.type === "approval") {
            update((m) => ({ ...m, tools: m.tools.map((t) => (t.status === "approval" && !t.approvalId ? { ...t, approvalId: e.id } : t)) }));
          } else if (e.type === "notice" || e.type === "error") {
            const msg = e.type === "notice" ? e.text : e.message;
            setMessages((all) => [...all, { key: `n${Date.now()}`, role: "notice", text: msg, tools: [] }]);
          }
        }
      }
    } catch (err) {
      if ((err as Error).name !== "AbortError") setMessages((all) => [...all, { key: `n${Date.now()}`, role: "notice", text: "The connection dropped. Your question was saved; ask again to continue.", tools: [] }]);
    } finally {
      setBusy(false);
      abort.current = null;
      setMessages((all) => all.filter((m) => !(m.role === "assistant" && !m.text && m.tools.length === 0)));
      if (!compact && current) router.replace(`/ai?thread=${current}`, { scroll: false });
      router.refresh();
      area.current?.focus();
    }
  }

  return (
    <div className={cn("flex min-h-0 flex-1 flex-col", compact ? "h-full" : "h-[calc(100vh-9rem)]")}>
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto pb-4" aria-live="polite">
        {messages.length === 0 && (
          <div className={cn("mx-auto max-w-xl pt-8 text-center", compact && "pt-4")}>
            <Sparkles className="mx-auto size-6 text-primary" aria-hidden />
            <h2 className="mt-2 text-lg font-semibold">Ask {company.ai}</h2>
            <p className="mt-1 text-sm text-muted">
              Answers come from your live {company.product} data with links to the records behind them. {company.ai} never sends a message or changes a record without your approval.
            </p>
            <div className="mt-4 grid gap-2 sm:grid-cols-2">
              {STARTERS.slice(0, compact ? 4 : 6).map((s) => (
                <button key={s} onClick={() => send(s)} className="rounded-md border px-3 py-2 text-left text-[13px] hover:bg-surface-muted">{s}</button>
              ))}
            </div>
          </div>
        )}
        {messages.map((m, i) => <Bubble key={m.key} m={m} live={busy && i === messages.length - 1} />)}
        <div ref={end} />
      </div>
      <form
        onSubmit={(e) => { e.preventDefault(); send(input); }}
        className="relative rounded-lg border bg-surface focus-within:border-ring"
      >
        <textarea
          ref={area}
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(input); } }}
          placeholder="Ask about leads, revenue, the pipeline, your team…"
          rows={compact ? 2 : 3}
          maxLength={8000}
          className="block w-full resize-none rounded-lg bg-transparent px-3 py-2.5 pr-12 text-sm outline-none placeholder:text-muted"
          aria-label={t("Message Steady AI")}
        />
        <div className="absolute bottom-2 right-2">
          {busy ? (
            <Button type="button" size="icon" variant="secondary" onClick={() => abort.current?.abort()} aria-label="Stop"><Square /></Button>
          ) : (
            <Button type="submit" size="icon" disabled={!input.trim()} aria-label="Send"><ArrowUp /></Button>
          )}
        </div>
      </form>
      <p className="mt-1.5 text-[11.5px] text-muted">{company.ai} can be wrong. Check figures with the linked records before acting on them.</p>
    </div>
  );
}

function Bubble({ m, live }: { m: DisplayMessage; live: boolean }) {
  if (m.role === "user") {
    return <div className="ml-auto max-w-[85%] whitespace-pre-wrap rounded-lg bg-surface-muted px-3 py-2 text-sm">{m.text}</div>;
  }
  if (m.role === "notice") {
    return <div className="flex items-start gap-2 rounded-md border border-warning/40 bg-warning/10 px-3 py-2 text-[13px] text-warning"><CircleAlert className="mt-0.5 size-4 shrink-0" />{m.text}</div>;
  }
  return (
    <div className="space-y-2">
      {m.tools.length > 0 && (
        <ul className="flex flex-wrap gap-1.5">
          {m.tools.map((t) => <li key={t.id}><Chip t={t} /></li>)}
        </ul>
      )}
      {m.text ? (
        <div className="prose-steady text-sm leading-relaxed">
          <ReactMarkdown remarkPlugins={[remarkGfm]} components={{ a: SafeLink }}>{m.text}</ReactMarkdown>
        </div>
      ) : live ? (
        <div className="flex items-center gap-2 text-[13px] text-muted"><Loader2 className="size-4 animate-spin" /> Thinking…</div>
      ) : null}
    </div>
  );
}

function Chip({ t }: { t: ToolChip }) {
  const icon =
    t.status === "running" ? <Loader2 className="size-3.5 animate-spin" />
    : t.status === "approval" ? <Hourglass className="size-3.5" />
    : t.status === "ok" ? <Check className="size-3.5" />
    : <ShieldAlert className="size-3.5" />;
  const body = (
    <span className={cn("inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11.5px]",
      t.status === "approval" ? "border-warning/50 bg-warning/10 text-warning" : t.status === "ok" || t.status === "running" ? "text-muted" : "border-danger/40 text-danger")}
      title={t.summary ?? undefined}>
      {icon}
      {t.status === "approval" ? `${t.summary ?? t.label}. Waiting for approval` : t.status === "denied" ? `${t.label}: not allowed for your role` : t.status === "error" || t.status === "invalid_input" ? `${t.label}: failed` : t.label}
    </span>
  );
  return t.status === "approval" ? <Link href="/approvals">{body}</Link> : body;
}

/** Only links to pages inside Steady CRM are clickable; anything else is shown as plain text. */
function SafeLink({ href, children }: { href?: string; children?: React.ReactNode }) {
  if (href && href.startsWith("/") && !href.startsWith("//")) return <Link href={href} className="text-primary underline-offset-2 hover:underline">{children}</Link>;
  return <span>{children}</span>;
}
