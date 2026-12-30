import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/server", async (orig) => ({ ...(await orig<typeof import("next/server")>()), after: vi.fn() }));

import { withSystem, withUser } from "@/lib/db";
import { acceptEstimate, completeJob, createJobFromEstimate, declineEstimate, insertInvoice, newToken, nextNumber, openPublicEstimate, openPublicInvoice, recordPayment } from "@/lib/backoffice/flow";
import { runBackOffice } from "@/lib/backoffice/run";
import { COMPUTE } from "@/lib/metrics/registry";
import { recomputeActions } from "@/lib/actions/engine";
import { admin, makeLocation, makeUser } from "../support/db";

let loc: { orgId: string; locationId: string }, other: { orgId: string; locationId: string };
let rep: string, tech: string, marketing: string, outsider: string;
const NOON = new Date("2027-03-10T17:00:00Z"); // Wednesday, noon in Charlotte
const day = (n: number, from = NOON) => new Date(from.getTime() + n * 86400_000);
const iso = (d: Date) => d.toISOString().slice(0, 10);

const lines = [{ name: "Softener", description: "", qty: 1, price: 2000, taxable: true }, { name: "Install", description: "", qty: 1, price: 500, taxable: false }];
async function contact(phone = `+1704${Math.floor(1e6 + Math.random() * 8e6)}`, dnd = false) {
  const [c] = await admin<{ id: string }[]>`insert into contacts (organization_id, location_id, first_name, phone, dnd) values (${loc.orgId}, ${loc.locationId}, 'Pat', ${phone}, ${dnd}) returning id`;
  await admin`insert into consent_records (contact_id, location_id, channel, status, method) values (${c.id}, ${loc.locationId}, 'sms', 'granted', 'form')`;
  return c.id;
}
async function estimate(contactId: string, o: { deposit?: number; status?: string; expires?: string; sentAt?: Date } = {}) {
  const token = newToken();
  const options = [{ id: "a", name: "Basic", description: "", recommended: true, discount: 0, lines: [lines[1]] }, { id: "b", name: "Full", description: "", recommended: false, discount: 0, lines }];
  const [e] = await withSystem(async (tx) => tx<{ id: string }[]>`insert into estimates (location_id, number, contact_id, title, options, tax_rate, deposit_percent, total, status, public_token, expires_on, sent_at)
    values (${loc.locationId}, ${await nextNumber(tx, loc.locationId, "estimate")}, ${contactId}, 'Water softener', ${tx.json(options)}, 0.1, ${o.deposit ?? 0}, 500, ${o.status ?? "sent"}, ${token}, ${o.expires ?? "2099-01-01"}, ${o.sentAt ?? new Date()}) returning id`);
  return { id: e.id, token };
}
const settings = (v: Record<string, unknown>) => admin`insert into back_office_settings ${admin({ location_id: loc.locationId, ...v })} on conflict (location_id) do update set ${admin(v)}`;

beforeAll(async () => {
  loc = await makeLocation("Back office");
  other = await makeLocation("Back office elsewhere");
  rep = await makeUser("bo-rep@test.local", loc.orgId, loc.locationId, "sales_rep");
  tech = await makeUser("bo-tech@test.local", loc.orgId, loc.locationId, "technician");
  marketing = await makeUser("bo-mkt@test.local", loc.orgId, loc.locationId, "marketing_manager");
  outsider = await makeUser("bo-out@test.local", loc.orgId, other.locationId, "location_manager");
});
beforeEach(async () => {
  for (const t of ["back_office_messages", "payments", "invoices", "work_orders", "service_plans", "estimates", "back_office_settings"]) await admin`delete from ${admin(t)} where location_id = ${loc.locationId}`;
  await admin`delete from ai_approvals where location_id = ${loc.locationId}`.catch(() => {});
});
afterAll(async () => { await admin.end(); });

