import { getAppContext } from "@/lib/auth/context";
import { chatInput, friendlyError, runChat, type ChatEvent } from "@/lib/ai/chat";
import { aiConfigured } from "@/lib/ai/provider";
import { say } from "@/lib/company/profile";
import { rateLimit } from "@/lib/rate-limit";

// A turn with several lookups can take a while; Vercel stops the function after this many seconds.
export const maxDuration = 300;

/**
 * Streams one Steady AI turn as newline-delimited JSON events (see ChatEvent). Session, permission, input
 * validation and rate limiting are checked before anything is sent to the model.
 */
export async function POST(req: Request) {
  const ctx = await getAppContext();
  if (!ctx) return Response.json({ error: "Your session has ended. Sign in again." }, { status: 401 });
  if (!ctx.permissions.has("ai.use") || !ctx.company.features.ai) return Response.json({ error: `${ctx.company.ai} is not switched on for you.` }, { status: 403 });
  if (!aiConfigured()) return Response.json({ error: `${ctx.company.ai} is not set up yet. An owner needs to add the Anthropic API key (see Integrations).` }, { status: 503 });
  if (!rateLimit(`ai:${ctx.userId}`, 30, 10 * 60_000)) return Response.json({ error: "Too many questions in a short time. Wait a few minutes." }, { status: 429 });

  const parsed = chatInput.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: parsed.error.issues[0]?.message ?? "Invalid request" }, { status: 400 });

  const enc = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      const emit = (e: ChatEvent) => {
        try {
          controller.enqueue(enc.encode(JSON.stringify(e) + "\n"));
        } catch {
          // The browser went away; nothing more to send.
        }
      };
      try {
        await runChat(ctx, parsed.data, emit, { signal: req.signal });
      } catch (e) {
        if (!req.signal.aborted) console.error("[steady-ai] chat failed", e);
        emit({ type: "error", message: say(friendlyError(e), ctx.company) });
      } finally {
        try { controller.close(); } catch { /* already closed */ }
      }
    },
  });
  return new Response(stream, {
    headers: { "content-type": "application/x-ndjson; charset=utf-8", "cache-control": "no-store", "x-accel-buffering": "no" },
  });
}
