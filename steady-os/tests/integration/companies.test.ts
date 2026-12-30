import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const who = vi.hoisted(() => ({ userId: null as string | null, jar: new Map<string, string>() }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/server", async (orig) => ({ ...(await orig<typeof import("next/server")>()), after: vi.fn() }));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: (k: string) => (who.jar.has(k) ? { value: who.jar.get(k) } : undefined), set: (k: string, v: string) => void who.jar.set(k, v) }),
  headers: async () => new Headers(),
}));
vi.mock("@/lib/auth/session", () => ({ getSessionUserId: async () => who.userId }));

import { getAppContext, LOCATION_COOKIE } from "@/lib/auth/context";
import { addPerson, createCompany } from "@/lib/company/create";
import { loadCompany } from "@/lib/company/load";
import { addCompany, removeField, saveField, saveFieldValues, saveProfile, setFeature } from "@/lib/company/mutations";
import { withSystem, withUser } from "@/lib/db";
import { ensureDeals } from "@/lib/own/pipeline";
import { addNote, assignContact, createLead, sendReply, setLeadStatus } from "@/lib/server/mutations";
import { admin, makeLocation, makeUser } from "../support/db";

type Co = { orgId: string; locationId: string };
let steady: Co, roofer: Co, steadyOwner: string, rooferOwner: string, steadyManager: string;
const as = (userId: string, locationId?: string) => { who.userId = userId; who.jar.clear(); if (locationId) who.jar.set(LOCATION_COOKIE, locationId); };
const newUser = async (email: string) => (await admin<{ id: string }[]>`insert into auth.users (email) values (${email}) returning id`)[0].id;
const contact = async (c: Co, name: string) => (await admin<{ id: string }[]>`insert into contacts (organization_id, location_id, first_name, phone, lifecycle) values (${c.orgId}, ${c.locationId}, ${name}, '+17045550123', 'lead') returning id`)[0].id;

beforeAll(async () => {
  steady = await makeLocation("Companies home");
  steadyOwner = await makeUser("co-steady-owner@test.local", steady.orgId, null, "owner");
  steadyManager = await makeUser("co-steady-mgr@test.local", steady.orgId, steady.locationId, "location_manager");
  await admin`insert into platform_admins (profile_id) values (${steadyOwner})`;
  rooferOwner = await newUser("co-roof-owner@test.local");
  const made = await withSystem((tx) => createCompany(tx, { name: "Peak Roofing", template: "home_service", about: "a roofing company", visit: "roof inspection", locationName: "Denver", timezone: "America/Denver", ownerEmail: null, createdBy: rooferOwner }));
  roofer = { orgId: made.organizationId, locationId: made.locationId };
});
afterAll(async () => { await admin.end(); });

describe("a new company", () => {
  it("is ready to use: own words, own pipeline, no GoHighLevel", async () => {
    const c = await withSystem((tx) => loadCompany(tx, roofer.locationId));
    expect(c).toMatchObject({ name: "Peak Roofing", home: false, product: "Peak Roofing CRM", ai: "AI assistant" });
    expect(c.profile).toMatchObject({ visit: "roof inspection", visitOffer: "free roof inspection", about: "a roofing company" });
    expect(c.features).toMatchObject({ gohighlevel: false, jobs: true, billing: true });
    const [s] = await admin`select pipeline_via, booking_on, booking_title, lead_on, followup_mode from channel_settings where location_id = ${roofer.locationId}`;
    expect(s).toMatchObject({ pipeline_via: "steady_os", booking_on: false, booking_title: "Book your free roof inspection", lead_on: false, followup_mode: "off" });
    const stages = await admin<{ name: string }[]>`select name from pipeline_stages where location_id = ${roofer.locationId} order by position`;
    expect(stages.length).toBeGreaterThan(3);
    expect(stages.map((x) => x.name).join(" ")).not.toMatch(/water/i);
  });
  it("can only be added by whoever runs the platform", async () => {
    const v = { name: "Sneaky Co", template: "home_service" as const, about: "", visit: "", locationName: "Here", timezone: "America/New_York", ownerEmail: "" };
    for (const u of [rooferOwner, steadyManager]) { as(u); expect(await addCompany(v)).toMatchObject({ ok: false }); }
    as(steadyOwner);
    expect(await addCompany({ ...v, name: "peak ROOFING" })).toMatchObject({ ok: false, error: expect.stringMatching(/already a company/) });
    expect(await addCompany({ ...v, timezone: "Mars/Base" })).toMatchObject({ ok: false });
    expect(await addCompany({ ...v, name: "Third Co", ownerEmail: "third-owner@test.local" })).toMatchObject({ ok: true });
    const [l] = await admin`select o.name from locations l join organizations o on o.id = l.organization_id where l.id = ${who.jar.get(LOCATION_COOKIE)!}`;
    expect(l.name).toBe("Third Co");
    const other = await newUser("third-owner@test.local");
    as(other);
    const ctx = await getAppContext();
    expect(ctx!.locations.map((x) => x.company)).toEqual(["Third Co"]);
    expect(ctx!.platformAdmin).toBe(false);
  });
});

