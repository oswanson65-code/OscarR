import { describe, expect, it } from "vitest";
import { scoreLead, sanitizeWeights, scoreBand, type ScoreSignals } from "@/lib/scoring/lead-score";
import { canMessage, fillTemplate, inQuietHours, nextSendTime, pickChannel, type ContactReach } from "@/lib/followup/compliance";
import { replayable } from "@/lib/ai/chat";
import { TOOLS, toolDefinitions, toolsFor } from "@/lib/ai/tools";
import { ROLE_PERMISSIONS } from "@/lib/auth/permissions";
import { STEADY } from "../support/db";

const blank: ScoreSignals = {
  inboundTexts: [], concerns: null, postalCode: null, serviceZips: [], inboundLast30d: 0, repliedAfterOutreach: false,
  outboundAttemptsNoReply: 0, upcomingAppointment: false, showedAppointment: false, noShowWithoutRebook: false,
  estimateStage: false, lostOpportunity: false, previousCustomer: false, daysSinceLastInbound: null, optedOut: false,
};

describe("lead scoring", () => {
  it("starts at the base score with one explained factor", () => {
    const r = scoreLead(blank);
    expect(r.score).toBe(20);
    expect(r.factors.map((f) => f.id)).toEqual(["base"]);
  });

  it("rewards intent, booked tests and recent replies, and explains each point", () => {
    const r = scoreLead({
      ...blank, inboundTexts: ["How much is a water softener installed?"], postalCode: "28202", serviceZips: ["28202"],
      inboundLast30d: 2, repliedAfterOutreach: true, upcomingAppointment: true, daysSinceLastInbound: 1,
    });
    const ids = r.factors.map((f) => f.id);
    expect(ids).toEqual(expect.arrayContaining(["intent", "service", "in_area", "engaged", "replied", "appointment_upcoming", "recent_2d"]));
    expect(r.score).toBe(Math.min(100, r.factors.reduce((t, f) => t + f.points, 0)));
    expect(r.score).toBeGreaterThanOrEqual(70);
    expect(scoreBand(r.score).label).toBe("Hot");
  });

  it("penalizes opt-outs, lost deals and out-of-area leads, never below 0", () => {
    const r = scoreLead({ ...blank, optedOut: true, lostOpportunity: true, postalCode: "90210", serviceZips: ["28202"], outboundAttemptsNoReply: 4 });
    expect(r.score).toBe(0);
    expect(r.factors.find((f) => f.id === "out_of_area")?.points).toBeLessThan(0);
  });

  it("applies custom weights and ignores unknown or extreme values", () => {
    const w = sanitizeWeights({ base: 30, intent: 999, bogus: 5, replied: "x" });
    expect(w).toEqual({ base: 30, intent: 50 });
    expect(scoreLead(blank, w).score).toBe(30);
    expect(sanitizeWeights(null)).toEqual({});
  });
});

describe("outreach guardrails", () => {
  const now = new Date("2026-12-17T17:00:00Z");
  const reach: ContactReach = { phone: "+17045550100", email: "a@example.com", dnd: false, consent: {}, outboundSinceReply: [] };

  it("blocks opted-out contacts and revoked channels", () => {
    expect(canMessage({ ...reach, dnd: true }, "sms", now).ok).toBe(false);
    expect(canMessage({ ...reach, consent: { sms: "revoked" } }, "sms", now).ok).toBe(false);
    expect(canMessage({ ...reach, consent: { sms: "revoked" } }, "email", now).ok).toBe(true);
    expect(canMessage({ ...reach, consent: { all: "revoked" } }, "email", now).ok).toBe(false);
  });

  it("enforces one message a day and three unanswered a week", () => {
    const h = (n: number) => new Date(now.getTime() - n * 3600_000);
    expect(canMessage({ ...reach, outboundSinceReply: [h(5)] }, "sms", now).ok).toBe(false);
    expect(canMessage({ ...reach, outboundSinceReply: [h(30)] }, "sms", now).ok).toBe(true);
    expect(canMessage({ ...reach, outboundSinceReply: [h(30), h(60), h(100)] }, "sms", now).ok).toBe(false);
  });

  it("falls back to email when texting is not allowed", () => {
    expect(pickChannel({ ...reach, consent: { sms: "revoked" } }, now).channel).toBe("email");
    expect(pickChannel({ ...reach, phone: null }, now).channel).toBe("email");
  });

  it("detects quiet hours across midnight in the location's time zone", () => {
    const tz = "America/New_York";
    expect(inQuietHours(new Date("2026-12-18T02:00:00Z"), tz, "20:00", "08:00")).toBe(true); // 21:00 local
    expect(inQuietHours(new Date("2026-12-17T17:00:00Z"), tz, "20:00", "08:00")).toBe(false); // 12:00 local
    const next = nextSendTime(new Date("2026-12-18T02:00:00Z"), tz, "20:00", "08:00");
    expect(next.toISOString()).toBe("2026-12-18T13:00:00.000Z"); // 08:00 local
    expect(nextSendTime(now, tz, "20:00", "08:00")).toBe(now);
  });

  it("fills templates and tidies missing values", () => {
    expect(fillTemplate("Hi {first_name}, thanks for contacting {company}!", { first_name: "Sam", company: "Steady Water" }))
      .toBe("Hi Sam, thanks for contacting Steady Water!");
    expect(fillTemplate("Hi {first_name}, see you soon.", {})).toBe("Hi, see you soon.");
  });
});

describe("Steady AI plumbing", () => {
  it("keeps only text before a mid-response fallback so the history replays cleanly", () => {
    const content = [
      { type: "text", text: "Looking" },
      { type: "tool_use", id: "t1", name: "x", input: {} },
      { type: "fallback" },
      { type: "text", text: "Done" },
    ] as unknown as Parameters<typeof replayable>[0];
    expect(replayable(content).map((b) => b.type)).toEqual(["text", "fallback", "text"]);
    const plain = [{ type: "text", text: "Hi" }] as unknown as Parameters<typeof replayable>[0];
    expect(replayable(plain)).toBe(plain);
  });

  it("only offers tools the user's role allows", () => {
    const tech = toolsFor(new Set(ROLE_PERMISSIONS.technician));
    const owner = toolsFor(new Set(ROLE_PERMISSIONS.owner));
    expect(owner.length).toBe(TOOLS.length);
    expect(tech.length).toBeLessThan(owner.length);
    expect(tech.some((t) => t.name === "propose_stage_change")).toBe(false);
  });

  it("builds valid tool definitions with object schemas", () => {
    for (const d of toolDefinitions(TOOLS, STEADY)) {
      expect(d.name).toMatch(/^[a-z_]+$/);
      expect(d.description.length).toBeGreaterThan(20);
      expect((d.input_schema as { type: string }).type).toBe("object");
      expect(JSON.stringify(d.input_schema)).not.toContain("$schema");
    }
  });
});
