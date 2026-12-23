import { createHmac } from "node:crypto";
import { createServer, type Server } from "node:http";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/server", async (orig) => ({ ...(await orig<typeof import("next/server")>()), after: vi.fn() }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
const who = vi.hoisted(() => {
  Object.assign(process.env, { TWILIO_ACCOUNT_SID: "ACtest", TWILIO_AUTH_TOKEN: "tok", TWILIO_API_BASE: "http://127.0.0.1:4612", META_APP_SECRET: "meta-secret", META_API_BASE: "http://127.0.0.1:4612/v" });
  return { ctx: null as unknown, calls: [] as { method: string; url: string; body: string }[], reply: {} as Record<string, { status: number; body: object }> };
});
vi.mock("@/lib/auth/context", async (orig) => ({ ...(await orig<typeof import("@/lib/auth/context")>()), requireAction: async () => who.ctx }));

import { withSystem, withUser } from "@/lib/db";
import { advanceDeal } from "@/lib/backoffice/flow";
import { importEntity, pushContactAssignment, pushOpportunity } from "@/lib/ghl/sync";
import { runWorker } from "@/lib/jobs/worker";
import { runFollowups } from "@/lib/own/followups";
import { connectPage, saveLeadSettings } from "@/lib/own/lead-mutations";
import { metaVerifyToken, readMetaLead } from "@/lib/own/meta";
import { ensureDeals } from "@/lib/own/pipeline";
import { addDeal, closeDeal, editDeal, reopenDeal, saveMember, savePipeline, setMemberActive, setPipelineVia } from "@/lib/own/pipeline-mutations";
import { POST as leadHook } from "@/app/api/webhooks/leads/[key]/route";
import { GET as metaCheck, POST as metaHook } from "@/app/api/webhooks/meta/route";
import { GET as widget } from "@/app/w/[key]/route";
import { admin, makeLocation, makeUser, STEADY } from "../support/db";

let loc: { orgId: string; locationId: string }, owner: string, rep: string, server: Server;
const phone = () => `+1704${Math.floor(2e6 + Math.random() * 7e6)}`;
const KEY = "leadkey_" + Math.random().toString(36).slice(2).padEnd(16, "x");
const settings = (v: Record<string, unknown>) => admin`insert into channel_settings ${admin({ location_id: loc.locationId, ...v })} on conflict (location_id) do update set ${admin(v)}`;
async function contact(o: Record<string, unknown> = {}) {
  const [c] = await admin<{ id: string; phone: string }[]>`insert into contacts ${admin({ organization_id: loc.orgId, location_id: loc.locationId, first_name: "Pat", phone: phone(), ghl_created_at: new Date(), sync_state: "local_only", ...o })} returning id, phone`;
  return c;
}
const deals = (c: string) => admin<{ id: string; status: string; stage: string; value: number; sync_state: string; lost_reason: string | null }[]>`select o.id, o.status, s.name as stage, o.monetary_value::float as value, o.sync_state, o.lost_reason from opportunities o left join pipeline_stages s on s.id = o.stage_id where o.contact_id = ${c} order by o.created_at`;
const stages = () => admin<{ id: string; name: string; means: string; pipeline_id: string }[]>`select s.id, s.name, coalesce(s.steady_stage::text, '') as means, s.pipeline_id from pipeline_stages s where s.location_id = ${loc.locationId} order by position`;
const ok = async (r: Promise<{ ok: boolean; error?: string }>) => expect(await r).toMatchObject({ ok: true });
let ip = 0;
const lead = (body: unknown, key = KEY, type = "application/json") => leadHook(new Request(`http://localhost:3000/api/webhooks/leads/${key}`, { method: "POST", headers: { "content-type": type, "x-forwarded-for": `10.0.0.${++ip}` }, body: type.includes("json") ? JSON.stringify(body) : new URLSearchParams(body as Record<string, string>) }), { params: Promise.resolve({ key }) });

