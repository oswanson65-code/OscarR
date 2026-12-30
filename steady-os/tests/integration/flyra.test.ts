import { createServer, type Server } from "node:http";
import { randomUUID as uuid } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/server", async (orig) => ({ ...(await orig<typeof import("next/server")>()), after: vi.fn() }));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
const who = vi.hoisted(() => ({ ctx: null as unknown }));
vi.mock("@/lib/auth/context", async (orig) => ({ ...(await orig<typeof import("@/lib/auth/context")>()), requireAction: vi.fn(async () => who.ctx) }));

/** A stand-in built from Flyra's published API description. Set before anything reads the environment. */
const fake = vi.hoisted(() => {
  process.env.FLYRA_API_BASE = "http://127.0.0.1:4622";
  return { calls: [] as { method: string; path: string; q: URLSearchParams; body: Record<string, never> }[], auth: "", lists: {} as Record<string, Record<string, unknown>[]>, threads: {} as Record<string, Record<string, unknown>[]>, on: {} as Record<string, (b: Record<string, never>) => [number, unknown]>, denied: new Set<string>(), owed: undefined as number | undefined };
});

import { connectFlyra, disconnectFlyra } from "@/app/(app)/integrations/flyra-actions";
import { saveJob, sendDocument, setJobStatus, takePayment, voidInvoice } from "@/lib/backoffice/mutations";
import { runBackOffice } from "@/lib/backoffice/run";
import { moveOpportunity } from "@/lib/server/mutations";
import { PARTS, startSync } from "@/lib/flyra/sync";
import { COMPUTE } from "@/lib/metrics/registry";
import { sendMessage } from "@/lib/ghl/sync";
import { handlers, runWorker } from "@/lib/jobs/worker";
import { reclassifyContacts } from "@/lib/leads/reclassify";
import { ROLE_PERMISSIONS } from "@/lib/auth/permissions";
import { admin, makeLocation, makeUser, STEADY } from "../support/db";

const KEY = "flr_live_abcdefghijklmnopqrstuvwxyz012345";
let loc: { orgId: string; locationId: string }, owner: string, server: Server;
const emp = uuid(), cust = uuid(), lead = uuid(), job = uuid(), est = uuid(), contact = uuid();
const inDays = (n: number) => new Date(Date.now() + n * 86400_000).toISOString();

function reset() {
  Object.assign(fake, { calls: [], on: {}, denied: new Set<string>(), owed: undefined });
  fake.lists = {
    employees: [{ id: emp, first_name: "Terry", last_name: "Tech", email: "terry@test.local", role: "Technician", is_active: true }],
    customers: [{ id: cust, first_name: "Casey", last_name: "Customer", email: "casey@test.local", mobile_phone: "(704) 555-0101", address: "1 Main St", city: "Charlotte", state: "NC", zip: "28202", created_at: inDays(-30) }],
    leads: [{ id: lead, first_name: "Lee", last_name: "Lead", phone: "+17045550102", status: "open", stage: "estimate_sent", pipeline_id: "p1", source: "Referral", value_cents: 350000, created_at: inDays(-2), updated_at: inDays(-1) }],
    jobs: [{ id: job, status: "scheduled", title: "Softener install", scheduled_start: inDays(0.5), scheduled_end: inDays(0.6), amount_cents: 299500, customer_id: cust, address: "1 Main St", dispatched_employee_ids: [emp], notes: "Gate code 12", created_at: inDays(-1) }],
    invoices: [],
    estimates: [{ id: est, customer_id: cust, status: "sent", subject: "Whole home", total_cents: 512345, created_at: inDays(-3) }],
    conversations: [{ id: `contact_${contact}`, name: "Casey Customer", phone: "+17045550101", customer_id: `cus_${cust}`, last_message_at: inDays(-0.1), last_message_direction: "inbound", needs_reply: true }],
  };
  fake.threads = { [`contact_${contact}`]: [{ id: `msg_${uuid()}`, direction: "outbound", channel: "sms", body: "Hello from Flyra", sent_at: inDays(-0.2), status: "delivered" }, { id: `msg_${uuid()}`, direction: "inbound", channel: "sms", body: "Can you come Friday?", sent_at: inDays(-0.1), status: "received" }] };
}

