/**
 * Growth simulator: projects one month of performance from editable assumptions.
 * These are projections, not business data. Every output is derived only from the inputs below.
 *
 *   leads            = ad budget ÷ cost per lead
 *   booked tests     = leads × booking rate
 *   completed tests  = booked tests × show rate
 *   systems sold     = completed tests × closing rate
 *   revenue          = systems sold × average system sale
 *   direct costs     = systems sold × direct cost per installation
 *   operating profit = revenue − ad budget − direct costs − monthly overhead
 *   CAC              = ad budget ÷ systems sold
 *   operating margin = operating profit ÷ revenue
 * Operating profit excludes income taxes and any cost not entered as an input.
 */
export type SimInput = {
  adBudget: number;
  costPerLead: number;
  bookingRate: number; // 0..1
  showRate: number; // 0..1
  closeRate: number; // 0..1
  avgSale: number;
  directCostPerInstall: number;
  monthlyOverhead: number;
};

export type SimOutput = {
  leads: number;
  bookedTests: number;
  completedTests: number;
  systemsSold: number;
  revenue: number;
  directCosts: number;
  operatingProfit: number;
  cac: number | null;
  operatingMargin: number | null;
};

export const SIM_DEFAULTS: SimInput = {
  adBudget: 10000,
  costPerLead: 30,
  bookingRate: 0.5,
  showRate: 0.8,
  closeRate: 0.35,
  avgSale: 3000,
  directCostPerInstall: 1200,
  monthlyOverhead: 15000,
};

const clampRate = (r: number) => (Number.isFinite(r) ? Math.min(1, Math.max(0, r)) : 0);
const nonNeg = (n: number) => (Number.isFinite(n) ? Math.max(0, n) : 0);

export function simulate(raw: SimInput): SimOutput {
  const i = {
    adBudget: nonNeg(raw.adBudget),
    costPerLead: nonNeg(raw.costPerLead),
    bookingRate: clampRate(raw.bookingRate),
    showRate: clampRate(raw.showRate),
    closeRate: clampRate(raw.closeRate),
    avgSale: nonNeg(raw.avgSale),
    directCostPerInstall: nonNeg(raw.directCostPerInstall),
    monthlyOverhead: nonNeg(raw.monthlyOverhead),
  };
  const leads = i.costPerLead > 0 ? i.adBudget / i.costPerLead : 0;
  const bookedTests = leads * i.bookingRate;
  const completedTests = bookedTests * i.showRate;
  const systemsSold = completedTests * i.closeRate;
  const revenue = systemsSold * i.avgSale;
  const directCosts = systemsSold * i.directCostPerInstall;
  const operatingProfit = revenue - i.adBudget - directCosts - i.monthlyOverhead;
  return {
    leads,
    bookedTests,
    completedTests,
    systemsSold,
    revenue,
    directCosts,
    operatingProfit,
    cac: systemsSold > 0 ? i.adBudget / systemsSold : null,
    operatingMargin: revenue > 0 ? operatingProfit / revenue : null,
  };
}

/** Monthly ad budget needed to reach a revenue target with the other assumptions unchanged. */
export function budgetForRevenue(target: number, i: SimInput): number | null {
  const revenuePerDollar = i.costPerLead > 0 ? (i.bookingRate * i.showRate * i.closeRate * i.avgSale) / i.costPerLead : 0;
  return revenuePerDollar > 0 ? target / revenuePerDollar : null;
}
