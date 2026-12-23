import { createServer, type Server } from "node:http";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/server", async (orig) => ({ ...(await orig<typeof import("next/server")>()), after: vi.fn() }));

// A stand-in for Twilio and Resend. Set before anything reads the environment.
const PORT = 4611;
const sent = vi.hoisted(() => {
  Object.assign(process.env, { TWILIO_ACCOUNT_SID: "ACtest", TWILIO_AUTH_TOKEN: "tok", TWILIO_API_BASE: "http://127.0.0.1:4611", RESEND_API_KEY: "re_test", RESEND_API_BASE: "http://127.0.0.1:4611" });
  return { calls: [] as { url: string; body: string; headers: Record<string, unknown> }[], reply: null as null | { status: number; body: object } };
});

import { withUser } from "@/lib/db";
import { sendMessage } from "@/lib/ghl/sync";
import { upsertContact } from "@/lib/ghl/store";
import { withSystem } from "@/lib/db";
import { bookingPage, bookOnline, cancelVisit, openVisit } from "@/lib/own/booking";
import { runFollowups } from "@/lib/own/followups";
import { unsubscribe } from "@/lib/own/contacts";
import { unsubscribeToken } from "@/lib/own/unsubscribe";
import { newToken } from "@/lib/backoffice/flow";
import { twilioSignature } from "@/lib/messaging/twilio";
import { POST as smsHook } from "@/app/api/webhooks/twilio/sms/route";
import { POST as voiceHook } from "@/app/api/webhooks/twilio/voice/route";
import { POST as acceptHook } from "@/app/api/webhooks/twilio/voice/accept/route";
import { POST as doneHook } from "@/app/api/webhooks/twilio/voice/done/route";
import { POST as endHook } from "@/app/api/webhooks/twilio/call-status/route";
import { POST as statusHook } from "@/app/api/webhooks/twilio/status/route";
import { admin, makeLocation, makeUser } from "../support/db";

const OURS = "+17045550100", CELL = "+18035550111";
let loc: { orgId: string; locationId: string }, rep: string, server: Server;
const NOON = new Date(); NOON.setUTCHours(17, 0, 0, 0); // midday in Charlotte all year
const ago = (hours: number) => new Date(NOON.getTime() - hours * 3600_000);
const phone = () => `+1704${Math.floor(2e6 + Math.random() * 7e6)}`;
const settings = (v: Record<string, unknown>) => admin`insert into channel_settings ${admin({ location_id: loc.locationId, ...v })} on conflict (location_id) do update set ${admin(v)}`;
const plans = (...on: string[]) => admin.json(Object.fromEntries(on.map((k) => [k, { on: true, since: ago(24 * 60).toISOString() }])));
async function contact(o: Record<string, unknown> = {}) {
  const [c] = await admin<{ id: string; phone: string }[]>`insert into contacts ${admin({ organization_id: loc.orgId, location_id: loc.locationId, first_name: "Pat", phone: phone(), ghl_created_at: ago(1), sync_state: "local_only", ...o })} returning id, phone`;
  return c;
}
const texts = (c: string) => admin<{ body: string; status: string; channel: string }[]>`select body, status, channel from messages where contact_id = ${c} and direction = 'outbound' order by sent_at`;
let sid = 0;
const call = (path: string, p: Record<string, string>, good = true) => {
  const url = `http://localhost:3000/api/webhooks/twilio/${path}`;
  return new Request(url, { method: "POST", body: new URLSearchParams(p), headers: { "x-twilio-signature": good ? twilioSignature(url, p, "tok") : "bad" } });
};