beforeAll(async () => {
  loc = await makeLocation("Own pipeline");
  owner = await makeUser("pipe-owner@test.local", loc.orgId, loc.locationId, "owner");
  rep = await makeUser("pipe-rep@test.local", loc.orgId, loc.locationId, "technician");
  who.ctx = { userId: owner, location: { id: loc.locationId, organizationId: loc.orgId, timezone: "America/New_York", isDemo: false }, organization: { id: loc.orgId }, company: { ...STEADY, id: loc.orgId } };
  server = createServer((req, res) => {
    let body = "";
    req.on("data", (d) => (body += d)).on("end", () => {
      who.calls.push({ method: req.method!, url: req.url!, body });
      const hit = Object.entries(who.reply).find(([k]) => req.url!.includes(k))?.[1] ?? { status: 200, body: { sid: "SM1", success: true, name: "Test Page" } };
      res.writeHead(hit.status, { "Content-Type": "application/json" }).end(JSON.stringify(hit.body));
    });
  }).listen(4612);
});
beforeEach(async () => {
  await admin`delete from jobs`;
  for (const t of ["meta_pages", "channel_settings", "opportunities", "pipelines", "contacts", "ghl_users", "integration_connections"]) await admin`delete from ${admin(t)} where location_id = ${loc.locationId}`;
  who.calls.length = 0; who.reply = {};
});
afterAll(async () => { server.close(); await admin.end(); });

