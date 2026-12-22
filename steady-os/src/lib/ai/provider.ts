import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import { env } from "@/lib/env";

/**
 * AI provider adapter. Screens and the chat loop depend only on this interface, so another provider (for example
 * OpenAI) can be added later without touching them. Anthropic is the primary provider.
 */
export type ToolDef = { name: string; description: string; input_schema: { type: "object"; [k: string]: unknown } };
export type TurnRequest = {
  system: string;
  messages: Anthropic.Beta.BetaMessageParam[];
  tools: ToolDef[];
  onText: (delta: string) => void;
  signal?: AbortSignal;
};
export type TurnResult = Anthropic.Beta.BetaMessage;

export interface AiProvider {
  readonly id: "anthropic";
  readonly model: string;
  streamTurn(req: TurnRequest): Promise<TurnResult>;
}

export class NotConfiguredError extends Error {
  constructor() {
    super("Steady AI is not set up yet: the ANTHROPIC_API_KEY setting is missing. See Integrations.");
  }
}

export function aiConfigured() {
  return !!env().ANTHROPIC_API_KEY;
}

let client: Anthropic | null = null;
function anthropic() {
  const key = env().ANTHROPIC_API_KEY;
  if (!key) throw new NotConfiguredError();
  // The SDK retries rate limits and transient errors twice by default.
  client ??= new Anthropic({ apiKey: key, timeout: 120_000 });
  return client;
}

export class AnthropicProvider implements AiProvider {
  readonly id = "anthropic" as const;
  get model() {
    return env().STEADY_AI_MODEL;
  }

  async streamTurn(req: TurnRequest): Promise<TurnResult> {
    const stream = anthropic().beta.messages.stream(
      {
        model: this.model,
        max_tokens: 32000,
        // Effort sets how hard the model thinks. Saved conversations replay its earlier reasoning, which the API rejects
        // once the tools or instructions have changed (an app update, a new role); drop that reasoning instead of failing.
        thinking: { type: "adaptive", block_binding: { prefix_mismatch_behavior: "drop_block" } },
        output_config: { effort: env().STEADY_AI_EFFORT },
        system: [{ type: "text", text: req.system, cache_control: { type: "ephemeral" } }],
        // Caches the whole conversation so far; later turns only pay full price for the new part.
        cache_control: { type: "ephemeral" },
        tools: req.tools,
        messages: req.messages,
        // If the model declines on a safety classifier, the API retries the same request on a fallback model.
        betas: ["server-side-fallback-2026-07-01", "thinking-binding-controls-2026-08-01"],
        fallbacks: "default",
      },
      { signal: req.signal },
    );
    stream.on("text", (delta) => req.onText(delta));
    return stream.finalMessage();
  }
}

/** Quick credential check used by the Integrations page: a real API call, no tokens generated. */
export async function verifyAnthropic(): Promise<{ ok: true; model: string } | { ok: false; error: string }> {
  try {
    const m = await anthropic().models.retrieve(env().STEADY_AI_MODEL);
    return { ok: true, model: m.display_name ?? m.id };
  } catch (e) {
    if (e instanceof NotConfiguredError) return { ok: false, error: e.message };
    if (e instanceof Anthropic.AuthenticationError) return { ok: false, error: "The API key was rejected. Check ANTHROPIC_API_KEY in Vercel." };
    if (e instanceof Anthropic.PermissionDeniedError) return { ok: false, error: "The API key does not have access to this model." };
    if (e instanceof Anthropic.NotFoundError) return { ok: false, error: `Model ${env().STEADY_AI_MODEL} was not found for this key.` };
    if (e instanceof Anthropic.APIError) return { ok: false, error: `Anthropic returned ${e.status ?? "an error"}.` };
    return { ok: false, error: "Could not reach Anthropic." };
  }
}

export function provider(): AiProvider {
  return new AnthropicProvider();
}