beforeAll(async () => {
  loc = await makeLocation("Own channels");
  rep = await makeUser("own-rep@test.local", loc.orgId, loc.locationId, "sales_rep");
  server = createServer((req, res) => {
    let body = "";
    req.on("data", (d) => (body += d)).on("end", () => {
      sent.calls.push({ url: req.url!, body, headers: req.headers });
      const r = sent.reply ?? { status: 200, body: { sid: `SM${++sid}`, id: `em${++sid}` } };
      res.writeHead(r.status, { "Content-Type": "application/json" }).end(JSON.stringify(r.body));
    });
  }).listen(PORT);
});
beforeEach(async () => {
  for (const t of ["channel_settings", "appointments", "contacts", "back_office_settings"]) await admin`delete from ${admin(t)} where location_id = ${loc.locationId}`;
  sent.calls.length = 0; sent.reply = null;
});
afterAll(async () => { server.close(); await admin.end(); });

describe("online booking", () => {
  const person = { firstName: "Sam", lastName: "Lee", email: "sam@example.com", address: "1 Main St", city: "Charlotte", postalCode: "28202", concerns: "Smells like eggs", smsConsent: true, consentText: "Text me", ip: null };
  const all = Object.fromEntries([0, 1, 2, 3, 4, 5, 6].map((d) => [d, ["08:00", "17:00"]]));
  it("is closed until it is switched on", async () => {
    await settings({ booking_slug: "own-test" });
    expect(await bookingPage("own-test")).toBeNull();
    await expect(bookOnline({ ...person, slug: "own-test", phone: phone(), startsAt: new Date() })).rejects.toThrow(/not available/);
  });
  it("books an open time once, records consent, and frees the time when cancelled", async () => {
    await settings({ booking_slug: "own-test", booking_on: true, booking_hours: admin.json(all) });
    const slot = (await bookingPage("own-test"))!.days[1].times[4];
    const tries = await Promise.allSettled([phone(), phone()].map((p, i) => bookOnline({ ...person, email: `s${i}@example.com`, slug: "own-test", phone: p, startsAt: new Date(slot) })));
    const ok = tries.filter((t) => t.status === "fulfilled");
    expect(ok).toHaveLength(1);
    expect((tries.find((t) => t.status === "rejected") as PromiseRejectedResult).reason.message).toMatch(/just taken/);
    const { token } = (ok[0] as PromiseFulfilledResult<{ token: string }>).value;
    const [a] = await admin`select a.status, a.kind, a.source, r.status as consent from appointments a join consent_records r on r.contact_id = a.contact_id where a.public_token = ${token}`;
    expect(a).toMatchObject({ status: "booked", kind: "water_test", source: "steady_os", consent: "granted" });
    expect((await bookingPage("own-test"))!.days.flatMap((d) => d.times)).not.toContain(slot);
    await cancelVisit(token);
    expect((await openVisit(token))!.status).toBe("cancelled");
    expect((await bookingPage("own-test"))!.days.flatMap((d) => d.times)).toContain(slot);
    await expect(cancelVisit(token)).rejects.toThrow();
  });
  it("never changes an existing customer's details or undoes an opt-out", async () => {
    await settings({ booking_slug: "own-test", booking_on: true, booking_hours: admin.json(all) });
    const c = await contact({ dnd: true, opted_out_at: new Date() });
    await admin`insert into consent_records (contact_id, location_id, channel, status, method) values (${c.id}, ${loc.locationId}, 'all', 'revoked', 'stop_keyword')`;
    await bookOnline({ ...person, slug: "own-test", phone: c.phone, startsAt: new Date((await bookingPage("own-test"))!.days[1].times[0]) });
    const [r] = await admin`select first_name, dnd, email from contacts where id = ${c.id}`;
    expect(r).toMatchObject({ first_name: "Pat", dnd: true, email: null });
    expect(await admin`select 1 from consent_records where contact_id = ${c.id}`).toHaveLength(1);
  });
});

