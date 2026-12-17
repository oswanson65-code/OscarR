import "server-only";
import postgres from "postgres";
import { env } from "@/lib/env";

export type Sql = postgres.Sql;
export type Tx = postgres.TransactionSql;

declare global {
  var __steadySql: postgres.Sql | undefined;
}

/**
 * postgres.js forwards unknown URL parameters to the server as settings, which Postgres rejects. Connection
 * strings from hosting integrations carry extras (e.g. `supa=...`), so keep only the SSL mode.
 */
export function cleanUrl(raw: string): string {
  const u = new URL(raw);
  const sslmode = u.searchParams.get("sslmode");
  u.search = "";
  if (sslmode) u.searchParams.set("sslmode", sslmode);
  else if (!["localhost", "127.0.0.1"].includes(u.hostname)) u.searchParams.set("sslmode", "require");
  return u.toString();
}

/** One pooled client per server instance. `prepare: false` keeps it compatible with Supabase's transaction pooler. */
export function sql(): postgres.Sql {
  if (!globalThis.__steadySql) {
    globalThis.__steadySql = postgres(cleanUrl(env().DATABASE_URL), {
      max: Number(process.env.DB_POOL_MAX ?? 5),
      prepare: false,
      idle_timeout: 20,
      transform: { undefined: null },
    });
  }
  return globalThis.__steadySql;
}

/**
 * Run queries as a signed-in user. The transaction switches to the `authenticated` role and sets the
 * JWT claims that `auth.uid()` reads, so every row-level security policy applies exactly as it would
 * through Supabase's own API.
 */
export async function withUser<T>(userId: string, fn: (tx: Tx) => Promise<T>): Promise<T> {
  return sql().begin(async (tx) => {
    await tx`select set_config('request.jwt.claims', ${JSON.stringify({ sub: userId, role: "authenticated" })}, true)`;
    await tx`set local role authenticated`;
    return fn(tx);
  }) as Promise<T>;
}

/** Run queries as the system (worker, webhooks, OAuth callback). Bypasses RLS: never call with user-controlled scope. */
export async function withSystem<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
  return sql().begin(async (tx) => {
    await tx`set local role service_role`;
    return fn(tx);
  }) as Promise<T>;
}
