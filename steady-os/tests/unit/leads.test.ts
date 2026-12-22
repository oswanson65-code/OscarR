import { describe, expect, it } from "vitest";
import { callWindow } from "@/lib/actions/cadence";
import { guessSteadyStage, mainPipelineScore } from "@/lib/ghl/mappers";
import { notLeadReason } from "@/lib/leads/classify";
import { economics, totals } from "@/lib/metrics/profit";
import { mergeSpend } from "@/lib/metrics/sources";

describe("which contacts are leads", () => {
  const base = { name: "Dana Hill", email: "dana@example.com", phone: null, hasDeal: false, hasAppointment: false, isTeam: false };
  it("keeps homeowners, including ones with unusual addresses", () => {
    for (const email of ["dana@example.com", "alerta.gomez@example.com", "bill@example.com", "norman.reply@example.com", null]) {
      expect(notLeadReason({ ...base, email }), String(email)).toBeNull();
    }
  });
  it("sets aside automated senders, teammates and sample contacts", () => {
    for (const email of ["no-reply@example.com", "accounts.noreply@example.com", "billing@example.com", "newsletter@example.com", "mailer-daemon@example.com"]) {
      expect(notLeadReason({ ...base, email }), email).toBe("Automated sender");
    }
    expect(notLeadReason({ ...base, isTeam: true })).toBe("Team member");
    expect(notLeadReason({ ...base, name: "Jane Doe (Example)", hasDeal: true })).toBe("GoHighLevel sample contact");
  });
  it("never sets aside a contact with a phone number, deal or appointment because of the address", () => {
    const auto = { ...base, email: "billing@example.com" };
    expect(notLeadReason({ ...auto, phone: "+17045550100" })).toBeNull();
    expect(notLeadReason({ ...auto, hasDeal: true })).toBeNull();
    expect(notLeadReason({ ...auto, hasAppointment: true })).toBeNull();
  });
});

describe("the two calling windows", () => {
  const tz = "America/New_York";
  it("opens a morning and an afternoon window in the business's time zone", () => {
    const am = callWindow(new Date("2026-12-22T15:30:00Z"), tz)!; // 10:30
    expect(am.key).toBe("2026-12-22:am");
    expect(am.start.toISOString()).toBe("2026-12-22T14:00:00.000Z");
    expect(am.end.toISOString()).toBe("2026-12-22T18:00:00.000Z");
    expect(callWindow(new Date("2026-12-22T18:00:00Z"), tz)!.key).toBe("2026-12-22:pm");
  });
  it("is closed at night and on Sundays", () => {
    expect(callWindow(new Date("2026-12-23T00:00:00Z"), tz)).toBeNull(); // 19:00
    expect(callWindow(new Date("2026-12-22T13:59:59Z"), tz)).toBeNull(); // 08:59
    expect(callWindow(new Date("2026-12-20T16:00:00Z"), tz)).toBeNull(); // Sunday
  });
});

describe("lead source profit", () => {
  const lead = (source: string, campaign: string | null, n: Partial<{ leads: number; booked: number; sold: number; revenue: number }> = {}) =>
    ({ source, campaign, leads: 0, booked: 0, sold: 0, revenue: 0, ...n });

  it("counts what is left after ads and install costs, and shows losses as negative", () => {
    const e = economics({ leads: 20, booked: 10, sold: 2, revenue: 14000, spend: 3000 }, 1900);
    expect(e).toEqual({ costPerLead: 150, costPerTest: 300, cac: 1500, profit: 7200 });
    expect(economics({ leads: 5, booked: 0, sold: 0, revenue: 0, spend: 500 }, 1900)).toEqual({ costPerLead: 100, costPerTest: null, cac: null, profit: -500 });
  });
  it("shows no cost, rather than a free one, when no spend was entered", () => {
    expect(economics({ leads: 5, booked: 2, sold: 1, revenue: 7000, spend: 0 }, null)).toEqual({ costPerLead: null, costPerTest: null, cac: null, profit: 7000 });
  });
  it("matches spend to leads whatever the capitals, and keeps spend that brought no leads", () => {
    const spend = [{ source: "facebook ads", campaign: "Well", amount: 100 }, { source: "Facebook Ads", campaign: "Free Test", amount: 200 }, { source: "Yelp", campaign: "", amount: 50 }];
    const bySource = mergeSpend([lead("Facebook Ads", "", { leads: 4 })], spend, false);
    expect(bySource.map((r) => [r.source, r.leads, r.spend])).toEqual([["Facebook Ads", 4, 300], ["Yelp", 0, 50]]);
    const byCampaign = mergeSpend([lead("Facebook Ads", "Well", { leads: 3 }), lead("Facebook Ads", "", { leads: 1 })], spend, true);
    expect(byCampaign.map((r) => [r.campaign, r.leads, r.spend])).toEqual([["Well", 3, 100], [null, 1, 0], ["Free Test", 0, 200], [null, 0, 50]]);
    expect(totals(byCampaign)).toMatchObject({ leads: 4, spend: 350 });
  });
});

describe("choosing the main pipeline", () => {
  it("prefers the sales pipeline over reactivation and marketing ones with the same steps", () => {
    const sales = ["New lead", "Contacted", "Water test booked", "Quote sent", "Won"];
    expect(mainPipelineScore("Steady Leads", sales)).toBeGreaterThan(mainPipelineScore("Reactivation", sales));
    expect(mainPipelineScore("Steady Leads", sales)).toBeGreaterThan(mainPipelineScore("Service", ["Scheduled", "Done"]));
  });
  it("does not read past customers or cold leads as sales", () => {
    for (const s of ["Past customer", "Cold lead", "Win back"]) expect(guessSteadyStage(s), s).toBe("long_term_nurture");
  });
});