describe("follow-up schedules", () => {
  it("does nothing while off, and leaves leads from before it was turned on alone", async () => {
    const c = await contact();
    await settings({ followup_mode: "off", followups: plans("new_lead") });
    expect(await runFollowups(loc.locationId, NOON)).toBe(0);
    await settings({ followup_mode: "auto", followups: admin.json({ new_lead: { on: true, since: NOON.toISOString() } }) });
    expect(await runFollowups(loc.locationId, NOON)).toBe(0);
    expect(await texts(c.id)).toHaveLength(0);
  });
  it("texts a new lead once, even when two runs overlap", async () => {
    await settings({ followup_mode: "auto", followups: plans("new_lead") });
    const c = await contact();
    await Promise.all([runFollowups(loc.locationId, NOON), runFollowups(loc.locationId, NOON)]);
    const t = await texts(c.id);
    expect(t).toHaveLength(1);
    expect(t[0].body).toMatch(/^Hi Pat, this is Steady Water Co\. Thanks/);
  });
  it.each(["reply", "visit", "reached", "opt-out", "customer"])("stops after: %s", async (why) => {
    await settings({ followup_mode: "auto", followups: plans("new_lead") });
    const c = await contact({ dnd: why === "opt-out", lifecycle: why === "customer" ? "customer" : "lead" });
    if (why === "reply") {
      const [v] = await admin`insert into conversations (location_id, contact_id) values (${loc.locationId}, ${c.id}) returning id`;
      await admin`insert into messages (location_id, conversation_id, contact_id, channel, direction, body, sent_at) values (${loc.locationId}, ${v.id}, ${c.id}, 'sms', 'inbound', 'hi', ${ago(0.5)})`;
    }
    if (why === "visit") await admin`insert into appointments (location_id, contact_id, starts_at) values (${loc.locationId}, ${c.id}, ${ago(-48)})`;
    if (why === "reached") await admin`insert into contact_attempts (location_id, contact_id, outcome) values (${loc.locationId}, ${c.id}, 'reached')`;
    await runFollowups(loc.locationId, NOON);
    expect(await texts(c.id)).toHaveLength(0);
  });
  it("waits out quiet hours", async () => {
    await settings({ followup_mode: "auto", followups: plans("new_lead") });
    const c = await contact();
    const night = new Date(NOON.getTime() + 11 * 3600_000);
    expect(await runFollowups(loc.locationId, night)).toBe(0);
    expect(await texts(c.id)).toHaveLength(0);
  });
  it("asks first in approval mode", async () => {
    await settings({ followup_mode: "approve", followups: plans("new_lead") });
    const c = await contact();
    expect(await runFollowups(loc.locationId, NOON)).toBe(1);
    expect(await texts(c.id)).toHaveLength(0);
    expect(await admin`select 1 from approvals where contact_id = ${c.id} and status = 'pending'`).toHaveLength(1);
  });
  it("confirms a water test, and again when it moves; emails people who did not agree to texts", async () => {
    await settings({ followup_mode: "auto", followups: plans("water_test") });
    const c = await contact({ email: "pat@example.com" });
    await admin`insert into consent_records (contact_id, location_id, channel, status, method) values (${c.id}, ${loc.locationId}, 'sms', 'unknown', 'form')`;
    const [a] = await admin`insert into appointments (location_id, contact_id, kind, starts_at, created_at) values (${loc.locationId}, ${c.id}, 'water_test', ${ago(-72)}, ${ago(1)}) returning id`;
    await runFollowups(loc.locationId, NOON);
    await runFollowups(loc.locationId, NOON);
    expect((await texts(c.id)).map((t) => t.channel)).toEqual(["email"]);
    await admin`update appointments set starts_at = ${ago(-96)} where id = ${a.id}`;
    await runFollowups(loc.locationId, NOON);
    expect(await texts(c.id)).toHaveLength(2);
    await admin`update appointments set status = 'cancelled', starts_at = ${ago(-120)} where id = ${a.id}`;
    await runFollowups(loc.locationId, NOON);
    expect(await texts(c.id)).toHaveLength(2);
  });
  it("sends the estimate link on day 1", async () => {
    await settings({ followup_mode: "auto", followups: plans("quote") });
    const c = await contact({ ghl_created_at: ago(24 * 40) });
    const token = newToken();
    await admin`insert into estimates (location_id, number, contact_id, title, options, total, status, public_token, sent_at) values (${loc.locationId}, 9001, ${c.id}, 'Softener', '[]', 1, 'sent', ${token}, ${ago(25)})`;
    await runFollowups(loc.locationId, NOON);
    expect((await texts(c.id))[0].body).toContain(`/e/${token}`);
  });
});

