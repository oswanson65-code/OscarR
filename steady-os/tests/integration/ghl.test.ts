import { sign, type KeyObject } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/server", async (orig) => ({ ...(await orig<typeof import("next/server")>()), after: vi.fn() }));

import { NextRequest } from "next/server";
import { POST as webhook } from "@/app/api/webhooks/crm/route";
import { encrypt, decrypt } from "@/lib/crypto";
import { GhlClient, NotConnectedError, ghlFor } from "@/lib/ghl/client";
import { mapOpportunity } from "@/lib/ghl/mappers";
import { upsertOpportunity } from "@/lib/ghl/store";
import { importEntity } from "@/lib/ghl/sync";
import { withSystem } from "@/lib/db";
import { runWorker } from "@/lib/jobs/worker";
import { admin, makeLocation } from "../support/db";
import { MockGhl } from "../support/mock-ghl";

const ghl = new MockGhl();
let loc: { orgId: string; locationId: string };
let connId: string;
const GHL_LOC = "ghlLocTest123";

async function setTokens(access: string, refresh: string, expiresInMs: number) {
  await admin`insert into integration_secrets (connection_id, access_token_enc, refresh_token_enc, access_token_expires_at)
    values (${connId}, ${encrypt(access)}, ${encrypt(refresh)}, ${new Date(Date.now() + expiresInMs)})
    on conflict (connection_id) do update set access_token_enc = excluded.access_token_enc, refresh_token_enc = excluded.refresh_token_enc,
      access_token_expires_at = excluded.access_token_expires_at, refresh_lock_until = null`;
  await admin`update integration_connections set status = 'connected' where id = ${connId}`;
}
const tokenOk = (n: number) => () => ({ status: 200, body: { access_token: `access-${n}`, refresh_token: `refresh-${n}`, expires_in: 86399, token_type: "Bearer" } });

function signedRequest(payload: unknown, opts: { badSig?: boolean } = {}) {
  const body = JSON.stringify(payload);
  const key = (globalThis as { __webhookPrivateKey?: KeyObject }).__webhookPrivateKey!;
  const sig = sign(null, Buffer.from(opts.badSig ? body + "x" : body), key).toString("base64");
  return new NextRequest("http://localhost/api/webhooks/crm", { method: "POST", body, headers: { "x-ghl-signature": sig, "content-type": "application/json" } });
}

beforeAll(async () => {
  await ghl.start();
  loc = await makeLocation("Charlotte GHL", GHL_LOC);
  const [c] = await admin<{ id: string }[]>`insert into integration_connections (organization_id, location_id, provider, status, auth_type, external_account_id)
    values (${loc.orgId}, ${loc.locationId}, 'gohighlevel', 'connected', 'oauth', ${GHL_LOC}) returning id`;
  connId = c.id;
});
afterAll(async () => { await ghl.stop(); await admin.end(); });
beforeEach(() => ghl.reset());

describe("GoHighLevel API client", () => {
  it("refreshes an expiring token once, stores the rotated refresh token, and uses the new access token", async () => {
    await setTokens("old-access", "old-refresh", 60_000);
    ghl.once((r) => (r.path === "/oauth/token" ? tokenOk(1)() : undefined));
    ghl.otherwise((r) => (r.path.startsWith("/users/") ? { status: 200, body: { users: [] } } : undefined));
    const client = await ghlFor(loc.locationId);
    await client.request("GET", "/users/", { query: { locationId: GHL_LOC } });
    const tokenCalls = ghl.requests.filter((r) => r.path === "/oauth/token");
    expect(tokenCalls).toHaveLength(1);
    expect(tokenCalls[0].body).toContain("grant_type=refresh_token");
    expect(tokenCalls[0].body).toContain("refresh_token=old-refresh");
    expect(ghl.requests.find((r) => r.path.startsWith("/users/"))!.auth).toBe("Bearer access-1");
    const [s] = await admin<{ refresh_token_enc: string }[]>`select refresh_token_enc from integration_secrets where connection_id = ${connId}`;
    expect(decrypt(s.refresh_token_enc)).toBe("refresh-1");
  });

  it("forces a refresh and retries once when GoHighLevel answers 401", async () => {
    await setTokens("stale", "r-2", 3600_000);
    ghl.once((r) => (r.path === "/contacts/c1" ? { status: 401, body: { message: "Invalid JWT" } } : undefined));
    ghl.once((r) => (r.path === "/oauth/token" ? tokenOk(2)() : undefined));
    ghl.otherwise((r) => (r.path === "/contacts/c1" ? { status: 200, body: { contact: { id: "c1" } } } : undefined));
    const res = await (await ghlFor(loc.locationId)).request<{ contact: { id: string } }>("GET", "/contacts/c1");
    expect(res.contact.id).toBe("c1");
    expect(ghl.requests.filter((r) => r.path === "/contacts/c1").map((r) => r.auth)).toEqual(["Bearer stale", "Bearer access-2"]);
  });

  it("waits and retries after a 429 rate limit", async () => {
    await setTokens("a", "r", 3600_000);
    ghl.once(() => ({ status: 429, body: {}, headers: { "x-ratelimit-interval-milliseconds": "50", "x-ratelimit-daily-remaining": "1000" } }));
    ghl.otherwise(() => ({ status: 200, body: { ok: true } }));
    const res = await (await ghlFor(loc.locationId)).request<{ ok: boolean }>("GET", "/calendars/");
    expect(res.ok).toBe(true);
    expect(ghl.requests).toHaveLength(2);
  });

  it("marks the connection as needing reconnection when the refresh token is revoked", async () => {
    await setTokens("a", "revoked", 1000);
    ghl.once((r) => (r.path === "/oauth/token" ? { status: 401, body: { error: "invalid_grant" } } : undefined));
    const client = new GhlClient({ id: connId, location_id: loc.locationId, external_account_id: GHL_LOC, auth_type: "oauth" } as never);
    await expect(client.request("GET", "/users/")).rejects.toBeInstanceOf(NotConnectedError);
    const [c] = await admin<{ status: string }[]>`select status from integration_connections where id = ${connId}`;
    expect(c.status).toBe("needs_reconnect");
    await expect(ghlFor(loc.locationId)).rejects.toBeInstanceOf(NotConnectedError);
  });
});