describe("an approved estimate", () => {
  it("wins the deal, books the job and bills the deposit, once", async () => {
    const c = await contact();
    const [pl] = await admin<{ id: string }[]>`insert into pipelines (location_id, ghl_id, name) values (${loc.locationId}, ${"p" + Math.random()}, 'P') returning id`;
    const stage = async (name: string, steady: string, position: number) => (await admin<{ id: string }[]>`insert into pipeline_stages (pipeline_id, location_id, ghl_id, name, position, steady_stage) values (${pl.id}, ${loc.locationId}, ${"s" + Math.random()}, ${name}, ${position}, ${steady}) returning id`)[0].id;
    const sent = await stage("Quote sent", "estimate_sent", 1), wonStage = await stage("Won", "closed_won", 2);
    const [o] = await admin<{ id: string }[]>`insert into opportunities (organization_id, location_id, contact_id, pipeline_id, stage_id, status, monetary_value) values (${loc.orgId}, ${loc.locationId}, ${c}, ${pl.id}, ${sent}, 'open', 0) returning id`;
    const e = await estimate(c, { deposit: 25 });
    const r = await acceptEstimate(e.token, "b", "Pat Doe", "203.0.113.9");

    const [opp] = await admin`select status, stage_id, monetary_value::float as v, won_at from opportunities where id = ${o.id}`;
    expect(opp).toMatchObject({ status: "won", stage_id: wonStage, v: 2700 });
    const [est] = await admin`select status, accepted_option_id, signed_name, total::float as total from estimates where id = ${e.id}`;
    expect(est).toMatchObject({ status: "accepted", accepted_option_id: "b", signed_name: "Pat Doe", total: 2700 });
    const jobs = await admin`select id, status, total::float as total from work_orders where estimate_id = ${e.id}`;
    expect(jobs).toHaveLength(1);
    expect(jobs[0]).toMatchObject({ status: "unscheduled", total: 2700 });
    const [dep] = await admin`select kind, status, total::float as total from invoices where public_token = ${r.depositToken}`;
    expect(dep).toMatchObject({ kind: "deposit", status: "sent", total: 675 });
    expect((await admin`select lifecycle from contacts where id = ${c}`)[0].lifecycle).toBe("customer");

    await expect(acceptEstimate(e.token, "a", "Pat Doe", null)).rejects.toThrow(/already approved/);
    expect(await withSystem((tx) => createJobFromEstimate(tx, e.id, null))).toBe(jobs[0].id);

    // Finishing the job bills the rest, and only the rest.
    const { invoiceId } = await withSystem((tx) => completeJob(tx, jobs[0].id, null));
    expect((await admin`select credit::float as credit, total::float as total, status from invoices where id = ${invoiceId}`)[0]).toMatchObject({ credit: 675, total: 2025, status: "draft" });
    expect((await withSystem((tx) => completeJob(tx, jobs[0].id, null))).invoiceId).toBe(invoiceId);
  });

  it("two approvals at the same moment make one job", async () => {
    const e = await estimate(await contact());
    const r = await Promise.allSettled([acceptEstimate(e.token, "a", "One", null), acceptEstimate(e.token, "b", "Two", null)]);
    expect(r.filter((x) => x.status === "fulfilled")).toHaveLength(1);
    expect(await admin`select id from work_orders where estimate_id = ${e.id}`).toHaveLength(1);
  });

  it("refuses drafts, expired, declined and unknown estimates", async () => {
    const c = await contact();
    const draft = await estimate(c, { status: "draft" }), old = await estimate(c, { expires: "2020-01-01" }), no = await estimate(c);
    expect(await openPublicEstimate(draft.token)).toBeNull();
    expect(await openPublicEstimate(newToken())).toBeNull();
    await expect(acceptEstimate(draft.token, "a", "Pat", null)).rejects.toThrow(/no longer available/);
    await expect(acceptEstimate(old.token, "a", "Pat", null)).rejects.toThrow(/expired/);
    await expect(acceptEstimate(no.token, "z", "Pat", null)).rejects.toThrow(/Pick one/);
    await declineEstimate(no.token, "Too much");
    await expect(acceptEstimate(no.token, "a", "Pat", null)).rejects.toThrow(/declined/);
    expect((await openPublicEstimate(no.token))!.status).toBe("declined");
  });

  it("leaves the job to a person when that hand-off is off", async () => {
    await settings({ auto_job: false });
    const e = await estimate(await contact());
    await acceptEstimate(e.token, "a", "Pat", null);
    expect(await admin`select id from work_orders where estimate_id = ${e.id}`).toHaveLength(0);
  });
});

