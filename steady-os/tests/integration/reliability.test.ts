import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/server", async (orig) => ({ ...(await orig<typeof import("next/server")>()), after: vi.fn() }));

import { recomputeActions } from "@/lib/actions/engine";
import { encrypt } from "@/lib/crypto";
import { withSystem, withUser } from "@/lib/db";
import { ghlFor } from "@/lib/ghl/client";
import { mapOpportunity } from "@/lib/ghl/mappers";
import { upsertOpportunity } from "@/lib/ghl/store";
import { fetchAndStoreContact, pushNewContact, sendMessage } from "@/lib/ghl/sync";
import { freshenLocation } from "@/lib/jobs/freshen";
import { claim, enqueue, enqueueRecompute } from "@/lib/jobs/queue";
import { runWorker } from "@/lib/jobs/worker";
import { reclassifyContacts } from "@/lib/leads/reclassify";
import { leadSources } from "@/lib/metrics/sources";
import { admin, makeLocation, makeUser } from "../support/db";
import { MockGhl } from "../support/mock-ghl";

const ghl = new MockGhl();
let loc: { orgId: string; locationId: string }, other: { orgId: string; locationId: string };
let owner: string, rep: string, tech: string, manager: string, outsider: string;

async function contact(f: { name?: string; email?: string | null; phone?: string | null; ghlId?: string; source?: string } = {}) {
  const [c] = await admin<{ id: string }[]>`insert into contacts (organization_id, location_id, first_name, email, phone, ghl_id, source)
    values (${loc.orgId}, ${loc.locationId}, ${f.name ?? "Pat"}, ${f.email ?? null}, ${f.phone ?? null}, ${f.ghlId ?? null}, ${f.source ?? null}) returning id`;
  return c.id;
}
async function outbound(contactId: string) {
  const [cv] = await admin<{ id: string }[]>`insert into conversations (location_id, contact_id) values (${loc.locationId}, ${contactId}) returning id`;
  const [m] = await admin<{ id: string }[]>`insert into messages (location_id, conversation_id, contact_id, direction, channel, body, status, sent_at)
    values (${loc.locationId}, ${cv.id}, ${contactId}, 'outbound', 'sms', 'Hello', 'pending', now()) returning id`;
  return m.id;
}
const status = async (id: string) => (await admin<{ status: string }[]>`select status from messages where id = ${id}`)[0].status;
const lifecycle = async (id: string) => (await admin<{ lifecycle: string }[]>`select lifecycle from contacts where id = ${id}`)[0].lifecycle;

beforeAll(async () => {
  await ghl.start();
  loc = await makeLocation("Reliability", "ghlReliability");
  other = await makeLocation("Elsewhere");
  const [c] = await admin<{ id: string }[]>`insert into integration_connections (organization_id, location_id, provider, status, auth_type, external_account_id)
    values (${loc.orgId}, ${loc.locationId}, 'gohighlevel', 'connected', 'oauth', 'ghlReliability') returning id`;
  await admin`insert into integration_secrets (connection_id, access_token_enc, refresh_token_enc, access_token_expires_at)
    values (${c.id}, ${encrypt("a")}, ${encrypt("r")}, now() + interval '1 day')`;
  owner = await makeUser("rel-owner@test.local", loc.orgId, null, "owner");
  rep = await makeUser("rel-rep@test.local", loc.orgId, loc.locationId, "sales_rep");
  tech = await makeUser("rel-tech@test.local", loc.orgId, loc.locationId, "technician");
  manager = await makeUser("rel-mgr@test.local", loc.orgId, loc.locationId, "location_manager");
  outsider = await makeUser("rel-out@test.local", loc.orgId, other.locationId, "location_manager");
});
afterAll(async () => { await ghl.stop(); await admin.end(); });
beforeEach(async () => { ghl.reset(); await admin`delete from jobs`; });

