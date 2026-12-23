import "server-only";
import { AsyncLocalStorage } from "node:async_hooks";
import { after } from "next/server";
import { env } from "@/lib/env";
import { internalSecrets } from "@/lib/secrets";

const inside = new AsyncLocalStorage<true>();
let running: Promise<void> | null = null;
let again = false;

/**
 * Process queued jobs right after the current response is sent, so a reply, a pipeline move or a webhook takes
 * effect in seconds without waiting for a cron. If work is left when the time budget runs out (a large import),
 * hand off to a fresh function invocation. This keeps sync moving on Vercel's free plan, where crons run daily.
 */
export function scheduleDrain() {
  if (inside.getStore()) return; // queued by a job: the run that is going picks it up
  try {
    after(() => drainShared().catch((e) => console.error("drain failed", e)));
  } catch {
    // Not inside a request (worker, scripts, tests): the caller's own loop or the cron picks the job up.
  }
}

/**
 * Requests that end at the same time share one run. A request that ends while a run is going gets another pass after
 * it, since that run may have looked at the queue too early to see its job.
 */
export function drainShared(run: () => Promise<void> = () => drain()): Promise<void> {
  again = true;
  running ??= inside.run(true, async () => {
    try {
      while (again) { again = false; await run(); }
    } finally {
      running = null;
    }
  });
  return running;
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