/** Runs every step of a refresh the way the worker does. */
async function sync() {
  await admin`delete from jobs`;
  await startSync(loc.locationId, true);
  for (let n = 0; n < 20; n++) {
    const [j] = await admin`delete from jobs where id = (select id from jobs where type = 'flyra.sync' order by id limit 1) returning *`;
    if (!j) return;
    await handlers["flyra.sync"](j as never);
  }
}
const called = (path: string) => fake.calls.filter((c) => c.path === path);
const input = (contactId: string, o: object = {}) => ({ id: null, contactId, kind: "installation" as const, title: "New softener", date: "2031-03-04", time: "09:00", hours: 2, assignee: `flyra_${emp}`, address: "", mustRead: "", notes: "", lines: [], discount: 0, ...o });

beforeAll(async () => {
  loc = await makeLocation("Flyra HQ");
  owner = await makeUser("flyra-owner@test.local", loc.orgId, null, "owner");
  who.ctx = { userId: owner, location: { id: loc.locationId, organizationId: loc.orgId, timezone: "America/New_York", isDemo: false, name: "Flyra HQ" }, organization: { id: loc.orgId, name: "Test", brand: {} }, company: STEADY, permissions: new Set(ROLE_PERMISSIONS.owner) };
  server = createServer((req, res) => {
    let raw = "";
    req.on("data", (d) => (raw += d)).on("end", () => {
      const u = new URL(req.url!, "http://x"), path = u.pathname.replace("/v2026-06-01", ""), body = raw ? JSON.parse(raw) : {};
      fake.auth = req.headers.authorization ?? "";
      fake.calls.push({ method: req.method!, path, q: u.searchParams, body });
      const send = (s: number, b: unknown) => res.writeHead(s, { "Content-Type": "application/json" }).end(JSON.stringify(b));
      if (fake.auth !== `Bearer ${KEY}`) return send(401, { error: "Invalid or revoked API key" });
      const area = path === "/actions/flyra_list_invoices" ? "invoices" : path.split("/")[1];
      if (fake.denied.has(area)) return send(403, { error: "no", code: "scope_denied", required_scope: `${area}:read` });
      const special = fake.on[`${req.method} ${path}`];
      if (special) return send(...special(body));
      if (path === "/actions/flyra_list_invoices") {
        const open = fake.lists.invoices.filter((i) => !["paid", "draft", "void"].includes(String(i.status)));
        const list = (body as { status?: string }).status === "unpaid" ? open : fake.lists.invoices, { offset, limit } = body as { offset: number; limit: number };
        return limit > 50 ? send(400, { error: "limit" }) : send(200, { data: { invoices: list.slice(offset, offset + limit), outstanding: { total_cents: fake.owed ?? open.reduce((n, i) => n + Number(i.total_cents) - Number(i.amount_paid_cents ?? 0), 0) } } });
      }
      const thread = /^\/conversations\/([^/]+)\/messages$/.exec(path);
      if (thread) return send(200, { data: { messages: (fake.threads[decodeURIComponent(thread[1])] ?? []).filter((m) => !u.searchParams.get("after") || String(m.sent_at) > u.searchParams.get("after")!), has_more: false } });
      if (path === "/conversations") return send(200, { data: { items: fake.lists.conversations, next_offset: null } });
      const one = /^\/jobs\/(.+)$/.exec(path);
      if (one) return fake.lists.jobs.some((j) => j.id === one[1]) ? send(200, { data: {} }) : send(404, { error: "Not found", code: "not_found" });
      const from = Number(u.searchParams.get("offset") ?? 0), limit = Number(u.searchParams.get("limit") ?? 50);
      if (fake.lists[area]) return send(200, { data: fake.lists[area].slice(from, from + limit), total: fake.lists[area].length });
      send(200, { data: { ok: true } });
    });
  }).listen(4622);
});
beforeEach(reset);
afterAll(async () => { server.close(); await admin.end(); });

