import { describe, expect, it } from "vitest";
import { guessSteadyStage, mapAppointment, mapContact, mapMessage, mapOpportunity, messageChannel, normalizePhone, opportunityFieldsHash } from "@/lib/ghl/mappers";

describe("GoHighLevel mappers", () => {
  it("normalizes US phone numbers to E.164", () => {
    expect(normalizePhone("(704) 555-0100")).toBe("+17045550100");
    expect(normalizePhone("1-704-555-0100")).toBe("+17045550100");
    expect(normalizePhone("+447700900123")).toBe("+447700900123");
    expect(normalizePhone("")).toBeNull();
  });

  it("maps a contact and lowercases email", () => {
    const c = mapContact({ id: "c1", firstName: "Ana", lastName: "Lee", email: "Ana@Example.COM", phone: "7045550100", dnd: true, tags: ["a"], dateAdded: "2026-12-01T10:00:00Z" });
    expect(c).toMatchObject({ ghl_id: "c1", first_name: "Ana", email: "ana@example.com", phone: "+17045550100", dnd: true, tags: ["a"] });
    expect(c.ghl_created_at?.toISOString()).toBe("2026-12-01T10:00:00.000Z");
  });

  it("maps opportunities and rejects unknown statuses", () => {
    expect(mapOpportunity({ id: "o1", status: "weird", monetaryValue: "3500" })).toMatchObject({ status: "open", monetary_value: 3500 });
    expect(mapOpportunity({ id: "o2", status: "won", contact: { id: "c9" } }).ghl_contact_id).toBe("c9");
  });

  it("hashes only the fields Steady OS writes, so echoes are detectable", () => {
    const a = opportunityFieldsHash({ stageId: "s", status: "open", value: 10, assignedTo: null });
    expect(a).toBe(opportunityFieldsHash({ stageId: "s", status: "open", value: 10, assignedTo: null }));
    expect(a).not.toBe(opportunityFieldsHash({ stageId: "s2", status: "open", value: 10, assignedTo: null }));
  });

  it("maps appointments and skips ones without a start time", () => {
    expect(mapAppointment({ id: "a1" })).toBeNull();
    expect(mapAppointment({ id: "a1", startTime: "2026-12-18T15:00:00Z", appointmentStatus: "noshow" })?.status).toBe("noshow");
  });

  it("maps message channels and direction", () => {
    expect(messageChannel("TYPE_SMS")).toBe("sms");
    expect(messageChannel("TYPE_CALL")).toBe("call");
    expect(messageChannel(11)).toBe("other");
    const m = mapMessage({ id: "m1", direction: "inbound", messageType: "TYPE_EMAIL", body: "hi", dateAdded: "2026-12-17T00:00:00Z" });
    expect(m).toMatchObject({ direction: "inbound", channel: "email", body: "hi" });
    expect(mapMessage({})).toBeNull();
  });

  it("guesses Steady stages from common GoHighLevel stage names", () => {
    expect(guessSteadyStage("New Lead")).toBe("new_lead");
    expect(guessSteadyStage("Water Test Booked")).toBe("water_test_booked");
    expect(guessSteadyStage("Installation booked")).toBe("installation_scheduled");
    expect(guessSteadyStage("Estimate Sent")).toBe("estimate_sent");
    expect(guessSteadyStage("Closed Won")).toBe("closed_won");
    expect(guessSteadyStage("Closed Lost")).toBe("closed_lost");
    expect(guessSteadyStage("Banana")).toBeNull();
  });
});
