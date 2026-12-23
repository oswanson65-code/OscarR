import { describe, expect, it } from "vitest";
import { PLAYBOOKS, PLAYBOOK_BY_ID, suggestPlaybook, workflowUrl } from "@/lib/workflows/playbooks";
import { canEnroll, stopReason, type EnrollFacts } from "@/lib/workflows/rules";
import { mergeConfig } from "@/lib/automations/templates";
import { STEADY } from "../support/db";

describe("workflow to playbook suggestions", () => {
  // Real workflow names from the Steady Water Co. GoHighLevel account (December 2026).
  const cases: [string, string][] = [
    ["1. New Lead Nurture (Fast 5) - Claim Offer", "new_lead"],
    ["1.01 New Inbound FACEBOOK/TIKTOK Lead --> Follow-up To Schedule Call", "new_lead"],
    ["1.01 New Inbound WEBSITE CONTACT US Lead --> Follow-up To Schedule Call", "new_lead"],
    ["2. Appointment Confirmation + Reminders", "appointment_reminders"],
    ["2.01 INTRO CALL NO SCHED New Call / Appt Confirmation & Reminders", "appointment_reminders"],
    ["2.02 Result Form Submitted - Update Opportunity NO SHOW", "test_result"],
    ["2.03 CONSULT CANCELLED Cancelled Or No Show --> Let's Reschedule", "no_show"],
    ["3. Appt No Show", "no_show"],
    ["3.02 Stale Lead 90 Days - Try To Get Response", "stale_lead"],
    ["3.04 Follow-Up Date Reminders", "follow_up_date"],
    ["3.05 Contact Replied Alert SMS", "reply_alerts"],
    ["3.06 Database Reactivation Campaign", "reactivation"],
    ["4. New Sale - Send Review Request", "review_request"],
    ["4.01 List Clean Up Check/Update Info (Name, Email, Phone is Present)", "list_hygiene"],
    ["4.02 CUSTOMER STOP Unsubscribe/Bounced/Complained --> Set Channel DNDs", "opt_out"],
    ["4.03 Reengaged --> Resubscribe", "opt_out"],
    ["5. Long-Term Nurture", "long_term_nurture"],
    ["7.01 YEAR 1 January Nurture Automation", "long_term_nurture"],
    ["5.02 When An Invoice Is Paid", "invoice"],
    ["6.02 Review Survey Submitted --> Google Review --> Referrals 4-5 STAR", "review_request"],
    ["6.04 Referral Successfully Converted", "referral"],
    ["8.01 Birthday", "seasonal"],
    ["Job Booked - Customer Intro & Installer Alert", "job_booked"],
    ["Meta -> Qualified Lead", "qualified_lead_signal"],
    ["Sales | Missed Inbound Call Alert", "missed_call"],
    ["Sales | Inbound Text Alert", "reply_alerts"],
    ["Sales | Quoted Tag Handoff", "estimate_follow_up"],
    ["Sales | Stop Quote Follow-Up on Won or Lost", "stop_on_close"],
  ];
  it.each(cases)("%s -> %s", (name, want) => expect(suggestPlaybook(name)).toBe(want));
  it("leaves unrecognised names unmapped", () => expect(suggestPlaybook("Untitled workflow")).toBeNull());
  it("every playbook has a unique id and every overlap points at a real follow-up rule", () => {
    expect(new Set(PLAYBOOKS.map((p) => p.id)).size).toBe(PLAYBOOKS.length);
    for (const p of PLAYBOOKS) if (p.overlaps) expect(() => mergeConfig(p.overlaps!, {}, STEADY)).not.toThrow();
  });
  it("links to the workflow builder", () => {
    expect(workflowUrl("loc1", "wf1")).toBe("https://app.gohighlevel.com/v2/location/loc1/automation/workflow/wf1");
    expect(workflowUrl(null, "wf1")).toBeNull();
  });
});