describe("payments", () => {
  it("take part and full payments, never more than is owed", async () => {
    const c = await contact();
    const id = await withSystem((tx) => insertInvoice(tx, { locationId: loc.locationId, contactId: c, kind: "other", title: "Salt", lines: [{ name: "Salt", description: "", qty: 3, price: 33.33, taxable: false }], dueOn: "2099-01-01", actor: null }));
    const [{ public_token: token }] = await admin`select public_token from invoices where id = ${id}`;
    expect(await openPublicInvoice(token)).toBeNull(); // not sent yet
    await admin`update invoices set status = 'sent' where id = ${id}`;
    const pay = (amount: number) => withSystem((tx) => recordPayment(tx, { invoiceId: id, amount, method: "cash", reference: "", actor: rep }));
    await expect(pay(100)).rejects.toThrow(/more than the \$99\.99/);
    expect(await pay(50)).toEqual({ paid: false, left: 49.99 });
    expect((await openPublicInvoice(token))!.amount_paid).toBe(50);
    const both = await Promise.allSettled([pay(49.99), pay(49.99)]);
    expect(both.filter((x) => x.status === "fulfilled")).toHaveLength(1);
    expect((await admin`select status, amount_paid::float as p from invoices where id = ${id}`)[0]).toMatchObject({ status: "paid", p: 99.99 });
    const range = { from: day(-1, new Date()), to: day(1, new Date()) };
    expect(await withUser(rep, (tx) => COMPUTE.collected_revenue(tx, loc.locationId, range))).toBe(99.99);
    expect(await withUser(rep, (tx) => COMPUTE.outstanding_revenue(tx, loc.locationId, range))).toBe(0);
  });
});

describe("service plans", () => {
  const plan = async (v: Record<string, unknown>) => (await admin<{ id: string }[]>`insert into service_plans ${admin({ location_id: loc.locationId, contact_id: await contact(), name: "Care plan", visit_title: "Service visit", price: 60, bill_every_months: 2, visit_every_months: 6, start_on: iso(NOON), next_bill_on: iso(NOON), next_visit_on: iso(NOON), ...v })} returning id`)[0].id;

  it("bill and book on time, and running again changes nothing", async () => {
    const id = await plan({ visit_time: "10:00" });
    expect(await runBackOffice(loc.locationId, NOON)).toMatchObject({ invoices: 1, visits: 1 });
    expect(await runBackOffice(loc.locationId, NOON)).toMatchObject({ invoices: 0, visits: 0 });
    const [p] = await admin`select next_bill_on::text as b, next_visit_on::text as v from service_plans where id = ${id}`;
    expect(p).toMatchObject({ b: "2027-05-10", v: "2027-09-10" });
    const [w] = await admin`select status, starts_at from work_orders where plan_id = ${id}`;
    expect(w.status).toBe("scheduled");
    expect(w.starts_at.toISOString()).toBe("2027-03-10T15:00:00.000Z"); // 10:00 in Charlotte, still winter time
    expect(await withUser(rep, (tx) => COMPUTE.mrr(tx, loc.locationId, { from: NOON, to: NOON }))).toBe(30);
  });

  it("do nothing while paused or cancelled, and skip the paused months", async () => {
    const paused = await plan({ status: "paused", paused_until: "2027-06-01" });
    await plan({ status: "cancelled" });
    expect(await runBackOffice(loc.locationId, NOON)).toMatchObject({ invoices: 0, visits: 0 });
    expect(await runBackOffice(loc.locationId, new Date("2027-06-01T17:00:00Z"))).toMatchObject({ invoices: 0 });
    expect((await admin`select status, next_bill_on::text as b from service_plans where id = ${paused}`)[0]).toMatchObject({ status: "active", b: "2027-07-10" });
  });
});

