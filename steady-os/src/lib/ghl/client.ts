import "server-only";
import { env } from "@/lib/env";
import { withSystem } from "@/lib/db";
import { decrypt } from "@/lib/crypto";
import { GHL_API_VERSION } from "@/lib/ghl/config";
import { refreshToken, storeTokens, TokenError } from "@/lib/ghl/oauth";
import { logActivity, markConnection } from "@/lib/integrations/status";

export class GhlApiError extends Error {
  constructor(public status: number, message: string, public retryable: boolean, public detail = "") {
    super(message);
  }
}

/** The request may or may not have gone through. Never repeated automatically, so a customer is not texted twice. */
export class UnconfirmedError extends GhlApiError {
  constructor(what: string) {
    super(0, `GoHighLevel did not confirm ${what}. Check there before trying again.`, false);
  }
}

export class NotConnectedError extends Error {}

type Conn = { id: string; location_id: string; external_account_id: string; auth_type: string };

const lastCall = new Map<string, number>();
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Spaces calls to stay under 100 requests per 10 seconds per location (HighLevel's burst limit). */
async function pace(key: string) {
  const minGap = 110;
  const prev = lastCall.get(key) ?? 0;
  const wait = prev + minGap - Date.now();
  if (wait > 0) await sleep(wait);
  lastCall.set(key, Date.now());
}

async function loadConnection(locationId: string): Promise<Conn> {
  const [conn] = await withSystem((tx) => tx<Conn[]>`
    select id, location_id, external_account_id, auth_type from integration_connections
    where provider = 'gohighlevel' and location_id = ${locationId}
      and status in ('connected', 'error') and external_account_id is not null`);
  if (!conn) throw new NotConnectedError("GoHighLevel is not connected for this location");
  return conn;
}

/** Returns a valid access token, refreshing it (with a row lock so only one worker refreshes) when it expires within 5 minutes. */
async function accessToken(conn: Conn, force = false): Promise<string> {
  if (conn.auth_type === "private_token") {
    const t = env().GHL_PRIVATE_INTEGRATION_TOKEN;
    if (!t) throw new NotConnectedError("GHL_PRIVATE_INTEGRATION_TOKEN is not set");
    return t;
  }
  for (let attempt = 0; attempt < 10; attempt++) {
    const result = await withSystem(async (tx) => {
      const [s] = await tx<{ access_token_enc: string; refresh_token_enc: string; access_token_expires_at: Date; locked: boolean }[]>`
        select access_token_enc, refresh_token_enc, access_token_expires_at,
               coalesce(refresh_lock_until > now(), false) as locked
        from integration_secrets where connection_id = ${conn.id} for update`;
      if (!s) throw new NotConnectedError("No GoHighLevel tokens stored; reconnect the integration");
      const fresh = s.access_token_expires_at.getTime() - Date.now() > 5 * 60_000;
      if (fresh && !force) return { token: decrypt(s.access_token_enc) };
      if (s.locked) return { wait: true as const };
      try {
        const t = await refreshToken(decrypt(s.refresh_token_enc));
        await storeTokens(tx, conn.id, t);
        return { token: t.access_token, refreshed: true };
      } catch (e) {
        if (e instanceof TokenError && (e.status === 400 || e.status === 401)) {
          return { revoked: e.message };
        }
        throw e;
      }
    });
    if ("token" in result && result.token) {
      if ("refreshed" in result) await logActivity(conn.id, "info", "Access token refreshed");
      return result.token;
    }
    if ("revoked" in result && result.revoked) {
      await markConnection(conn.id, "needs_reconnect", "GoHighLevel refused the refresh token. Reconnect the integration.");
      throw new NotConnectedError("GoHighLevel refresh token was rejected");
    }
    await sleep(500);
  }
  throw new GhlApiError(503, "Timed out waiting for a token refresh", true);
}

export type GhlRequest = {
  query?: Record<string, string | number | boolean | undefined>;
  body?: unknown;
  /** Set for calls that must not run twice (sending a text): what is being done, for the error message. */
  once?: string;
};

export class GhlClient {
  constructor(private conn: Conn) {}

  get ghlLocationId() {
    return this.conn.external_account_id;
  }

  async request<T>(method: string, path: string, opts: GhlRequest = {}): Promise<T> {
    const url = new URL(path, env().GHL_API_BASE);
    for (const [k, v] of Object.entries(opts.query ?? {})) if (v !== undefined) url.searchParams.set(k, String(v));
    let forcedRefresh = false;

    for (let attempt = 0; attempt < 5; attempt++) {
      await pace(this.conn.location_id);
      const token = await accessToken(this.conn, forcedRefresh);
      let res: Response;
      try {
        res = await fetch(url, {
          method,
          headers: {
            Authorization: `Bearer ${token}`,
            Version: GHL_API_VERSION,
            Accept: "application/json",
            ...(opts.body !== undefined ? { "Content-Type": "application/json" } : {}),
          },
          body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
          signal: AbortSignal.timeout(20_000),
        });
      } catch {
        if (opts.once) throw new UnconfirmedError(opts.once);
        await sleep(500 * 2 ** attempt);
        continue;
      }

      if (res.status === 401 && !forcedRefresh && this.conn.auth_type === "oauth") {
        forcedRefresh = true;
        continue;
      }
      if (res.status === 429) {
        // No Retry-After header: wait for the burst window HighLevel reports, or back off.
        const interval = Number(res.headers.get("x-ratelimit-interval-milliseconds") ?? 10_000);
        const dailyLeft = Number(res.headers.get("x-ratelimit-daily-remaining") ?? 1);
        if (dailyLeft <= 0) throw new GhlApiError(429, "GoHighLevel daily API limit reached", true);
        await sleep(Math.min(interval, 10_000));
        continue;
      }
      if (res.status >= 500) {
        if (opts.once) throw new UnconfirmedError(opts.once);
        await sleep(500 * 2 ** attempt);
        continue;
      }
      if (!res.ok) {
        const detail = await res.text().catch(() => "");
        throw new GhlApiError(res.status, `GoHighLevel ${method} ${path} failed with HTTP ${res.status}: ${detail.slice(0, 300)}`, false, detail);
      }
      if (res.status === 204) return undefined as T;
      return (await res.json()) as T;
    }
    throw new GhlApiError(503, `GoHighLevel ${method} ${path} kept failing after retries`, true);
  }
}

export async function ghlFor(locationId: string): Promise<GhlClient> {
  return new GhlClient(await loadConnection(locationId));
}
