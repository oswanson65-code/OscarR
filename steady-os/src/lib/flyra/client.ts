import "server-only";
import { env } from "@/lib/env";
import { withSystem, type Tx } from "@/lib/db";
import { decrypt } from "@/lib/crypto";
import { NotConnectedError } from "@/lib/ghl/client";
import { markConnection } from "@/lib/integrations/status";

export const FLYRA_VERSION = "v2026-06-01";
const NAMES: Record<string, string> = { jobs: "Jobs", customers: "Customers", employees: "Employees", leads: "Leads", estimates: "Estimates", invoices: "Invoices", sms: "Text messages", conversations: "Conversations" };

type Body = { error?: string; code?: string; hint?: string; required_scope?: string; errors?: { field?: string; message?: string }[] } & Record<string, unknown>;

/** What went wrong at Flyra, in words the person using the app can act on. */
export class FlyraError extends Error {
  constructor(public status: number, message: string, public body: Body = {}, public unconfirmed = false) { super(message); }
  get code() { return this.body.code ?? ""; }
  /** Flyra was busy or down, so trying again later can work. */
  get retryable() { return !this.unconfirmed && (this.status === 0 || this.status === 429 || this.status >= 500); }
}

function explain(status: number, b: Body): string {
  if (status === 401) return "Flyra no longer accepts the key. Someone who manages integrations has to paste a new one.";
  if (b.code === "scope_denied" || status === 403) {
    const [area, level] = (b.required_scope ?? "").split(":");
    return area ? `Flyra hasn't allowed this yet. Turn on ${NAMES[area] ?? area}${level ? ` (${level})` : ""} for the Steady key in Flyra, under Settings, Developer.` : "Flyra hasn't allowed this for the Steady key yet.";
  }
  if (status === 429) return "Flyra is busy right now. Try again in a minute.";
  if (status >= 500) return "Flyra isn't answering right now. Try again in a minute.";
  const why = b.errors?.map((e) => e.message).filter(Boolean).join(". ") || b.error;
  return why ? `Flyra said: ${String(why).slice(0, 200).replace(/[.\s]*$/, ".")}` : `Flyra refused this (${status}).`;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
type Options = {
  query?: Record<string, string | number | boolean | undefined>;
  body?: unknown;
  /** Repeating this could do it twice, so when Flyra's answer is lost it is never repeated: what was being done, for the message. */
  once?: string;
  /** Someone is waiting on screen: give up sooner instead of riding out a limit. */
  live?: boolean;
};

export class FlyraClient {
  calls = 0;
  constructor(private key: string, private onRefused?: () => Promise<void>) {}

  async request<T>(method: string, path: string, o: Options = {}): Promise<T> {
    const url = new URL(`/${FLYRA_VERSION}${path}`, env().FLYRA_API_BASE);
    for (const [k, v] of Object.entries(o.query ?? {})) if (v !== undefined) url.searchParams.set(k, String(v));
    const tries = o.live ? 2 : 4;
    for (let n = 1; ; n++) {
      this.calls++;
      let res: Response;
      try {
        res = await fetch(url, {
          method, redirect: "error", signal: AbortSignal.timeout(o.live ? 12_000 : 20_000),
          headers: { Authorization: `Bearer ${this.key}`, Accept: "application/json", ...(o.body === undefined ? {} : { "Content-Type": "application/json" }) },
          body: o.body === undefined ? undefined : JSON.stringify(o.body),
        });
      } catch {
        if (o.once) throw new FlyraError(0, `Flyra did not confirm ${o.once}. Check there before trying again.`, {}, true);
        if (n < tries) { await sleep(400 * 2 ** n); continue; }
        throw new FlyraError(0, explain(503, {}));
      }
      if (res.ok) return (res.status === 204 ? undefined : await res.json()) as T;
      const body = ((await res.json().catch(() => null)) ?? {}) as Body;
      if (res.status >= 500 && o.once) throw new FlyraError(res.status, `Flyra did not confirm ${o.once}. Check there before trying again.`, body, true);
      const wait = res.status === 429 ? Number(res.headers.get("retry-after") ?? 10) * 1000 : 400 * 2 ** n;
      if ((res.status === 429 || res.status >= 500) && n < tries && wait <= (o.live ? 3_000 : 15_000)) { await sleep(wait); continue; }
      if (res.status === 401) await this.onRefused?.();
      throw new FlyraError(res.status, explain(res.status, body), body);
    }
  }
}

export const flyraOn = async (tx: Tx, locationId: string) =>
  (await tx`select 1 from integration_connections where location_id = ${locationId} and provider = 'flyra' and status in ('connected', 'error')`).length > 0;

/** The location's Flyra connection. The key is only ever read here, on the server. */
export async function flyraFor(locationId: string): Promise<{ client: FlyraClient; connectionId: string }> {
  const [c] = await withSystem((tx) => tx<{ id: string; key: string }[]>`
    select c.id, s.access_token_enc as key from integration_connections c join integration_secrets s on s.connection_id = c.id
    where c.provider = 'flyra' and c.location_id = ${locationId} and c.status in ('connected', 'error') and s.access_token_enc is not null`);
  if (!c) throw new NotConnectedError("Flyra is not connected for this location");
  return { connectionId: c.id, client: new FlyraClient(decrypt(c.key), () => markConnection(c.id, "needs_reconnect", explain(401, {}))) };
}
