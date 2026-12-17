import { describe, expect, it } from "vitest";
import { hasIntent, isComplaint, scoreTask } from "@/lib/actions/scoring";

const now = new Date("2026-12-17T15:00:00Z");
const mins = (m: number) => new Date(now.getTime() + m * 60_000);

describe("action priority scoring", () => {
  it("starts from the task kind's base score and explains it", () => {
    const r = scoreTask({ kind: "appointment_today", dueAt: null, now });
    expect(r.score).toBe(30);
    expect(r.reasons[0]).toMatch(/Appointment today/);
  });

  it("adds one point per 15 minutes overdue, capped at 20", () => {
    expect(scoreTask({ kind: "new_lead", dueAt: mins(-45), now }).score).toBe(65 + 3);
    expect(scoreTask({ kind: "new_lead", dueAt: mins(-60 * 24), now }).score).toBe(65 + 20);
  });

  it("adds 10 when due within two hours", () => {
    expect(scoreTask({ kind: "unconfirmed_appointment", dueAt: mins(90), now }).score).toBe(60);
    expect(scoreTask({ kind: "unconfirmed_appointment", dueAt: mins(300), now }).score).toBe(50);
  });

  it("rewards buying intent, complaints and deal value, and clamps to 100", () => {
    expect(scoreTask({ kind: "unanswered_message", dueAt: null, now, text: "How much for a softener install?" }).score).toBe(70);
    expect(scoreTask({ kind: "unanswered_message", dueAt: null, now, text: "This is unacceptable, still leaking" }).score).toBeGreaterThanOrEqual(75);
    expect(scoreTask({ kind: "estimate_follow_up", dueAt: null, now, potentialValue: 5400 }).score).toBe(45);
    expect(scoreTask({ kind: "missed_call", dueAt: mins(-6000), now, text: "price quote please", potentialValue: 50_000 }).score).toBe(100);
  });

  it("detects intent and complaints conservatively", () => {
    expect(hasIntent("Can you come out Saturday to schedule?")).toBe(true);
    expect(hasIntent("thanks!")).toBe(false);
    expect(isComplaint("thanks!")).toBe(false);
  });
});
