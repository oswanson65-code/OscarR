import "server-only";
import { after } from "next/server";
import { env } from "@/lib/env";
import { internalSecrets } from "@/lib/secrets";

let lastScheduled = 0;

/**
 * Process queued jobs right after the current response is sent, so a reply, a pipeline move or a webhook takes
 * effect in seconds without waiting for a cron. If work is left when the time budget runs out (a large import),
 * hand off to a fresh function invocation. This keeps sync moving on Vercel's free plan, where crons run daily.
 */
export function scheduleDrain() {
  const now = Date.now();
  if (now - lastScheduled < 2_000) return; // several enqueues in one request share one drain
  lastScheduled = now;
  try {
    after(() => drain().catch((e) => console.error("drain failed", e)));
  } catch {
    // Not inside a request (worker, scripts, tests): the caller's own loop or the cron picks the job up.
  }
}

export async function drain(budgetMs = 25_000) {
  const { runWorker } = await import("./worker");
  await runWorker({ budgetMs });
  const { withSystem } = await import("@/lib/db");
  const [{ n }] = await withSystem((tx) => tx<{ n: number }[]>`
    select count(*)::int as n from jobs where status = 'queued' and run_after <= now() + interval '30 seconds'`);
  if (n > 0) await handOff();
}

async function handOff() {
  const secret = internalSecrets()[0];
  const base = env().APP_URL;
  if (!secret || !base || base.includes("localhost")) return;
  try {
    // Start the next run and return once the request is on its way; that run continues on its own.
    await fetch(new URL("/api/cron/worker", base), { headers: { Authorization: `Bearer ${secret}` }, signal: AbortSignal.timeout(1_500) });
  } catch {
    // A timeout here is expected; the worker keeps running server-side.
  }
}
