import { describe, expect, it } from "vitest";
import { dueStep, dueVisitStep, followupConfig, STEP_DAYS } from "@/lib/own/schedules";
import { DEFAULT_HOURS, localToUtc, openSlots, type SlotRules } from "@/lib/own/slots";
import { readUnsubscribeToken, unsubscribeToken } from "@/lib/own/unsubscribe";
import { twilioSignature } from "@/lib/messaging/twilio";
import { STEADY } from "../support/db";

const tz = "America/New_York";
const rules: SlotRules = { timezone: tz, hours: DEFAULT_HOURS, minutes: 60, gapMinutes: 30, leadHours: 4, daysAhead: 7 };
const h = (n: number) => n * 3600_000;

describe("open booking times", () => {
  const wed = new Date("2027-03-10T13:00:00Z"); // Wednesday 8 AM in Charlotte
  it("respects notice, hours and closed days", () => {
    const days = openSlots(rules, [], wed);
    expect(days[0]).toMatchObject({ day: "2027-03-10" });
    expect(days[0].times[0]).toBe("2027-03-10T17:00:00.000Z"); // noon, 4 hours on
    expect(days[0].times.at(-1)).toBe("2027-03-10T21:00:00.000Z"); // 4 PM, done by 5
    expect(days.map((d) => d.day)).not.toContain("2027-03-13"); // Saturday
    expect(openSlots({ ...rules, daysOff: ["2027-03-11"] }, [], wed).map((d) => d.day)).not.toContain("2027-03-11");
  });
  it("keeps opening at 8 AM local after the clocks change", () => {
    const monday = openSlots(rules, [], wed).find((d) => d.day === "2027-03-15")!; // clocks change on the 14th
    expect(monday.times[0]).toBe("2027-03-15T12:00:00.000Z");
    expect(localToUtc("2027-11-08", 480, tz).toISOString()).toBe("2027-11-08T13:00:00.000Z");
  });
  it("leaves travel time on both sides of a booking", () => {
    const busy = [{ start: new Date("2027-03-11T17:00:00Z"), end: new Date("2027-03-11T18:00:00Z") }]; // noon to 1
    const local = openSlots(rules, busy, wed).find((d) => d.day === "2027-03-11")!.times.map((t) => t.slice(11, 16));
    expect(local).toContain("15:30"); // 10:30 to 11:30, then 30 minutes
    expect(local).not.toContain("16:00");
    expect(local).not.toContain("18:00");
    expect(local).toContain("18:30");
  });
});

describe("follow-up steps", () => {
  const start = new Date("2027-03-01T15:00:00Z");
  const at = (d: number) => new Date(start.getTime() + h(24 * d));
  const done = (...n: number[]) => (i: number) => n.includes(i);
  it("walks the days in order and sends each once", () => {
    expect(dueStep(STEP_DAYS.new_lead, start, at(0.01), done())).toEqual({ step: 0, missed: [] });
    expect(dueStep(STEP_DAYS.new_lead, start, at(0.9), done(0))).toBeNull();
    expect(dueStep(STEP_DAYS.new_lead, start, at(3), done(0, 1))).toEqual({ step: 2, missed: [] });
  });
  it("never sends a burst after an outage", () => {
    expect(dueStep(STEP_DAYS.new_lead, start, at(3.5), done(0))).toEqual({ step: 2, missed: [1] });
    expect(dueStep(STEP_DAYS.new_lead, start, at(6), done(0))).toEqual({ step: -1, missed: [1, 2] });
  });
  it("times water test messages, and skips a reminder the confirmation just covered", () => {
    const visit = at(3);
    const before = (hrs: number) => new Date(visit.getTime() - h(hrs));
    expect(dueVisitStep(start, visit, at(0), done())).toBe(0);
    expect(dueVisitStep(start, visit, before(40), done(0))).toBeNull();
    expect(dueVisitStep(start, visit, before(24), done(0))).toBe(1);
    expect(dueVisitStep(start, visit, before(1.5), done(0, 1))).toBe(2);
    expect(dueVisitStep(start, visit, before(0.1), done(0, 1))).toBeNull();
    expect(dueVisitStep(before(20), visit, before(19), done(0))).toBeNull();
    expect(dueVisitStep(before(3), visit, before(1.5), done(0))).toBeNull();
  });
  it("is off unless switched on, and a blank text falls back", () => {
    const c = followupConfig({ quote: { on: true, texts: ["", "Mine"] } }, STEADY);
    expect([c.new_lead.on, c.water_test.on, c.quote.on]).toEqual([false, false, true]);
    expect(c.quote.texts[0]).toMatch(/estimate/);
    expect(c.quote.texts[1]).toBe("Mine");
  });
});

it("unsubscribe links can't be altered", () => {
  const id = "0b9f3c1e-7a52-4d0c-9d58-1f2e3a4b5c6d";
  const t = unsubscribeToken(id);
  expect(readUnsubscribeToken(t)).toBe(id);
  expect(readUnsubscribeToken((t[0] === "A" ? "B" : "A") + t.slice(1))).toBeNull();
  expect(readUnsubscribeToken("nope")).toBeNull();
});

it("matches the signature example in Twilio's documentation", () => {
  expect(twilioSignature("https://example.com/myapp.php?foo=1&bar=2", { CallSid: "CA1234567890ABCDE", Caller: "+14158675310", Digits: "1234", From: "+14158675310", To: "+18005551212" }, "12345")).toBe("L/OH5YylLD5NRKLltdqwSvS0BnU=");
});