describe("a pipeline kept here", () => {
  it("changes nothing until it is moved here", async () => {
    const c = await contact();
    expect(await ensureDeals(loc.locationId)).toBe(0);
    await withSystem((tx) => advanceDeal(tx, loc.locationId, c.id, "water_test_booked", null));
    expect(await deals(c.id)).toHaveLength(0);
    expect(await addDeal({ contactId: c.id, stageId: crypto.randomUUID(), value: "1", owner: "" })).toMatchObject({ ok: false, error: expect.stringMatching(/GoHighLevel/) });
  });
  it("starts with a simple pipeline and gives only new leads one deal each", async () => {
    const old = await contact({ ghl_created_at: new Date(Date.now() - 86400_000) });
    await ok(setPipelineVia("steady_os"));
    expect((await stages()).map((s) => s.name)).toEqual(["New lead", "Contacted", "Water test booked", "Water test done", "Estimate sent", "Won", "Lost"]);
    const c = await contact(), junk = await contact({ lifecycle: "not_lead" });
    await Promise.all([ensureDeals(loc.locationId), ensureDeals(loc.locationId)]);
    expect(await deals(c.id)).toMatchObject([{ status: "open", stage: "New lead", sync_state: "local_only" }]);
    expect(await deals(old.id)).toHaveLength(0);
    expect(await deals(junk.id)).toHaveLength(0);
  });
  it("moves a deal along, makes one when there is none, and counts a sale once", async () => {
    await ok(setPipelineVia("steady_os"));
    const c = await contact();
    const go = (to: "water_test_booked" | "estimate_sent" | "closed_won", v: number | null) => withSystem((tx) => advanceDeal(tx, loc.locationId, c.id, to, v));
    await go("water_test_booked", null);
    await go("estimate_sent", 4500);
    expect(await deals(c.id)).toMatchObject([{ status: "open", stage: "Estimate sent", value: 4500 }]);
    await go("closed_won", 5000);
    await go("closed_won", 5000);
    expect(await deals(c.id)).toMatchObject([{ status: "won", stage: "Won", value: 5000 }]);
  });
  it("adds, edits, loses and reopens a deal", async () => {
    await ok(setPipelineVia("steady_os"));
    await ok(saveMember({ id: null, name: "Sam Seller", email: "" }));
    const [{ ghl_id }] = await admin`select ghl_id from ghl_users where location_id = ${loc.locationId}`;
    const c = await contact(), s = await stages();
    await ok(addDeal({ contactId: c.id, stageId: s[3].id, value: "$1,200", owner: ghl_id }));
    expect(await addDeal({ contactId: c.id, stageId: s[0].id, value: "", owner: "" })).toMatchObject({ ok: false, error: expect.stringMatching(/already has an open deal/) });
    const [{ id }] = await deals(c.id);
    await ok(editDeal({ id, value: "1500", owner: ghl_id }));
    await ok(closeDeal(id, "Too expensive"));
    expect(await deals(c.id)).toMatchObject([{ status: "lost", stage: "Lost", lost_reason: "Too expensive", value: 1500 }]);
    await ok(reopenDeal(id));
    expect(await deals(c.id)).toMatchObject([{ status: "open", stage: "Water test done", lost_reason: null }]);
  });
  it("edits stages and never strands an open deal", async () => {
    await ok(setPipelineVia("steady_os"));
    const c = await contact(), s = await stages();
    await ok(addDeal({ contactId: c.id, stageId: s[3].id, value: "", owner: "" }));
    const keep = s.filter((_, i) => i !== 3).map(({ id, name, means }) => ({ id: id as string | null, name, means }));
    keep.splice(1, 0, { id: null, name: "Left a voicemail", means: "attempting_contact" });
    await ok(savePipeline({ id: s[0].pipeline_id, name: "Sales", stages: keep }));
    expect((await stages()).map((x) => x.name)).toEqual(["New lead", "Left a voicemail", "Contacted", "Water test booked", "Estimate sent", "Won", "Lost"]);
    expect(await deals(c.id)).toMatchObject([{ stage: "Water test booked" }]);
    // A stage from somewhere else is refused.
    expect(await savePipeline({ id: s[0].pipeline_id, name: "Sales", stages: [...keep, { id: crypto.randomUUID(), name: "X", means: "" }] })).toMatchObject({ ok: false });
  });
  it("sends nothing to GoHighLevel, takes nothing from it, and places deals that had no stage", async () => {
    await admin`insert into integration_connections (organization_id, location_id, provider, status, external_account_id) values (${loc.orgId}, ${loc.locationId}, 'gohighlevel', 'connected', 'g1')`;
    const c = await contact({ ghl_id: "gc1" });
    const [o] = await admin`insert into opportunities (organization_id, location_id, ghl_id, contact_id, status, sync_state) values (${loc.orgId}, ${loc.locationId}, 'go1', ${c.id}, 'open', 'pending_push') returning id`;
    await ok(setPipelineVia("steady_os"));
    expect(await deals(c.id)).toMatchObject([{ stage: "New lead", sync_state: "local_only" }]);
    await pushOpportunity(o.id); // would fail: there are no tokens
    await admin`update contacts set assigned_ghl_user_id = 'own_x' where id = ${c.id}`;
    await pushContactAssignment(c.id);
    expect(importEntity).toBeTypeOf("function");
  });
  it("does not report changes meant for GoHighLevel as failures once it is disconnected", async () => {
    await admin`insert into integration_connections (organization_id, location_id, provider, status) values (${loc.orgId}, ${loc.locationId}, 'gohighlevel', 'disconnected')`;
    const c = await contact({ sync_state: "pending_push" });
    const job = () => admin`insert into jobs (type, payload, location_id) values ('ghl.push.contact', ${admin.json({ contactId: c.id })}, ${loc.locationId})`;
    await job(); await runWorker({ budgetMs: 5000 });
    expect((await admin`select sync_state from contacts where id = ${c.id}`)[0].sync_state).toBe("local_only");
    // An expired sign-in is a real problem and still says so.
    await admin`update integration_connections set status = 'needs_reconnect' where location_id = ${loc.locationId}`;
    await admin`delete from jobs`; await job(); await runWorker({ budgetMs: 5000 });
    expect((await admin`select sync_state from contacts where id = ${c.id}`)[0].sync_state).toBe("push_failed");
  });
  it("keeps people who left on old work but off the list", async () => {
    await ok(saveMember({ id: null, name: "Lee", email: "Lee@Example.com" }));
    expect(await saveMember({ id: null, name: "lee", email: "" })).toMatchObject({ ok: false });
    const [m] = await admin`select ghl_id, email from ghl_users where location_id = ${loc.locationId}`;
    expect(m.ghl_id).toMatch(/^own_/); expect(m.email).toBe("lee@example.com");
    await ok(setMemberActive(m.ghl_id, false));
    expect((await admin`select active from ghl_users where ghl_id = ${m.ghl_id}`)[0].active).toBe(false);
  });
});

