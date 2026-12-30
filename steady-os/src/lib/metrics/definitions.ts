/**
 * Metric catalogue: id, label, formula and data source for every executive dashboard metric.
 * Client-safe (no queries). The SQL lives in registry.ts, keyed by the same ids.
 */
export type MetricFormat = "count" | "percent" | "currency" | "minutes";
export type MetricDef = {
  id: string;
  label: string;
  group: "Leads" | "Sales" | "Revenue" | "Marketing" | "Profit";
  format: MetricFormat;
  formula: string;
  source: string;
  higherIsBetter: boolean;
  /** live = computed from synced data now; needs_integration = shown with what it needs. */
  status: "live" | "needs_integration";
  requires?: string;
  snapshot?: boolean; // ignores the date range (a point-in-time value)
};

export const QUALIFIED_STAGES = [
  "qualified", "water_test_booked", "appointment_confirmed", "water_test_completed", "estimate_sent",
  "follow_up_required", "financing_pending", "closed_won", "installation_scheduled", "installation_completed", "active_customer",
] as const;

export const METRICS: MetricDef[] = [
  {
    id: "total_leads", label: "Total leads", group: "Leads", format: "count", higherIsBetter: true, status: "live",
    formula: "Count of contacts created in the period (archived contacts excluded).",
    source: "GoHighLevel contacts, mirrored in Steady OS",
  },
  {
    id: "qualified_leads", label: "Qualified leads", group: "Leads", format: "count", higherIsBetter: true, status: "live",
    formula: "Leads created in the period whose opportunity has reached Qualified or any later stage (Closed lost and Long-term nurture excluded).",
    source: "GoHighLevel contacts and opportunity stage history, using the stage mapping in Settings",
  },
  {
    id: "lead_response_time", label: "Lead response time", group: "Leads", format: "minutes", higherIsBetter: false, status: "live",
    formula: "Median minutes from a lead's creation to the first outbound call, text or email, for leads created in the period that have been contacted.",
    source: "GoHighLevel contacts and conversation messages",
  },
  {
    id: "lead_contact_rate", label: "Lead contact rate", group: "Leads", format: "percent", higherIsBetter: true, status: "live",
    formula: "Leads created in the period who replied by any channel or had a connected outbound call, divided by total leads.",
    source: "GoHighLevel contacts and conversation messages",
  },
  {
    id: "booking_rate", label: "Appointment booking rate", group: "Sales", format: "percent", higherIsBetter: true, status: "live",
    formula: "Leads created in the period with at least one sales appointment booked (any status except invalid), divided by total leads. Installation and service calendars are excluded (Settings, Calendars).",
    source: "GoHighLevel contacts and calendar appointments",
  },
  {
    id: "show_rate", label: "Appointment show rate", group: "Sales", format: "percent", higherIsBetter: true, status: "live",
    formula: "Appointments in the period marked Showed, divided by appointments marked Showed or No-show. Cancelled and future appointments, and installation or service calendars, are excluded.",
    source: "GoHighLevel calendar appointments",
  },
  {
    id: "close_rate", label: "Sales closing rate", group: "Sales", format: "percent", higherIsBetter: true, status: "live",
    formula: "Opportunities marked Won in the period, divided by sales appointments (not installation or service) marked Showed in the period.",
    source: "GoHighLevel opportunities and calendar appointments",
  },
  {
    id: "won_value", label: "Won value (booked)", group: "Revenue", format: "currency", higherIsBetter: true, status: "live",
    formula: "Sum of opportunity values marked Won in the period. This is booked revenue, not collected cash.",
    source: "GoHighLevel opportunities",
  },
  {
    id: "avg_won_value", label: "Average won deal", group: "Revenue", format: "currency", higherIsBetter: true, status: "live",
    formula: "Won value (booked) divided by the number of opportunities marked Won in the period.",
    source: "GoHighLevel opportunities",
  },
  {
    id: "open_pipeline", label: "Open pipeline value", group: "Revenue", format: "currency", higherIsBetter: true, status: "live", snapshot: true,
    formula: "Sum of values of all open opportunities right now. Not affected by the date range.",
    source: "GoHighLevel opportunities",
  },
  {
    id: "collected_revenue", label: "Collected revenue", group: "Revenue", format: "currency", higherIsBetter: true, status: "live",
    formula: "Sum of payments recorded in the period.", source: "Payments recorded on Steady CRM invoices",
  },
  {
    id: "outstanding_revenue", label: "Outstanding revenue", group: "Revenue", format: "currency", higherIsBetter: false, status: "live", snapshot: true,
    formula: "Sum of what is still owed on sent invoices right now. Drafts are not counted.", source: "Steady CRM invoices",
  },
  {
    id: "mrr", label: "Monthly recurring revenue", group: "Revenue", format: "currency", higherIsBetter: true, status: "live", snapshot: true,
    formula: "Price of every active service plan, spread to one month. Paused plans are not counted.", source: "Steady CRM service plans",
  },
  {
    id: "ad_spend", label: "Advertising spend", group: "Marketing", format: "currency", higherIsBetter: false, status: "live",
    formula: "Spend entered on the Lead sources page that falls in the period. A month's spend is spread evenly over its days (the current month over the days so far).",
    source: "Lead sources page, entered by your team",
  },
  {
    id: "cost_per_lead", label: "Cost per lead", group: "Marketing", format: "currency", higherIsBetter: false, status: "live",
    formula: "Advertising spend divided by the leads created in the period from the sources that spend was for.",
    source: "Lead sources page and GoHighLevel contacts",
  },
  {
    id: "cac", label: "Customer acquisition cost", group: "Marketing", format: "currency", higherIsBetter: false, status: "live",
    formula: "Advertising spend divided by opportunities won in the period, from every source.",
    source: "Lead sources page and GoHighLevel opportunities",
  },
  {
    id: "roas", label: "Return on ad spend", group: "Marketing", format: "percent", higherIsBetter: true, status: "needs_integration",
    formula: "Collected revenue attributed to ads divided by advertising spend.", source: "Ad accounts, attribution and payments", requires: "Ad accounts (Phase 3)",
  },
  {
    id: "gross_profit", label: "Gross profit", group: "Profit", format: "currency", higherIsBetter: true, status: "needs_integration",
    formula: "Collected revenue minus equipment, materials and installation labor.", source: "QuickBooks and Steady OS job costs", requires: "QuickBooks (Phase 5)",
  },
  {
    id: "net_profit", label: "Net profit", group: "Profit", format: "currency", higherIsBetter: true, status: "needs_integration",
    formula: "Accounting net income as reported by QuickBooks.", source: "QuickBooks", requires: "QuickBooks (Phase 5)",
  },
];

/** Money figures need only billing access. The rest count deals and visits, which would read as zero for someone who can't open those. */
export const readable = (id: string, permissions: { has(p: "pipeline.view"): boolean }) => permissions.has("pipeline.view") || ["collected_revenue", "outstanding_revenue", "mrr"].includes(id);

export const METRIC_BY_ID = Object.fromEntries(METRICS.map((m) => [m.id, m])) as Record<string, MetricDef>;

export function formatMetric(value: number | null, format: MetricFormat): string {
  if (value === null || !Number.isFinite(value)) return "—";
  switch (format) {
    case "count":
      return Math.round(value).toLocaleString("en-US");
    case "percent":
      return `${(value * 100).toFixed(value < 0.1 ? 1 : 0)}%`;
    case "currency":
      return value.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });
    case "minutes":
      if (value < 60) return `${Math.round(value)} min`;
      if (value < 48 * 60) return `${(value / 60).toFixed(1)} h`;
      return `${(value / 1440).toFixed(1)} days`;
  }
}