describe("sending through our own accounts", () => {
  async function queued(channel: "sms" | "email", o: Record<string, unknown> = {}) {
    const c = await contact({ email: "pat@example.com", ...o });
    const [v] = await admin`insert into conversations (location_id, contact_id) values (${loc.locationId}, ${c.id}) returning id`;
    const [m] = await admin<{ id: string }[]>`insert into messages (location_id, conversation_id, contact_id, channel, direction, body, status, sent_at) values (${loc.locationId}, ${v.id}, ${c.id}, ${channel}, 'outbound', 'Hello', 'pending', now()) returning id`;
    return { c, m: m.id, status: async () => (await admin`select status, provider, provider_id from messages where id = ${m.id}`)[0] };
  }
  it("texts from the location's number, once, and tracks delivery", async () => {
    await settings({ sms_via: "twilio", phone_number: OURS });
    const q = await queued("sms");
    await sendMessage(q.m); await sendMessage(q.m);
    expect(sent.calls).toHaveLength(1);
    expect(Object.fromEntries(new URLSearchParams(sent.calls[0].body))).toMatchObject({ From: OURS, To: q.c.phone, Body: "Hello" });
    const id = (await q.status()).provider_id;
    await statusHook(call("status", { MessageSid: id, MessageStatus: "delivered" }));
    await statusHook(call("status", { MessageSid: id, MessageStatus: "sent" }));
    expect(await q.status()).toMatchObject({ status: "delivered", provider: "twilio" });
  });
  it("records a carrier opt-out, and never repeats an unclear send", async () => {
    await settings({ sms_via: "twilio", phone_number: OURS });
    const a = await queued("sms");
    sent.reply = { status: 400, body: { code: 21610, message: "opted out" } };
    await sendMessage(a.m);
    expect(await a.status()).toMatchObject({ status: "blocked_dnd" });
    expect((await admin`select dnd from contacts where id = ${a.c.id}`)[0].dnd).toBe(true);
    const b = await queued("sms");
    sent.reply = { status: 503, body: {} };
    await expect(sendMessage(b.m)).rejects.toMatchObject({ retryable: false });
    expect(await b.status()).toMatchObject({ status: "unconfirmed" });
  });
  it("emails with the mailing address and a working unsubscribe link", async () => {
    await settings({ email_via: "resend", email_from: "Co <hi@example.com>", mailing_address: "PO Box 1" });
    const a = await queued("email");
    await sendMessage(a.m);
    const body = JSON.parse(sent.calls[0].body);
    expect(body.text).toMatch(/PO Box 1[\s\S]*\/u\//);
    expect(sent.calls[0].headers["idempotency-key"]).toBe(`message-${a.m}`);
    expect(await unsubscribe(unsubscribeToken(a.c.id))).toBe(true);
    const [m] = await admin<{ id: string }[]>`insert into messages (location_id, conversation_id, contact_id, channel, direction, body, status, sent_at) select location_id, conversation_id, contact_id, 'email', 'outbound', 'Again', 'pending', now() from messages where id = ${a.m} returning id`;
    await sendMessage(m.id);
    expect(sent.calls).toHaveLength(1);
  });
});

describe("texts and calls coming in", () => {
  const msg = (from: string, Body: string) => ({ From: from, To: OURS, Body, MessageSid: `IN${++sid}`, NumMedia: "0" });
  beforeEach(() => settings({ sms_via: "twilio", phone_number: OURS, forward_to: CELL, missed_call_text: "Sorry we missed you, {first_name}! {company}" }));

  it("refuses anything Twilio did not sign", async () => {
    expect((await smsHook(call("sms", msg(phone(), "hi"), false))).status).toBe(403);
    expect(await admin`select 1 from contacts where location_id = ${loc.locationId}`).toHaveLength(0);
  });
  it("stores a text once and makes a lead for a new number", async () => {
    const m = msg(phone(), "Do you do wells?");
    await smsHook(call("sms", m)); await smsHook(call("sms", m));
    expect(await admin`select body from messages where location_id = ${loc.locationId} and direction = 'inbound'`).toEqual([{ body: "Do you do wells?" }]);
    expect(await admin`select 1 from contacts where phone = ${m.From}`).toHaveLength(1);
  });
  it("STOP holds through a GoHighLevel sync, and START undoes it", async () => {
    const c = await contact({ ghl_id: `g${Math.random()}` });
    await smsHook(call("sms", msg(c.phone, " Stop ")));
    const [{ ghl_id }] = await admin`select ghl_id from contacts where id = ${c.id}`;
    await withSystem((tx) => upsertContact(tx, { id: loc.locationId, organization_id: loc.orgId }, {
      ghl_id, first_name: "Pat", last_name: null, email: null, phone: c.phone, address1: null, city: null, state: null, postal_code: null, source: null, tags: [], dnd: false, dnd_settings: null, assigned_ghl_user_id: null, custom_fields: null, ghl_created_at: null, ghl_updated_at: new Date(), raw: {},
    } as never, null));
    const state = async () => (await admin`select dnd, (select status from consent_records where contact_id = ${c.id} order by recorded_at desc, id desc limit 1) as consent from contacts where id = ${c.id}`)[0];
    expect(await state()).toEqual({ dnd: true, consent: "revoked" });
    await smsHook(call("sms", msg(c.phone, "START")));
    expect(await state()).toEqual({ dnd: false, consent: "granted" });
  });
  it("a missed call goes on record with one text back a day", async () => {
    const from = phone();
    for (const CallSid of ["CA1", "CA2"]) {
      const xml = await (await voiceHook(call("voice", { From: from, To: OURS, CallSid }))).text();
      expect(xml).toContain(CELL);
      await doneHook(call("voice/done", { From: from, To: OURS, CallSid, DialCallStatus: "completed", DialBridged: "false" }));
      await endHook(call("call-status", { From: from, To: OURS, CallSid, CallStatus: "completed" }));
    }
    const [c] = await admin<{ id: string }[]>`select id from contacts where phone = ${from}`;
    expect((await admin`select status from messages where contact_id = ${c.id} and channel = 'call'`).map((r) => r.status)).toEqual(["missed", "missed"]);
    expect((await texts(c.id)).map((t) => t.body)).toEqual(["Sorry we missed you, there! Steady Water Co."]);
  });
  it("an answered call is never treated as missed, whatever order the reports arrive in", async () => {
    const from = phone();
    await voiceHook(call("voice", { From: from, To: OURS, CallSid: "CA3" }));
    expect(await (await acceptHook(call("voice/accept", { From: from, To: CELL, CallSid: "CH3", ParentCallSid: "CA3", Digits: "1" }))).text()).not.toContain("Hangup");
    await endHook(call("call-status", { From: from, To: OURS, CallSid: "CA3", CallStatus: "completed" }));
    await doneHook(call("voice/done", { From: from, To: OURS, CallSid: "CA3", DialCallStatus: "completed", DialBridged: "true", DialCallDuration: "95" }));
    const [m] = await admin`select m.status, m.call_duration_seconds, m.contact_id from messages m join contacts c on c.id = m.contact_id where c.phone = ${from}`;
    expect(m).toMatchObject({ status: "completed", call_duration_seconds: 95 });
    expect(await texts(m.contact_id)).toHaveLength(0);
  });
  it("numbers we don't own are refused", async () => {
    expect(await (await voiceHook(call("voice", { From: phone(), To: "+17045559999", CallSid: "CA4" }))).text()).toContain("<Reject/>");
  });
});

it("a sales rep can't change these settings", async () => {
  await settings({ booking_on: false });
  const n = await withUser(rep, (tx) => tx`update channel_settings set booking_on = true where location_id = ${loc.locationId} returning 1`);
  expect(n).toHaveLength(0);
});