describe("customer messages", () => {
  const visit = async (contactId: string) => admin`insert into work_orders (location_id, number, contact_id, title, status, starts_at, ends_at) values (${loc.locationId}, ${Math.floor(Math.random() * 1e8)}, ${contactId}, 'Filter change', 'scheduled', ${day(1)}, ${day(1.1)})`;
  const sent = () => admin`select body, status, sent_at from messages where location_id = ${loc.locationId} and body like '%filter change%'`;

  it("wait for approval by default and are only made once", async () => {
    await visit(await contact());
    expect((await runBackOffice(loc.locationId, NOON)).messages).toBe(1);
    expect((await runBackOffice(loc.locationId, NOON)).messages).toBe(0);
    expect((await admin`select outcome from back_office_messages where location_id = ${loc.locationId}`).map((r) => r.outcome)).toEqual(["needs_approval"]);
    expect(await sent()).toHaveLength(0);
  });

  it("send on their own when told to, wait for quiet hours, and never reach someone who opted out", async () => {
    await settings({ message_mode: "auto" });
    await visit(await contact());
    await visit(await contact(undefined, true));
    const night = new Date("2027-03-11T04:00:00Z"); // 11 pm
    await runBackOffice(loc.locationId, night);
    const m = await sent();
    expect(m).toHaveLength(1);
    expect(m[0].status).toBe("scheduled");
    expect(m[0].sent_at.getTime()).toBeGreaterThan(night.getTime());
    expect((await admin`select outcome from back_office_messages where location_id = ${loc.locationId} order by outcome`).map((r) => r.outcome)).toEqual(["sent", "skipped"]);
  });

  it("stay off when off", async () => {
    await settings({ message_mode: "off" });
    await visit(await contact());
    expect((await runBackOffice(loc.locationId, NOON)).messages).toBe(0);
  });

  it("follow up on an open estimate twice, then stop", async () => {
    await estimate(await contact(), { sentAt: NOON });
    const counts = [];
    for (const n of [1, 3, 4, 6, 9, 20]) counts.push((await runBackOffice(loc.locationId, day(n))).messages);
    expect(counts).toEqual([0, 1, 0, 1, 0, 0]);
  });
});

describe("who can see what", () => {
  it("technicians see jobs but no money, marketing sees neither, other locations see nothing", async () => {
    const c = await contact();
    const e = await estimate(c);
    await acceptEstimate(e.token, "a", "Pat", null);
    const [{ id: job }] = await admin`select id from work_orders where estimate_id = ${e.id}`;
    const { invoiceId } = await withSystem((tx) => completeJob(tx, job, null));
    const count = (u: string, t: string) => withUser(u, async (tx) => (await tx`select id from ${tx(t)} where location_id = ${loc.locationId}`).length);
    expect([await count(rep, "work_orders"), await count(rep, "estimates"), await count(rep, "invoices")]).toEqual([1, 1, 1]);
    // A technician sees only the jobs they are on.
    expect([await count(tech, "work_orders"), await count(tech, "estimates"), await count(tech, "invoices")]).toEqual([0, 0, 0]);
    await admin`insert into ghl_users (location_id, ghl_id, name, profile_id) values (${loc.locationId}, 'tech_1', 'Tess', ${tech})`;
    await admin`update work_orders set assigned_ghl_user_id = 'tech_1' where id = ${job}`;
    expect([await count(tech, "work_orders"), await count(tech, "estimates"), await count(tech, "invoices")]).toEqual([1, 0, 0]);
    expect([await count(marketing, "work_orders"), await count(marketing, "invoices")]).toEqual([0, 0]);
    expect([await count(outsider, "work_orders"), await count(outsider, "invoices")]).toEqual([0, 0]);
    // Payments are only ever written together with their invoice balance.
    await expect(withUser(rep, (tx) => tx`insert into payments (location_id, invoice_id, amount, method) values (${loc.locationId}, ${invoiceId}, 1, 'cash')`)).rejects.toThrow(/permission denied/);
  });

  it("puts unscheduled jobs and unpaid bills on Today", async () => {
    const e = await estimate(await contact());
    await acceptEstimate(e.token, "a", "Pat", null);
    await withSystem((tx) => insertInvoice(tx, { locationId: loc.locationId, contactId: null, kind: "other", title: "Old bill", lines: [lines[0]], dueOn: "2020-01-01", actor: null }).then((id) => tx`update invoices set status = 'sent' where id = ${id}`));
    await recomputeActions(loc.locationId);
    const kinds = (await admin`select kind from tasks where location_id = ${loc.locationId} and status = 'open'`).map((r) => r.kind);
    expect(kinds).toEqual(expect.arrayContaining(["job_to_schedule", "invoice_overdue"]));
  });
});