describe("GoHighLevel import", () => {
  it("searches opportunities with the snake_case location_id that Version 2021-07-28 requires", async () => {
    await setTokens("access-x", "refresh-x", 3600_000);
    ghl.once((r) => (r.path.startsWith("/opportunities/search?") ? { status: 200, body: { opportunities: [], meta: {} } } : undefined));
    await importEntity(loc.locationId, "opportunities", null, "reconcile");
    const req = ghl.requests.find((r) => r.path.startsWith("/opportunities/search?"))!;
    const q = new URL(req.path, "http://x").searchParams;
    expect(q.get("location_id")).toBe(GHL_LOC);
    expect(q.get("locationId")).toBeNull();
    expect(q.get("status")).toBe("all");
    // importEntity queues the next entity; drop it so later tests' workers don't run it.
    await admin`delete from jobs where type = 'ghl.import'`;
  });
});

describe("GoHighLevel webhooks", () => {
  it("rejects a bad signature without storing anything", async () => {
    const res = await webhook(signedRequest({ type: "ContactCreate", webhookId: "bad-1", locationId: GHL_LOC, id: "c-x" }, { badSig: true }));
    expect(res.status).toBe(401);
    expect(await admin`select 1 from webhook_events where event_id = 'bad-1'`).toHaveLength(0);
  });

  it("stores a duplicate delivery once, then syncs the contact from the API", async () => {
    await setTokens("live", "r-live", 3600_000);
    const payload = { type: "ContactCreate", webhookId: "wh-1", locationId: GHL_LOC, id: "ghl-contact-1" };
    expect((await webhook(signedRequest(payload))).status).toBe(200);
    const dup = await (await webhook(signedRequest(payload))).json();
    expect(dup.duplicate).toBe(true);
    expect(await admin`select 1 from webhook_events where event_id = 'wh-1'`).toHaveLength(1);
    expect(await admin`select 1 from jobs where type = 'ghl.webhook'`).toHaveLength(1);

    ghl.otherwise((r) => r.path === "/contacts/ghl-contact-1"
      ? { status: 200, body: { contact: { id: "ghl-contact-1", firstName: "Dana", phone: "704-555-0199", source: "Facebook Ads", dateAdded: "2026-12-17T12:00:00Z" } } }
      : undefined);
    await runWorker({ budgetMs: 5000, batch: 5 });
    const [c] = await admin<{ full_name: string; phone: string; source: string }[]>`select full_name, phone, source from contacts where ghl_id = 'ghl-contact-1'`;
    expect(c).toMatchObject({ full_name: "Dana", phone: "+17045550199", source: "Facebook Ads" });
    const [ev] = await admin<{ status: string }[]>`select status from webhook_events where event_id = 'wh-1'`;
    expect(ev.status).toBe("processed");
  });

  it("ignores events for GoHighLevel locations that are not mapped", async () => {
    await webhook(signedRequest({ type: "ContactCreate", webhookId: "wh-unmapped", locationId: "someone-else", id: "zzz" }));
    await runWorker({ budgetMs: 3000 });
    const [ev] = await admin<{ status: string }[]>`select status from webhook_events where event_id = 'wh-unmapped'`;
    expect(ev.status).toBe("ignored");
  });

  it("never lets an older opportunity event overwrite newer data", async () => {
    const l = { id: loc.locationId, organization_id: loc.orgId };
    const newer = mapOpportunity({ id: "opp-1", status: "won", monetaryValue: 5000, updatedAt: "2026-12-17T12:00:00Z" });
    const older = mapOpportunity({ id: "opp-1", status: "open", monetaryValue: 100, updatedAt: "2026-12-17T09:00:00Z" });
    await withSystem((tx) => upsertOpportunity(tx, l, newer, null));
    await withSystem((tx) => upsertOpportunity(tx, l, older, null));
    const [o] = await admin<{ status: string; monetary_value: string }[]>`select status, monetary_value from opportunities where ghl_id = 'opp-1'`;
    expect(o).toEqual({ status: "won", monetary_value: "5000.00" });
  });
});