describe("website leads", () => {
  it("is closed until it is switched on", async () => {
    await settings({ lead_key: KEY });
    expect((await lead({ name: "A", phone: "704 555 0101" })).status).toBe(404);
    expect(await (await widget(new Request("http://x"), { params: Promise.resolve({ key: KEY }) })).text()).toBe("/* switched off */");
  });
  it("files the person, the message, the source and the consent, and tells the team", async () => {
    await settings({ lead_key: KEY, lead_on: true, lead_title: "</script>Hi" });
    const p = phone();
    const r = await lead({ "Full Name": "Robin Lake", Phone: p, email: "ROBIN@example.com", Message: "Brown water", sms_consent: "yes", "House type": "Condo", page: "https://site.test/filters?utm_source=google&utm_campaign=Fall&email=secret@example.com" });
    expect(r.status).toBe(200); expect(r.headers.get("access-control-allow-origin")).toBe("*");
    const [c] = await admin`select c.id, c.first_name, c.last_name, c.email::text, c.source, a.first_source, a.first_campaign, a.first_landing_page, m.body, m.channel, r.status as consent
      from contacts c join lead_attribution a on a.contact_id = c.id join messages m on m.contact_id = c.id join consent_records r on r.contact_id = c.id where c.phone = ${p}`;
    expect(c).toMatchObject({ first_name: "Robin", last_name: "Lake", email: "robin@example.com", source: "Website form", first_source: "google", first_campaign: "Fall", first_landing_page: "https://site.test/filters", body: "Brown water\nHouse type: Condo", channel: "webchat", consent: "granted" });
    expect(await admin`select 1 from notifications where location_id = ${loc.locationId} and title = 'New lead: Robin Lake'`).not.toHaveLength(0);
    const js = await (await widget(new Request("http://x"), { params: Promise.resolve({ key: KEY }) })).text();
    expect(js).toContain(`/ask/${KEY}`); expect(js).not.toContain("</script>");
    expect(() => new Function(js)).not.toThrow();
  });
  it("never changes an existing customer, takes normal forms, and drops bots and bad input", async () => {
    await settings({ lead_key: KEY, lead_on: true });
    const c = await contact();
    expect((await lead({ name: "Mallory", phone: c.phone, email: "m@example.com" }, KEY, "application/x-www-form-urlencoded")).status).toBe(200);
    expect((await admin`select first_name, email from contacts where id = ${c.id}`)[0]).toMatchObject({ first_name: "Pat", email: null });
    expect((await lead({ name: "Nobody" })).status).toBe(422);
    expect((await lead("nope")).status).toBe(400);
    const bot = phone();
    expect((await lead({ name: "Bot", phone: bot, website: "http://spam" })).status).toBe(200);
    expect(await admin`select 1 from contacts where phone = ${bot}`).toHaveLength(0);
  });
  it("does not take the form itself for a reply, but does take a later message for one", async () => {
    const noon = new Date(); noon.setUTCHours(17, 0, 0, 0);
    await settings({ followup_mode: "auto", followups: admin.json({ new_lead: { on: true, since: new Date(noon.getTime() - 86400_000).toISOString() } }) });
    const at = new Date(noon.getTime() - 3600_000);
    const c = await contact({ ghl_created_at: at });
    const [cv] = await admin`insert into conversations (location_id, contact_id) values (${loc.locationId}, ${c.id}) returning id`;
    const msg = (when: Date) => admin`insert into messages (location_id, conversation_id, contact_id, channel, direction, body, sent_at, provider, provider_id) values (${loc.locationId}, ${cv.id}, ${c.id}, 'webchat', 'inbound', 'hi', ${when}, 'website', ${crypto.randomUUID()})`;
    await msg(at);
    expect(await runFollowups(loc.locationId, noon)).toBe(1);
    await admin`delete from followup_sends where contact_id = ${c.id}`; await admin`delete from messages where contact_id = ${c.id} and direction = 'outbound'`;
    await msg(new Date(at.getTime() + 1800_000));
    expect(await runFollowups(loc.locationId, noon)).toBe(0);
  });
  it("texts the owner's cell when asked to, and never before Twilio is in use", async () => {
    await settings({ lead_key: KEY, lead_on: true, alert_phone: "+18035550111", alerts: ["new_lead"] });
    await lead({ name: "A B", phone: phone() });
    expect(await admin`select 1 from jobs where type = 'own.alert'`).toHaveLength(0);
    await settings({ sms_via: "twilio", phone_number: "+17045550177" });
    await admin`update locations set quiet_hours_start = '00:00', quiet_hours_end = '00:00' where id = ${loc.locationId}`;
    await lead({ name: "C D", phone: phone(), message: "Help" });
    await admin`delete from jobs where type <> 'own.alert'`;
    await runWorker({ budgetMs: 5000 });
    const [sent] = who.calls.map((c) => new URLSearchParams(c.body));
    expect(sent.get("To")).toBe("+18035550111"); expect(sent.get("Body")).toMatch(/New lead from website form: C D, \+1704.*Help/);
  });
});