describe("connecting", () => {
  it("refuses something that isn't a key, and a key Flyra doesn't accept, without storing either", async () => {
    expect(await connectFlyra("hello")).toMatchObject({ ok: false });
    expect(await connectFlyra("flr_live_wrongwrongwrongwrong")).toMatchObject({ ok: false, error: expect.stringContaining("no longer accepts") });
    expect(await admin`select 1 from integration_connections where location_id = ${loc.locationId} and provider = 'flyra'`).toHaveLength(0);
  });

  it("stores a working key encrypted and says which areas it can read", async () => {
    fake.denied.add("estimates");
    expect(await connectFlyra(KEY)).toMatchObject({ ok: true });
    const [c] = await admin`select c.status::text, c.scopes, s.access_token_enc from integration_connections c join integration_secrets s on s.connection_id = c.id where c.location_id = ${loc.locationId}`;
    expect(c.status).toBe("connected");
    expect(c.scopes).toEqual(PARTS.filter((p) => p !== "estimates"));
    expect(c.access_token_enc).not.toContain("flr_");
  });
});

describe("bringing records in", () => {
  it("links people already here, and adds the rest once", async () => {
    await admin`insert into contacts (organization_id, location_id, ghl_id, first_name, phone) values (${loc.orgId}, ${loc.locationId}, 'ghl-casey', 'Cassandra', '+17045550101')`;
    await sync();
    const rows = await admin`select first_name, email::text, ghl_id, flyra_customer_id, address1 from contacts where location_id = ${loc.locationId} and phone = '+17045550101'`;
    expect(rows).toHaveLength(1);
    // HighLevel's name stays; Flyra fills what was empty.
    expect(rows[0]).toMatchObject({ first_name: "Cassandra", email: "casey@test.local", ghl_id: "ghl-casey", flyra_customer_id: cust, address1: "1 Main St" });

    const [w] = await admin`select title, status, total::float, assigned_ghl_user_id, crew, kind, lines, contact_id is not null as linked from work_orders where location_id = ${loc.locationId}`;
    expect(w).toMatchObject({ title: "Softener install", status: "scheduled", total: 2995, assigned_ghl_user_id: `flyra_${emp}`, crew: [`flyra_${emp}`], kind: "installation", lines: [], linked: true });
    const [o] = await admin`select o.status, o.monetary_value::float as value, s.name, s.steady_stage::text, p.name as pipeline from opportunities o join pipeline_stages s on s.id = o.stage_id join pipelines p on p.id = o.pipeline_id where o.location_id = ${loc.locationId}`;
    expect(o).toEqual({ status: "open", value: 3500, name: "Estimate sent", steady_stage: "estimate_sent", pipeline: "Flyra" });
    expect(await admin`select total::float, status, options, public_token from estimates where location_id = ${loc.locationId}`).toEqual([{ total: 5123.45, status: "sent", options: [], public_token: null }]);
    const [v] = await admin`select unread_count, last_message_preview, (select count(*)::int from messages m where m.conversation_id = v.id) as n from conversations v where location_id = ${loc.locationId}`;
    expect(v).toEqual({ unread_count: 1, last_message_preview: "Can you come Friday?", n: 2 });
  });

  it("changes nothing when it runs again on the same data", async () => {
    const snap = async () => JSON.stringify(await Promise.all(["contacts", "work_orders", "opportunities", "estimates", "messages", "ghl_users"].map((t) => admin`select id${t === "contacts" || t === "estimates" || t === "opportunities" ? admin`, updated_at` : admin``} from ${admin(t)} where location_id = ${loc.locationId} order by id`)));
    // The same clock for every record as the first time.
    await sync(); const before = await snap(); await sync();
    expect(await snap()).toBe(before);
    const [c] = await admin`select next_sync_at > now() + interval '4 minutes' as waits from integration_connections where location_id = ${loc.locationId} and provider = 'flyra'`;
    expect(c.waits).toBe(true);
    expect(await startSync(loc.locationId)).toBe(false);
  });

  it("keeps going when one area is not allowed", async () => {
    fake.denied.add("leads");
    await sync();
    const [c] = await admin`select scopes, status::text from integration_connections where location_id = ${loc.locationId} and provider = 'flyra'`;
    expect(c).toEqual({ scopes: PARTS.filter((p) => p !== "leads"), status: "connected" });
  });

  it("cancels a job here only after Flyra confirms it is gone", async () => {
    const other = uuid();
    fake.lists.jobs.push({ id: other, status: "scheduled", title: "Filter change", scheduled_start: inDays(3), scheduled_end: inDays(3.1), customer_id: cust });
    await sync();
    fake.lists.jobs.pop();
    await sync();
    expect(await admin`select status from work_orders where flyra_id = ${other}`).toEqual([{ status: "cancelled" }]);
    expect(await admin`select status from work_orders where flyra_id = ${job}`).toEqual([{ status: "scheduled" }]);
  });

  it("counts Flyra customers as customers, but not someone with a sale still open", async () => {
    await sync();
    await reclassifyContacts(loc.locationId);
    const life = Object.fromEntries((await admin`select first_name, lifecycle from contacts where location_id = ${loc.locationId}`).map((r) => [r.first_name, r.lifecycle]));
    expect(life).toMatchObject({ Cassandra: "customer", Lee: "lead" });
  });

  it("leaves reminders and invoices for Flyra's jobs and estimates to Flyra", async () => {
    await admin`insert into back_office_settings (location_id, message_mode, review_url) values (${loc.locationId}, 'auto', 'https://example.com/r') on conflict (location_id) do update set message_mode = 'auto', review_url = excluded.review_url`;
    await admin`update estimates set sent_at = now() - interval '4 days' where location_id = ${loc.locationId}`;
    expect((await runBackOffice(loc.locationId)).messages).toBe(0);
  });
});

