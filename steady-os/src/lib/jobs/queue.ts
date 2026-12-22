import "server-only";
import { scheduleDrain } from "./drain";
import { withSystem, type Tx } from "@/lib/db";

export type JobRow = {
  id: number;
  type: string;
  payload: Record<string, unknown>;
  location_id: string | null;
  attempts: number;
  max_attempts: number;
};

/** Queue a job. A repeated idempotency key is ignored, so the same work is never queued twice. */
export async function enqueue(
  type: string,
  payload: Record<string, unknown>,
  opts: { locationId?: string | null; idempotencyKey?: string; runAfter?: Date; tx?: Tx } = {},
) {
  const run = (tx: Tx) => tx`
    insert into jobs (type, payload, location_id, idempotency_key, run_after)
    values (${type}, ${tx.json(payload as never)}, ${opts.locationId ?? null}, ${opts.idempotencyKey ?? null}, ${opts.runAfter ?? new Date()})
    on conflict (idempotency_key) do nothing`;
  if (opts.tx) await run(opts.tx);
  else await withSystem(run);
  scheduleDrain();
}

/**
 * Asks for the lead list, scores and action list to be rebuilt. Requests made while one is still waiting share it.
 * Claiming it frees the key, so a change that arrives while a rebuild is running always gets its own.
 */
export async function enqueueRecompute(locationId: string) {
  await enqueue("actions.recompute", {}, { locationId, idempotencyKey: `actions:${locationId}` });
}

/** Claims up to `limit` ready jobs. SKIP LOCKED lets several workers run without taking the same job. */
export async function claim(limit: number): Promise<JobRow[]> {
  return withSystem((tx) => tx<JobRow[]>`
    update jobs set status = 'running', attempts = attempts + 1, locked_until = now() + interval '5 minutes',
      idempotency_key = case when type = 'actions.recompute' then null else idempotency_key end
    where id in (
      select id from jobs
      where (status = 'queued' and run_after <= now())
         or (status = 'running' and locked_until < now())
      order by run_after
      limit ${limit}
      for update skip locked
    )
    returning id, type, payload, location_id, attempts, max_attempts`);
}

export async function complete(id: number) {
  await withSystem((tx) => tx`update jobs set status = 'succeeded', locked_until = null, last_error = null where id = ${id}`);
}

/** Exponential backoff with jitter: about 30s, 1m, 2m, 4m ... capped at 1 hour. After max_attempts the job is dead. */
export function backoffMs(attempts: number): number {
  const base = Math.min(3600_000, 30_000 * 2 ** Math.max(0, attempts - 1));
  return Math.round(base * (0.8 + Math.random() * 0.4));
}

export async function fail(job: JobRow, error: string, retryable = true) {
  const dead = !retryable || job.attempts >= job.max_attempts;
  await withSystem((tx) => tx`
    update jobs set
      status = ${dead ? "dead" : "queued"},
      run_after = ${new Date(Date.now() + backoffMs(job.attempts))},
      locked_until = null,
      last_error = ${error.slice(0, 2000)}
    where id = ${job.id}`);
  return dead;
}