describe("sending a text", () => {
  it("is never repeated when GoHighLevel's answer is lost", async () => {
    const id = await outbound(await contact({ ghlId: "s1" }));
    ghl.otherwise(() => ({ status: 502, body: {} }));
    await expect(sendMessage(id)).rejects.toThrow();
    expect(ghl.requests.filter((r) => r.method === "POST")).toHaveLength(1);
    expect(await status(id)).toBe("unconfirmed");
  });
  it("is not repeated when an earlier run stopped halfway", async () => {
    const id = await outbound(await contact({ ghlId: "s2" }));
    await admin`update messages set status = 'sending' where id = ${id}`;
    await expect(sendMessage(id)).rejects.toThrow();
    expect(ghl.requests).toHaveLength(0);
    expect(await status(id)).toBe("unconfirmed");
  });
  it("is marked sent with GoHighLevel's id when it goes through", async () => {
    const id = await outbound(await contact({ ghlId: "s3" }));
    ghl.otherwise(() => ({ status: 200, body: { messageId: "m-3" } }));
    await sendMessage(id);
    expect(await status(id)).toBe("sent");
  });
});

describe("contacts", () => {
  it("skips a contact deleted in GoHighLevel, but reports any other failure so the job retries", async () => {
    const l = { id: loc.locationId, organization_id: loc.orgId } as Parameters<typeof fetchAndStoreContact>[1];
    const client = await ghlFor(loc.locationId);
    ghl.otherwise(() => ({ status: 404, body: { message: "Contact not found" } }));
    expect(await fetchAndStoreContact(client, l, "gone")).toBeNull();
    ghl.otherwise(() => ({ status: 403, body: { message: "no access" } }));
    await expect(fetchAndStoreContact(client, l, "blocked")).rejects.toThrow();
  });
  it("links a new lead to the contact GoHighLevel already has", async () => {
    const id = await contact({ name: "Twice", phone: "+17045550123" });
    ghl.otherwise((r) => (r.method === "POST"
      ? { status: 400, body: { message: "This location does not allow duplicated contacts.", meta: { contactId: "existing-9" } } }
      : { status: 200, body: { contact: { id: "existing-9" } } }));
    await pushNewContact(id);
    expect((await admin`select ghl_id, sync_state from contacts where id = ${id}`)[0]).toEqual({ ghl_id: "existing-9", sync_state: "synced" });
  });
});

describe("background jobs", () => {
  it("tells the people who manage integrations when a job fails for good", async () => {
    await enqueue("ghl.send.message", { messageId: await outbound(await contact({ ghlId: "s4" })) }, { locationId: loc.locationId });
    ghl.otherwise(() => ({ status: 400, body: { message: "bad number" } }));
    await runWorker({ budgetMs: 5000, batch: 5 });
    expect((await admin`select 1 from notifications where profile_id = ${owner}`).length).toBeGreaterThan(0);
  });
  it("shares one waiting rebuild, but queues another for a change that arrives while one runs", async () => {
    await enqueueRecompute(loc.locationId);
    await enqueueRecompute(loc.locationId);
    expect(await admin`select 1 from jobs where type = 'actions.recompute'`).toHaveLength(1);
    expect(await claim(5)).toHaveLength(1);
    await enqueueRecompute(loc.locationId);
    expect(await admin`select 1 from jobs where type = 'actions.recompute' and status = 'queued'`).toHaveLength(1);
  });
  it("refreshes a stale location once however many tabs are open", async () => {
    const all = await Promise.all([freshenLocation(loc.locationId), freshenLocation(loc.locationId), freshenLocation(loc.locationId)]);
    expect(all.filter((r) => r.actions)).toHaveLength(1);
    expect(all.filter((r) => r.sync)).toHaveLength(1);
  });
});

describe("leads and customers", () => {
  it("sets aside automated senders, marks buyers as customers, and respects a person's choice", async () => {
    const [auto, person, buyer, kept, hidden] = [
      await contact({ email: "no-reply@vendor.test" }), await contact({ email: "sam@home.test" }), await contact({ email: "buyer@home.test" }),
      await contact({ email: "billing@home.test" }), await contact({ email: "friend@home.test" })];
    await admin`insert into opportunities (organization_id, location_id, contact_id, name, status, won_at) values (${loc.orgId}, ${loc.locationId}, ${buyer}, 'Softener', 'won', now())`;
    await admin`update contacts set lifecycle_source = 'manual' where id = ${kept}`;
    await admin`update contacts set lifecycle = 'not_lead', lifecycle_source = 'manual' where id = ${hidden}`;
    await reclassifyContacts(loc.locationId);
    expect(await Promise.all([auto, person, buyer, kept, hidden].map(lifecycle))).toEqual(["not_lead", "lead", "customer", "lead", "not_lead"]);
    expect(await reclassifyContacts(loc.locationId)).toBe(0);
  });
});