describe("invoices", () => {
  const bill = (o: object = {}) => ({ id: `inv_${uuid()}`, customer_id: `cus_${cust}`, job_id: job, job_status: "completed", status: "sent", subject: "Softener install", total_cents: 100000, sent_at: inDays(-20), created_at: inDays(-20), ...o });
  const mine = (o: { id: string }) => admin`select title, status, total::float, amount_paid::float as paid, due_on::text, public_token, contact_id is not null as customer, work_order_id is not null as job from invoices where location_id = ${loc.locationId} and flyra_id = ${o.id.slice(4)}`.then((r) => r[0]);
  const note = async () => (await admin`select r.error from sync_runs r join integration_connections c on c.id = r.connection_id where c.location_id = ${loc.locationId} and r.entity = 'Invoices' order by r.id desc limit 1`)[0].error;

  it("shows what is owed, without a made-up due date and without cancelled jobs", async () => {
    const part = bill({ amount_paid_cents: 25000, due_date: "2026-01-05" }), plain = bill({ total_cents: 4050 }), off = bill({ job_status: "cancelled" }), paid = bill({ status: "paid" });
    fake.lists.invoices = [part, plain, off, paid]; fake.owed = 79050;
    await sync();
    expect(await mine(part)).toEqual({ title: "Softener install", status: "sent", total: 1000, paid: 250, due_on: "2026-01-05", public_token: null, customer: true, job: true });
    expect(await mine(plain)).toMatchObject({ status: "sent", total: 40.5, paid: 0, due_on: null });
    expect(await mine(off)).toMatchObject({ status: "void" });
    expect(await mine(paid)).toMatchObject({ status: "paid", paid: 1000 });
    expect(await note()).toBeNull();
    // Payments made in Flyra aren't here, so there is no "collected" figure instead of a zero.
    const range = { from: new Date(0), to: new Date() };
    expect(await COMPUTE.outstanding_revenue(admin as never, loc.locationId, range)).toBe(790.5);
    expect(await COMPUTE.collected_revenue(admin as never, loc.locationId, range)).toBeNull();
  });

  it("says so when Flyra's own total differs", async () => {
    fake.lists.invoices = [bill()]; fake.owed = 90000;
    await sync();
    expect(await note()).toMatch(/Flyra counts \$900\.00 .* \$1,000\.00/);
  });

  it("stores nothing it can't read, and still brings in the rest", async () => {
    const odd = bill({ total_cents: undefined, total: "1000" });
    fake.lists.invoices = [odd];
    await sync();
    expect(await mine(odd)).toBeUndefined();
    expect(await note()).toMatch(/without an amount/);
    const [c] = await admin`select scopes, status::text from integration_connections where location_id = ${loc.locationId} and provider = 'flyra'`;
    expect(c).toEqual({ scopes: PARTS.filter((p) => p !== "invoices"), status: "connected" });
  });

  it("reads past the first 50, and voids one that is gone from a complete list", async () => {
    const all = Array.from({ length: 61 }, () => bill());
    fake.lists.invoices = all;
    await sync();
    expect(await mine(all[60])).toMatchObject({ status: "sent" });
    fake.lists.invoices = all.slice(1);
    await sync();
    expect(await mine(all[0])).toMatchObject({ status: "void" });
    expect(await mine(all[1])).toMatchObject({ status: "sent" });
  });

  it("saves a payment on the Flyra invoice first, and never sends, voids or bills it from here", async () => {
    const b = bill(); fake.lists.invoices = [b];
    await sync();
    const [{ id }] = await admin`select id from invoices where flyra_id = ${b.id.slice(4)}`;
    const path = `/invoices/${b.id.slice(4)}/record-payment`, key = uuid();
    fake.on[`POST ${path}`] = () => [422, { error: "Closed" }];
    expect(await takePayment({ invoiceId: id, amount: 400, method: "check", key })).toMatchObject({ ok: false, error: expect.stringContaining("Nothing was changed") });
    expect(await mine(b)).toMatchObject({ paid: 0 });
    fake.on[`POST ${path}`] = () => [201, { amount_cents: 40000 }];
    expect(await takePayment({ invoiceId: id, amount: 400, method: "check", reference: "77", key })).toMatchObject({ ok: true });
    expect(called(path).at(-1)!.body).toEqual({ amount_cents: 40000, payment_method: "check", idempotency_key: key, external_reference: "77" });
    expect(await mine(b)).toMatchObject({ paid: 400, status: "sent" });
    expect(await takePayment({ invoiceId: id, amount: 601, method: "cash" })).toMatchObject({ ok: false });
    expect(await takePayment({ invoiceId: id, amount: 600, method: "cash" })).toMatchObject({ ok: true, message: "Paid in full" });
    expect(await voidInvoice(id)).toMatchObject({ ok: false });
    expect(await sendDocument({ kind: "invoice", id, via: "link" })).toMatchObject({ ok: false, error: expect.stringContaining("made in Flyra") });
  });
});