describe("companies stay apart", () => {
  /** One row for the roofer in every table that belongs to a location or a company, made from the schema, so a new table is covered by itself. */
  const special: Record<string, Record<string, unknown>> = {
    meta_pages: { page_id: "1234567" }, marketing_spend: { month: "2026-12-01" }, invitations: { email: "someone@test.local" }, audit_log: { actor_kind: "user" },
    estimates: { options: [], public_token: "estimate-token" }, invoices: { lines: [], public_token: "invoice-token", due_on: "2026-12-30" }, notifications: {}, locations: {}, memberships: {}, channel_settings: {}, custom_fields: {}, hq_items: { slug: "iso-item" },
  };
  const HAS_ROW = new Set(["memberships", "channel_settings"]);
  let tables: string[] = [];

  beforeAll(async () => {
    tables = (await admin<{ t: string }[]>`
      select distinct c.table_name as t from information_schema.columns c join information_schema.tables x using (table_schema, table_name)
      where c.table_schema = 'public' and x.table_type = 'BASE TABLE' and c.column_name in ('location_id', 'organization_id') order by 1`).map((r) => r.t);
    const ids: Record<string, string> = Object.fromEntries(tables.map((t) => [t, randomUUID()]));
    await admin.begin(async (tx) => {
      // Rows only have to exist, so links to other tables are not checked. The rules on each value still are.
      await tx`set local session_replication_role = replica`;
      for (const t of tables) {
        if (HAS_ROW.has(t)) continue;
        const cols = await tx<{ c: string; type: string; udt: string; ref: string | null; allowed: string | null; required: boolean }[]>`
          select c.column_name as c, c.data_type as type, c.udt_name as udt, (c.is_nullable = 'NO' and c.column_default is null) as required,
            (select f.confrelid::regclass::text from pg_constraint f where f.contype = 'f' and f.conrelid = ('public.' || ${t})::regclass and a.attnum = f.conkey[1] and array_length(f.conkey, 1) = 1 limit 1) as ref,
            (select substring(pg_get_constraintdef(k.oid) from 'ARRAY\\[''([^'']+)''') from pg_constraint k where k.contype = 'c' and k.conrelid = ('public.' || ${t})::regclass and k.conkey = array[a.attnum] and pg_get_constraintdef(k.oid) like '%= ANY%' limit 1) as allowed
          from information_schema.columns c join pg_attribute a on a.attrelid = ('public.' || ${t})::regclass and a.attname = c.column_name
          where c.table_schema = 'public' and c.table_name = ${t} and c.is_identity = 'NO'`;
        const row: Record<string, unknown> = {};
        for (const c of cols) {
          if (c.c === "id" && c.udt === "uuid") row.id = ids[t];
          else if (c.c === "organization_id") row[c.c] = roofer.orgId;
          else if (c.c === "location_id") row[c.c] = roofer.locationId;
          else if (c.c === "profile_id") row[c.c] = rooferOwner;
          else if (!c.required) continue;
          else if (c.allowed) row[c.c] = c.allowed;
          else if (c.udt === "uuid") row[c.c] = (c.ref && ids[c.ref]) || randomUUID();
          else if (c.udt === "app_role") row[c.c] = "sales_rep";
          else if (/int|numeric|double/.test(c.type)) row[c.c] = 1;
          else if (/timestamp|date/.test(c.type)) row[c.c] = "2026-12-01";
          else if (c.type === "jsonb") row[c.c] = {};
          else if (c.type === "boolean") row[c.c] = false;
          else row[c.c] = `iso-${t}`;
        }
        for (const [k, v] of Object.entries({ ...row, ...special[t] })) row[k] = v !== null && typeof v === "object" ? tx.json(v as never) : v;
        await tx`insert into ${tx(t)} ${tx(row)}`.catch((e) => { throw new Error(`Could not make a row in ${t}: ${e.message}. Add what it needs to \`special\`.`); });
      }
    });
  });

  const theirs = (t: string) => (t === "jobs" ? "location_id" : ["custom_fields", "integration_connections", "invitations", "locations", "memberships", "contacts"].includes(t) ? "organization_id" : "location_id");
  const count = (user: string, t: string) => withUser(user, async (tx) => (await tx`select 1 from ${tx(t)} where ${tx(theirs(t))} = ${theirs(t) === "location_id" ? roofer.locationId : roofer.orgId}`).length)
    .catch((e: Error) => { if (/permission denied/.test(e.message)) return "denied" as const; throw e; });

  it("shows a company's rows to its own owner and never to another company's owner", async () => {
    expect(tables.length).toBeGreaterThan(45);
    const denied: string[] = [], hidden: string[] = [], leaks: string[] = [];
    for (const t of tables) {
      const own = await count(rooferOwner, t), other = await count(steadyOwner, t);
      if (own === "denied") denied.push(t); else if (own === 0) hidden.push(t);
      if (other !== "denied" && other > 0) leaks.push(t);
    }
    expect(leaks).toEqual([]);
    // These are read by the server only. Anything else the owner can't read means the check above proved nothing for it.
    expect({ denied, hidden }).toEqual({ denied: ["document_counters", "jobs", "meta_pages", "oauth_states", "outbound_writes"], hidden: [] });
  });

  it("refuses to change or delete another company's rows", async () => {
    const changed: string[] = [];
    for (const t of tables) {
      const col = theirs(t), id = col === "location_id" ? roofer.locationId : roofer.orgId;
      for (const q of ["update", "delete"] as const) {
        const n = await withUser(steadyOwner, async (tx) => (q === "delete" ? await tx`delete from ${tx(t)} where ${tx(col)} = ${id}` : await tx`update ${tx(t)} set ${tx(col)} = ${id} where ${tx(col)} = ${id}`).count)
          .catch((e: Error) => { if (/permission denied/.test(e.message)) return 0; throw e; });
        if (n) changed.push(`${q} ${t}`);
      }
    }
    expect(changed).toEqual([]);
  });

  it("refuses a row that names one company and another's location", async () => {
    await expect(admin`insert into contacts (organization_id, location_id, first_name) values (${steady.orgId}, ${roofer.locationId}, 'Mixed')`).rejects.toThrow(/does not belong to this company/);
    const id = await contact(steady, "Stays");
    await expect(admin`update contacts set location_id = ${roofer.locationId} where id = ${id}`).rejects.toThrow(/does not belong to this company/);
    await expect(withUser(steadyOwner, (tx) => tx`insert into contacts (organization_id, location_id, first_name) values (${roofer.orgId}, ${roofer.locationId}, 'Planted')`)).rejects.toThrow(/row-level security/);
  });

  it("keeps the platform's own controls away from company owners", async () => {
    for (const u of [rooferOwner, steadyOwner]) {
      await expect(withUser(u, (tx) => tx`select * from platform_admins`)).rejects.toThrow(/permission denied/);
      await expect(withUser(u, (tx) => tx`insert into platform_admins (profile_id) values (${u})`)).rejects.toThrow(/permission denied/);
      await expect(withUser(u, (tx) => tx`insert into organizations (name) values ('Mine')`)).rejects.toThrow(/permission denied/);
    }
    for (const set of ["features = '{}'", "template = 'water_treatment'", "is_home = true"]) await expect(withUser(rooferOwner, (tx) => tx.unsafe(`update organizations set ${set} where id = '${roofer.orgId}'`))).rejects.toThrow(/permission denied/);
    as(rooferOwner);
    expect(await setFeature(roofer.orgId, "gohighlevel", true)).toMatchObject({ ok: false });
  });
});