describe("enrollment guardrails", () => {
  const base: EnrollFacts = {
    contact: { ghlId: "c1", dnd: false, consent: {}, hasClosedDeal: false },
    workflow: { name: "Quoted Tag Handoff", status: "published", removed: false },
    playbook: "estimate_follow_up",
    activeInWorkflow: false,
    daysSinceLastInWorkflow: null,
    activeSamePlaybook: null,
  };
  const why = (f: Omit<Partial<EnrollFacts>, "contact"> & { contact?: Partial<EnrollFacts["contact"]> }) => {
    const r = canEnroll({ ...base, ...f, contact: { ...base.contact, ...f.contact } });
    return r.ok ? "ok" : r.reason;
  };

  it("allows a clean case", () => expect(why({})).toBe("ok"));
  it("refuses drafts, deleted workflows and trigger-only playbooks", () => {
    expect(why({ workflow: { ...base.workflow, status: "draft" } })).toMatch(/draft .*would not run/);
    expect(why({ workflow: { ...base.workflow, removed: true } })).toMatch(/no longer exists/);
    expect(why({ playbook: "missed_call" })).toMatch(/own GoHighLevel trigger/);
  });
  it("refuses opted-out, revoked and unsynced contacts", () => {
    expect(why({ contact: { dnd: true } })).toMatch(/opted out/);
    expect(why({ contact: { consent: { all: "revoked" } } })).toMatch(/revoked consent/);
    expect(why({ contact: { consent: { sms: "revoked", email: "revoked" } } })).toMatch(/revoked consent/);
    expect(why({ contact: { consent: { sms: "revoked" } } })).toBe("ok"); // email still allowed
    expect(why({ contact: { ghlId: null } })).toMatch(/not in GoHighLevel/);
  });
  it("refuses duplicates: same workflow, a recent repeat, or another workflow for the same job", () => {
    expect(why({ activeInWorkflow: true })).toMatch(/Already in/);
    expect(why({ daysSinceLastInWorkflow: 3 })).toMatch(/last 30 days/);
    expect(why({ daysSinceLastInWorkflow: 45 })).toBe("ok");
    expect(why({ activeSamePlaybook: "Sales | Auto Tag Quoted from Stage" })).toMatch(/same job/);
  });
  it("refuses sales sequences once the deal is closed, but not after-sale ones", () => {
    expect(why({ contact: { hasClosedDeal: true } })).toMatch(/won or lost/);
    expect(why({ contact: { hasClosedDeal: true }, playbook: "review_request" })).toBe("ok");
  });

  it("stops enrollments on opt-out, revoked consent, or a deal closed after enrollment", () => {
    const at = new Date("2026-12-10T12:00:00Z");
    const c = { dnd: false, consentRevoked: false, closedAt: null };
    expect(stopReason({ playbook: "estimate_follow_up", enrolledAt: at }, c)).toBeNull();
    expect(stopReason({ playbook: "review_request", enrolledAt: at }, { ...c, dnd: true })).toMatch(/opted out/);
    expect(stopReason({ playbook: "long_term_nurture", enrolledAt: at }, { ...c, consentRevoked: true })).toMatch(/consent/);
    expect(stopReason({ playbook: "estimate_follow_up", enrolledAt: at }, { ...c, closedAt: new Date("2026-12-12T00:00:00Z") })).toMatch(/won or lost/);
    // A deal closed before the enrollment (for example a review request after a sale) does not stop it.
    expect(stopReason({ playbook: "estimate_follow_up", enrolledAt: at }, { ...c, closedAt: new Date("2026-12-01T00:00:00Z") })).toBeNull();
    expect(stopReason({ playbook: "review_request", enrolledAt: at }, { ...c, closedAt: new Date("2026-12-12T00:00:00Z") })).toBeNull();
    expect(PLAYBOOK_BY_ID.review_request.stopOnClose).toBe(false);
  });
});

describe("automation config", () => {
  it("defaults to messages and only accepts a valid workflow id", () => {
    expect(mergeConfig("estimate", {}, STEADY)).toMatchObject({ action: "message", workflowId: null });
    expect(mergeConfig("estimate", { action: "ghl_workflow", workflowId: "not-a-uuid" }, STEADY)).toMatchObject({ action: "ghl_workflow", workflowId: null });
    const id = "6b243124-e6a7-4b9f-8355-d74b00000000";
    expect(mergeConfig("estimate", { action: "ghl_workflow", workflowId: id }, STEADY).workflowId).toBe(id);
  });
});
