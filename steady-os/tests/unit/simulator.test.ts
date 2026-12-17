import { describe, expect, it } from "vitest";
import { SIM_DEFAULTS, budgetForRevenue, simulate } from "@/lib/metrics/simulator";

describe("growth simulator", () => {
  it("follows the funnel with Oscar's planning assumptions", () => {
    const o = simulate({ ...SIM_DEFAULTS, adBudget: 10_000, costPerLead: 30, bookingRate: 0.5, showRate: 0.8, closeRate: 0.35, avgSale: 3000, directCostPerInstall: 1200, monthlyOverhead: 15_000 });
    expect(o.leads).toBeCloseTo(333.33, 1);
    expect(o.bookedTests).toBeCloseTo(166.67, 1);
    expect(o.completedTests).toBeCloseTo(133.33, 1);
    expect(o.systemsSold).toBeCloseTo(46.67, 1);
    expect(o.revenue).toBeCloseTo(140_000, 0);
    // profit = revenue - ad spend - direct costs - overhead
    expect(o.operatingProfit).toBeCloseTo(140_000 - 10_000 - 46.6667 * 1200 - 15_000, 0);
    expect(o.cac).toBeCloseTo(214.29, 1);
    expect(o.operatingMargin!).toBeCloseTo(o.operatingProfit / o.revenue, 6);
  });

  it("never divides by zero or goes negative on bad input", () => {
    const o = simulate({ ...SIM_DEFAULTS, costPerLead: 0, adBudget: -5, closeRate: 2 });
    expect(o.leads).toBe(0);
    expect(o.cac).toBeNull();
    expect(o.operatingMargin).toBeNull();
  });

  it("inverts: the budget it suggests produces the target revenue", () => {
    const b = budgetForRevenue(100_000, SIM_DEFAULTS)!;
    expect(simulate({ ...SIM_DEFAULTS, adBudget: b }).revenue).toBeCloseTo(100_000, 0);
    expect(budgetForRevenue(100_000, { ...SIM_DEFAULTS, closeRate: 0 })).toBeNull();
  });
});