describe("someone who works for two companies", () => {
  let both: string;
  const invite = (c: Co, email: string, role = "sales_rep") => withSystem((tx) => addPerson(tx, { organizationId: c.orgId, locationId: c.locationId, email, role, invitedBy: rooferOwner }));
  beforeAll(async () => { both = await makeUser("co-both@test.local", steady.orgId, steady.locationId, "location_manager"); });

  it("joins the second one straight away, once", async () => {
    expect(await invite(roofer, "co-both@test.local")).toBe("added");
    expect(await invite(roofer, "co-both@test.local")).toBe("already");
    expect(await invite(roofer, "co-nobody@test.local")).toBe("invited");
    expect(await invite(roofer, "co-nobody@test.local")).toBe("already");
  });
  it("has each company's role, name and features only while in it", async () => {
    as(both, steady.locationId);
    let ctx = (await getAppContext())!;
    expect([ctx.organization.id, ctx.roles]).toEqual([steady.orgId, ["location_manager"]]);
    as(both, roofer.locationId);
    ctx = (await getAppContext())!;
    expect([ctx.company.name, ctx.roles]).toEqual(["Peak Roofing", ["sales_rep"]]);
    expect(ctx.locations.map((l) => l.organizationId).sort()).toEqual([steady.orgId, roofer.orgId].sort());
  });
  it("can't act on one company's customer while the other is open", async () => {
    const id = await contact(steady, "Steady lead");
    const [cv] = await admin<{ id: string }[]>`insert into conversations (location_id, contact_id) values (${steady.locationId}, ${id}) returning id`;
    as(both, roofer.locationId);
    for (const r of [await addNote(id, "hello"), await setLeadStatus(id, false), await assignContact(id, null), await sendReply({ conversationId: cv.id, channel: "sms", body: "hi" })]) expect(r.ok).toBe(false);
    expect(await admin`select 1 from internal_notes where contact_id = ${id}`).toHaveLength(0);
    as(both, steady.locationId);
    expect(await addNote(id, "hello")).toMatchObject({ ok: true });
  });
});