describe("deals and follow-up calls", () => {
  it("counts a deal dragged to the won stage as won, even if GoHighLevel leaves it open", async () => {
    const [p] = await admin<{ id: string }[]>`insert into pipelines (location_id, ghl_id, name) values (${loc.locationId}, 'pl', 'Steady Leads') returning id`;
    await admin`insert into pipeline_stages (location_id, pipeline_id, ghl_id, name, position, steady_stage) values (${loc.locationId}, ${p.id}, 'st-won', 'Won', 1, 'closed_won')`;
    const o = mapOpportunity({ id: "drag", status: "open", monetaryValue: 6000, pipelineId: "pl", pipelineStageId: "st-won", updatedAt: "2026-12-20T12:00:00Z" });
    await withSystem((tx) => upsertOpportunity(tx, { id: loc.locationId, organization_id: loc.orgId }, o, null));
    expect((await admin`select status, won_at is not null as dated from opportunities where ghl_id = 'drag'`)[0]).toEqual({ status: "won", dated: true });
  });

  it("asks for a second call each day until the lead is reached", async () => {
    const at = (iso: string) => new Date(iso); // Tuesday, December 22; New York is UTC-5
    const id = await contact({ name: "Twiceaday", phone: "+17045550177" });
    await admin`update contacts set ghl_created_at = '2026-12-21T15:00:00Z', first_contacted_at = '2026-12-21T15:05:00Z' where id = ${id}`;
    const open = async (now: Date) => {
      await recomputeActions(loc.locationId, now);
      return (await admin`select 1 from tasks where contact_id = ${id} and kind = 'call_again' and status = 'open'`).length;
    };
    const log = (outcome: string, when: string) => admin`insert into contact_attempts (location_id, contact_id, outcome, created_at) values (${loc.locationId}, ${id}, ${outcome}, ${when})`;
    expect(await open(at("2026-12-22T15:00:00Z"))).toBe(1); // 10:00
    await log("no_answer", "2026-12-22T15:10:00Z");
    expect(await open(at("2026-12-22T15:20:00Z"))).toBe(0);
    expect(await open(at("2026-12-22T19:00:00Z"))).toBe(1); // 14:00
    await log("reached", "2026-12-22T19:05:00Z");
    expect(await open(at("2026-12-23T15:00:00Z"))).toBe(0);
  });
});

describe("spend and call log access", () => {
  it("lets managers record spend and keeps it from technicians and other locations", async () => {
    const add = (u: string) => withUser(u, (tx) => tx`insert into marketing_spend (location_id, month, source, amount) values (${loc.locationId}, '2026-11-01', 'Facebook Ads', 300) returning id`);
    expect(await add(manager)).toHaveLength(1);
    await expect(add(tech)).rejects.toThrow(/row-level security/);
    await expect(add(outsider)).rejects.toThrow(/row-level security/);
    expect(await withUser(tech, (tx) => tx`select id from marketing_spend`)).toHaveLength(0);
    expect(await withUser(outsider, (tx) => tx`select id from marketing_spend`)).toHaveLength(0);
  });
  it("only logs calls as yourself, for contacts in your location", async () => {
    const id = await contact();
    const log = (u: string, author: string, l = loc.locationId) => withUser(u, (tx) => tx`insert into contact_attempts (location_id, contact_id, outcome, author_id) values (${l}, ${id}, 'reached', ${author}) returning id`);
    expect(await log(rep, rep)).toHaveLength(1);
    await expect(log(rep, manager)).rejects.toThrow(/row-level security/);
    await expect(log(outsider, outsider, other.locationId)).rejects.toThrow(/row-level security/);
  });
  it("spreads a month's spend over its days", async () => {
    const range = (from: string, to: string) => ({ from: new Date(from), to: new Date(to) }) as Parameters<typeof leadSources>[2];
    const spent = async (r: ReturnType<typeof range>) => (await withUser(manager, (tx) => leadSources(tx, loc.locationId, r))).reduce((n, x) => n + x.spend, 0);
    // November 1 to 16 in New York is half of a 30-day month.
    expect(await spent(range("2026-11-01T04:00:00Z", "2026-11-16T05:00:00Z"))).toBeCloseTo(150);
    expect(await spent(range("2026-10-01T04:00:00Z", "2026-12-01T05:00:00Z"))).toBeCloseTo(300);
  });
});