describe("working from here", () => {
  const casey = async () => (await admin`select id from contacts where flyra_customer_id = ${cust}`)[0].id as string;

  it("books a new job in Flyra with the right person, once", async () => {
    const made = uuid();
    fake.on["POST /actions/flyra_create_job"] = () => [200, { data: { job: { id: `job_${made}`, customer_id: `cus_${cust}` } } }];
    expect(await saveJob(input(await casey()))).toMatchObject({ ok: true });
    expect(called("/actions/flyra_create_job")).toHaveLength(1);
    expect(called("/actions/flyra_create_job")[0].body).toMatchObject({ customer_id: cust, service: "New softener", scheduled_start: "2031-03-04T14:00:00.000Z", dispatched_employee_ids: [emp], send_confirmation: false });
    expect(await admin`select title from work_orders where flyra_id = ${made}`).toEqual([{ title: "New softener" }]);
  });

  it("saves nothing here when Flyra says no, and shows why", async () => {
    fake.on["POST /actions/flyra_create_job"] = () => [422, { error: "Below the minimum job price", code: "min_price" }];
    const r = await saveJob(input(await casey(), { title: "Too cheap" }));
    expect(r).toEqual({ ok: false, error: "Flyra said: Below the minimum job price. Nothing was changed." });
    expect(await admin`select 1 from work_orders where title = 'Too cheap'`).toHaveLength(0);
  });

  it("never books twice when Flyra's answer is lost", async () => {
    fake.on["POST /actions/flyra_create_job"] = () => [502, {}];
    expect(await saveJob(input(await casey(), { title: "Lost" }))).toMatchObject({ ok: false, error: expect.stringContaining("Check there before trying again") });
    expect(called("/actions/flyra_create_job")).toHaveLength(1);
  });

  it("moves a job without telling the customer unless asked", async () => {
    const [w] = await admin`select id, contact_id, total::float from work_orders where flyra_id = ${job}`;
    expect(await saveJob(input(w.contact_id, { id: w.id, title: "Softener install", notes: "Gate code 12", time: "13:00" }))).toMatchObject({ ok: true });
    expect(called("/actions/flyra_update_job").map((c) => c.body)).toEqual([{ job_id: job, scheduled_start: "2031-03-04T18:00:00.000Z", scheduled_end: "2031-03-04T20:00:00.000Z", notify_customer: false }]);
    expect(await admin`select total::float from work_orders where id = ${w.id}`).toEqual([{ total: 2995 }]);
  });

  it("finishes a job in Flyra, walking the steps if a jump is refused, and makes no second invoice", async () => {
    const seen: string[] = [];
    fake.on["POST /actions/flyra_transition_job_status"] = (b) => { seen.push(b.status); return seen.length === 1 ? [422, { error: "Illegal transition" }] : [200, { data: {} }]; };
    const [w] = await admin`select id from work_orders where flyra_id = ${job}`;
    expect(await setJobStatus(w.id, "completed")).toEqual({ ok: true, message: "Job finished" });
    expect(seen).toEqual(["completed", "on_the_way", "arrival", "in_progress", "completed"]);
    expect(await admin`select status from work_orders where id = ${w.id}`).toEqual([{ status: "completed" }]);
    expect(await admin`select 1 from invoices where location_id = ${loc.locationId} and flyra_id is null`).toHaveLength(0);
  });

  it("keeps the status when Flyra refuses it", async () => {
    fake.on["POST /actions/flyra_transition_job_status"] = () => [403, { error: "x", code: "scope_denied", required_scope: "jobs:write" }];
    const [w] = await admin`select id, status from work_orders where title = 'New softener'`;
    expect(await setJobStatus(w.id, "in_progress")).toMatchObject({ ok: false, error: expect.stringContaining("Turn on Jobs (write)") });
    expect((await admin`select status from work_orders where id = ${w.id}`)[0].status).toBe(w.status);
  });

  it("answers a Flyra text from the Flyra number and doesn't store it twice", async () => {
    const mid = uuid(), c = await casey();
    fake.on["POST /messages"] = () => [200, { data: { ok: true, thread_message_id: mid, status: "queued" } }];
    const [v] = await admin`select id from conversations where contact_id = ${c}`;
    const [m] = await admin`insert into messages (location_id, conversation_id, contact_id, channel, direction, body, status, sent_at) values (${loc.locationId}, ${v.id}, ${c}, 'sms', 'outbound', 'Friday works', 'pending', now()) returning id`;
    await sendMessage(m.id);
    expect(called("/messages")[0].body).toEqual({ to_phone: "+17045550101", body: "Friday works", idempotency_key: m.id });
    fake.threads[`contact_${contact}`].push({ id: `msg_${mid}`, direction: "outbound", channel: "sms", body: "Friday works", sent_at: new Date().toISOString(), status: "delivered" });
    Object.assign(fake.lists.conversations[0], { last_message_at: new Date(Date.now() + 1000).toISOString(), needs_reply: false });
    await sync();
    expect(await admin`select status, provider from messages where contact_id = ${c} and body = 'Friday works'`).toEqual([{ status: "delivered", provider: "flyra" }]);
  });

  it("honors STOP sent to the Flyra number", async () => {
    fake.threads[`contact_${contact}`].push({ id: `msg_${uuid()}`, direction: "inbound", channel: "sms", body: "STOP", sent_at: new Date(Date.now() + 5000).toISOString(), status: "received" });
    fake.lists.conversations[0].last_message_at = new Date(Date.now() + 5000).toISOString();
    await sync();
    expect((await admin`select dnd from contacts where id = ${await casey()}`)[0].dnd).toBe(true);
  });

  it("sends a pipeline move back to Flyra", async () => {
    await admin`delete from jobs`;
    const [o] = await admin`select o.id, o.pipeline_id from opportunities o where o.flyra_id = ${lead}`;
    const [s] = await admin`insert into pipeline_stages (pipeline_id, location_id, ghl_id, name, position, steady_stage) values (${o.pipeline_id}, ${loc.locationId}, 'won', 'Won', 90, 'closed_won') returning id`;
    expect(await moveOpportunity(o.id, s.id)).toEqual({ ok: true });
    await admin`delete from jobs where type <> 'flyra.push.deal'`;
    await runWorker({ budgetMs: 5000 });
    expect(called(`/leads/${lead}`)[0]).toMatchObject({ method: "PATCH", body: { stage: "won", status: "won" } });
    expect(await admin`select status, sync_state from opportunities where id = ${o.id}`).toEqual([{ status: "won", sync_state: "synced" }]);
  });

  it("forgets the key on disconnect and keeps the records", async () => {
    await disconnectFlyra();
    expect(await admin`select 1 from integration_secrets s join integration_connections c on c.id = s.connection_id where c.location_id = ${loc.locationId}`).toHaveLength(0);
    expect((await admin`select count(*)::int as n from work_orders where location_id = ${loc.locationId}`)[0].n).toBeGreaterThan(0);
    expect(await startSync(loc.locationId, true)).toBe(false);
  });
});