describe("a company's own settings", () => {
  beforeEach(() => as(rooferOwner));

  it("changes its words without touching another company's", async () => {
    const { profile } = (await getAppContext())!.company;
    expect(await saveProfile({ ...profile, visit: "roof survey" })).toMatchObject({ ok: true });
    expect((await withSystem((tx) => loadCompany(tx, roofer.locationId))).profile.visit).toBe("roof survey");
    expect((await withSystem((tx) => loadCompany(tx, steady.locationId))).profile.visit).toBe("water test");
    expect(await saveProfile({ ...profile, visit: " " })).toMatchObject({ ok: false });
  });
  it("adds fields, saves answers and keeps them to its own customers", async () => {
    expect(await saveField({ id: null, label: "Roof type", kind: "choice", options: ["Tile", "Metal"] })).toMatchObject({ ok: true });
    expect(await saveField({ id: null, label: "roof TYPE", kind: "text", options: [] })).toMatchObject({ ok: false, error: expect.stringMatching(/already a field/) });
    expect(await saveField({ id: null, label: "Squares", kind: "number", options: [] })).toMatchObject({ ok: true });
    const f = Object.fromEntries((await admin<{ id: string; label: string }[]>`select id, label from custom_fields where organization_id = ${roofer.orgId}`).map((r) => [r.label, r.id]));
    const mine = await contact(roofer, "Roofer lead"), other = await contact(steady, "Not mine");
    expect(await saveFieldValues(mine, { [f["Roof type"]]: "Metal", [f.Squares]: "24" })).toMatchObject({ ok: true });
    expect(await saveFieldValues(mine, { [f["Roof type"]]: "Straw" })).toMatchObject({ ok: false });
    expect(await saveFieldValues(mine, { [f.Squares]: "" })).toMatchObject({ ok: true });
    expect((await admin`select custom from contacts where id = ${mine}`)[0].custom).toEqual({ [f["Roof type"]]: "Metal" });
    expect(await saveFieldValues(other, { [f.Squares]: "1" })).toMatchObject({ ok: false });
    expect(await removeField(f.Squares)).toMatchObject({ ok: true });
    as(steadyOwner, steady.locationId);
    expect(await removeField(f["Roof type"])).toMatchObject({ ok: false });
  });
  it("loses a feature's pages and actions when it is switched off, and gets them back", async () => {
    expect((await getAppContext())!.permissions.has("billing.view")).toBe(true);
    as(steadyOwner, steady.locationId);
    expect(await setFeature(roofer.orgId, "billing", false)).toMatchObject({ ok: true });
    expect((await getAppContext())!.permissions.has("billing.view")).toBe(true);
    as(rooferOwner);
    const off = (await getAppContext())!;
    expect([off.permissions.has("billing.view"), off.permissions.has("billing.edit"), off.permissions.has("jobs.view")]).toEqual([false, false, true]);
    as(steadyOwner, steady.locationId);
    expect(await setFeature(roofer.orgId, "billing", true)).toMatchObject({ ok: true });
  });
  it("takes a lead without GoHighLevel, and says plainly when texting isn't set up", async () => {
    const form = new FormData();
    for (const [k, v] of Object.entries({ firstName: "Rae", phone: "720-555-0188" })) form.set(k, v);
    expect(await createLead(null, form)).toMatchObject({ ok: true });
    const [c] = await admin<{ id: string }[]>`select id from contacts where location_id = ${roofer.locationId} and first_name = 'Rae'`;
    await ensureDeals(roofer.locationId);
    expect(await admin`select 1 from opportunities where contact_id = ${c.id}`).toHaveLength(1);
    const [cv] = await admin<{ id: string }[]>`insert into conversations (location_id, contact_id) values (${roofer.locationId}, ${c.id}) returning id`;
    expect(await sendReply({ conversationId: cv.id, channel: "sms", body: "hi" })).toMatchObject({ ok: false, error: expect.stringMatching(/Texting isn't set up for Peak Roofing/) });
    expect(await admin`select 1 from messages where conversation_id = ${cv.id}`).toHaveLength(0);
  });
});
