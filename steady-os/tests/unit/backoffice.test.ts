import { describe, expect, it } from "vitest";
import { addMonthsIso, invoiceStatus, leadOption, messageSettings, MESSAGE_KINDS, nextOccurrence, totals, type EstimateOption } from "@/lib/backoffice/types";

const line = (price: number, qty = 1, taxable = true) => ({ price, qty, taxable });

describe("document totals", () => {
  it("adds lines and taxes only what is taxable", () => {
    expect(totals([line(1000), line(500, 1, false)], 0, 0.0725)).toEqual({ subtotal: 1500, discount: 0, tax: 72.5, total: 1572.5 });
  });
  it("spreads a discount over taxed and untaxed lines", () => {
    expect(totals([line(1000), line(1000, 1, false)], 200, 0.1)).toEqual({ subtotal: 2000, discount: 200, tax: 90, total: 1890 });
  });
  it("never goes below zero and has no stray cents", () => {
    expect(totals([line(50)], 80, 0.07)).toEqual({ subtotal: 50, discount: 50, tax: 0, total: 0 });
    expect(totals([line(0.1), line(0.2)]).total).toBe(0.3);
    expect(totals([]).total).toBe(0);
  });
});

describe("repeating dates", () => {
  it("stays inside short months and does not drift afterwards", () => {
    expect(addMonthsIso("2027-01-31", 1)).toBe("2027-02-28");
    expect(addMonthsIso("2027-01-31", 2)).toBe("2027-03-31");
    expect(nextOccurrence("2027-01-31", 1, "2027-02-28")).toBe("2027-03-31");
  });
  it("finds the first date after a given one", () => {
    expect(nextOccurrence("2026-01-15", 6, "2026-01-14")).toBe("2026-01-15");
    expect(nextOccurrence("2026-01-15", 6, "2026-01-15")).toBe("2026-07-15");
    expect(nextOccurrence("2026-01-15", 6, "2027-08-01")).toBe("2028-01-15");
  });
});

describe("status and settings", () => {
  it("names an invoice by what matters most", () => {
    const i = { status: "sent", total: 100, amount_paid: 0, due_on: "2026-12-20" };
    expect(invoiceStatus(i, "2026-12-20").label).toBe("Sent");
    expect(invoiceStatus(i, "2026-12-21").label).toBe("Overdue");
    expect(invoiceStatus({ ...i, amount_paid: 40 }, "2026-12-01").label).toBe("Part paid");
    expect(invoiceStatus({ ...i, status: "draft" }, "2027-01-01").label).toBe("Not sent");
  });
  it("leads with the recommended option", () => {
    const o = (id: string, recommended: boolean) => ({ id, recommended }) as EstimateOption;
    expect(leadOption([o("a", false), o("b", true)]).id).toBe("b");
    expect(leadOption([o("a", false), o("b", false)]).id).toBe("a");
  });
  it("falls back to the standard message when one is missing or blank", () => {
    const m = messageSettings({ visit_reminder: { on: false, text: "  " }, junk: 1 });
    expect(m.visit_reminder).toEqual({ on: false, text: MESSAGE_KINDS.visit_reminder.text });
    expect(m.invoice_reminder.on).toBe(true);
    expect(Object.keys(messageSettings(null))).toEqual(Object.keys(MESSAGE_KINDS));
  });
});