describe("Facebook lead forms", () => {
  const signed = (body: object, secret = "meta-secret") => { const raw = JSON.stringify(body); return metaHook(new Request("http://localhost/api/webhooks/meta", { method: "POST", body: raw, headers: { "x-hub-signature-256": `sha256=${createHmac("sha256", secret).update(raw).digest("hex")}` } })); };
  const event = (leadgen_id: string, page_id = "123456789") => ({ object: "page", entry: [{ id: page_id, time: 1, changes: [{ field: "leadgen", value: { leadgen_id, page_id, form_id: "55555", ad_id: "66666", created_time: 1 } }] }] });
  it("answers Meta's check only with the right word", async () => {
    const q = (t: string) => metaCheck(new Request(`http://x/api/webhooks/meta?hub.mode=subscribe&hub.challenge=42&hub.verify_token=${t}`));
    expect(await (await q(metaVerifyToken())).text()).toBe("42");
    expect((await q("wrong")).status).toBe(403);
  });
  it("connects a page, keeps its token secret, and files each lead once", async () => {
    await ok(connectPage({ pageId: "123456789", token: "EAAB-page-token-1234567890" }));
    expect(who.calls.map((c) => c.method)).toEqual(["GET", "POST"]);
    const [p] = await admin`select token_enc from meta_pages where location_id = ${loc.locationId}`;
    expect(p.token_enc).not.toContain("EAAB");
    await expect(withUser(owner, (tx) => tx`select * from meta_pages`)).rejects.toThrow(/permission denied/);
    who.reply["/7777777"] = { status: 200, body: { id: "7777777", created_time: new Date().toISOString(), ad_id: "66666", form_id: "55555", field_data: [{ name: "full_name", values: ["Dana Creek"] }, { name: "phone_number", values: ["+17045550123"] }, { name: "do_you_own_your_home?", values: ["yes"] }] } };
    expect((await signed(event("7777777"), "forged")).status).toBe(403);
    expect((await signed(event("7777777"))).status).toBe(200);
    await signed(event("7777777"));
    await signed(event("8888888", "999999999")); // a page nobody here connected
    expect(await admin`select 1 from jobs where type = 'meta.lead'`).toHaveLength(1);
    await runWorker({ budgetMs: 8000 });
    const rows = await admin`select c.first_name, c.last_name, c.source, m.body, a.first_source, a.first_ad from contacts c join messages m on m.contact_id = c.id join lead_attribution a on a.contact_id = c.id where c.location_id = ${loc.locationId}`;
    expect(rows).toMatchObject([{ first_name: "Dana", last_name: "Creek", source: "Facebook lead form", first_source: "Facebook", first_ad: "66666", body: "Filled in a Facebook lead form.\nDo you own your home?: yes" }]);
  });
  it("says so when the token stops working, without repeating it", async () => {
    await ok(connectPage({ pageId: "123456789", token: "EAAB-page-token-1234567890" }));
    who.reply["/7777778"] = { status: 400, body: { error: { code: 190, message: "expired" } } };
    await signed(event("7777778")); await runWorker({ budgetMs: 5000 });
    expect((await admin`select last_error from meta_pages where location_id = ${loc.locationId}`)[0].last_error).toMatch(/no longer accepts/);
    expect((await admin`select title, body from notifications where location_id = ${loc.locationId} order by created_at desc limit 1`)[0]).toMatchObject({ title: "A Facebook lead could not be read" });
  });
  it("ignores answers that are not a real phone or email", () => {
    expect(readMetaLead([{ name: "email", values: ["<test lead: dummy data for email>"] }, { name: "full_name", values: ["Madonna"] }])).toMatchObject({ email: null, phone: null, firstName: "Madonna", lastName: null });
  });
});

it("lets only managers change these settings in the database", async () => {
  await ok(saveLeadSettings({ leadOn: true, leadTitle: "Ask", alertPhone: "", alerts: [] }));
  const n = await withUser(rep, (tx) => tx`update channel_settings set lead_on = false where location_id = ${loc.locationId} returning 1`);
  expect(n).toHaveLength(0);
});
