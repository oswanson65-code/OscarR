/**
 * Fixed-window in-memory rate limiter. Per server instance, which is enough to slow brute force on a single
 * region deployment. Swap for a shared store (Upstash, Postgres) when running many instances.
 */
const buckets = new Map<string, { count: number; resetAt: number }>();

export function rateLimit(key: string, max: number, windowMs: number): boolean {
  const now = Date.now();
  const b = buckets.get(key);
  if (!b || b.resetAt < now) {
    buckets.set(key, { count: 1, resetAt: now + windowMs });
    return true;
  }
  b.count++;
  return b.count <= max;
}
