/** Shapes and money rules shared by estimates, jobs, invoices and plans. Client-safe: no queries, no secrets. */
import { z } from "zod";
import type { TemplateId } from "@/lib/company/profile";

const amount = z.coerce.number({ message: "Enter an amount" }).min(0, "Amounts can't be negative").max(1_000_000);

export const lineSchema = z.object({
  name: z.string().trim().min(1, "Every line needs a name").max(160),
  description: z.string().trim().max(1000).default(""),
  qty: z.coerce.number({ message: "Enter a quantity" }).gt(0, "Quantity must be more than 0").max(10_000),
  price: amount,
  taxable: z.boolean().default(true),
});
export type Line = z.infer<typeof lineSchema>;

export const optionSchema = z.object({
  id: z.string().regex(/^[a-z0-9]{1,12}$/),
  name: z.string().trim().min(1, "Every option needs a name").max(80),
  description: z.string().trim().max(1000).default(""),
  recommended: z.boolean().default(false),
  discount: amount.default(0),
  lines: z.array(lineSchema).min(1, "Every option needs at least one line").max(40),
});
export type EstimateOption = z.infer<typeof optionSchema>;

const cents = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
export const roundMoney = cents;

export type Totals = { subtotal: number; discount: number; tax: number; total: number };

/** Adds up a document. A discount lowers the taxed and untaxed parts in proportion, so tax is charged on what is actually paid. */
export function totals(lines: Pick<Line, "qty" | "price" | "taxable">[], discount = 0, taxRate = 0): Totals {
  const subtotal = cents(lines.reduce((s, l) => s + cents(l.qty * l.price), 0));
  const taxable = lines.reduce((s, l) => s + (l.taxable ? cents(l.qty * l.price) : 0), 0);
  const off = cents(Math.min(Math.max(0, discount), subtotal));
  const share = subtotal > 0 ? (subtotal - off) / subtotal : 0;
  const tax = cents(taxable * share * taxRate);
  return { subtotal, discount: off, tax, total: cents(subtotal - off + tax) };
}

/** The option shown first: the recommended one, or the first when none is marked. */
export const leadOption = (options: EstimateOption[]) => options.find((o) => o.recommended) ?? options[0];

const iso = (d: Date) => d.toISOString().slice(0, 10);

/** Start date plus a number of months, kept inside the month (Jan 31 + 1 month is Feb 28, + 2 months is Mar 31). */
export function addMonthsIso(start: string, months: number): string {
  const [y, m, d] = start.split("-").map(Number);
  const last = new Date(Date.UTC(y, m - 1 + months + 1, 0)).getUTCDate();
  return iso(new Date(Date.UTC(y, m - 1 + months, Math.min(d, last))));
}

/** The first date in a repeating schedule that falls strictly after `after`. Counted from the start date, so it never drifts. */
export function nextOccurrence(start: string, everyMonths: number, after: string): string {
  let k = 0;
  while (addMonthsIso(start, k * everyMonths) <= after) k++;
  return addMonthsIso(start, k * everyMonths);
}

export const JOB_STATUS = {
  unscheduled: { label: "Needs a time", tone: "warning" },
  scheduled: { label: "Scheduled", tone: "info" },
  on_the_way: { label: "On the way", tone: "info" },
  in_progress: { label: "In progress", tone: "info" },
  completed: { label: "Completed", tone: "success" },
  cancelled: { label: "Cancelled", tone: "neutral" },
} as const;
export type JobStatus = keyof typeof JOB_STATUS;

export const JOB_KINDS = { installation: "Installation", service: "Service", delivery: "Delivery", other: "Other" } as const;
export type JobKind = keyof typeof JOB_KINDS;

export const ESTIMATE_STATUS = {
  draft: { label: "Draft", tone: "neutral" },
  sent: { label: "Sent", tone: "info" },
  viewed: { label: "Viewed", tone: "info" },
  accepted: { label: "Approved", tone: "success" },
  declined: { label: "Declined", tone: "danger" },
  expired: { label: "Expired", tone: "warning" },
} as const;
export type EstimateStatus = keyof typeof ESTIMATE_STATUS;

export function invoiceStatus(i: { status: string; total: number; amount_paid: number; due_on: string | null }, today: string): { label: string; tone: "neutral" | "info" | "success" | "warning" | "danger" } {
  if (i.status === "void") return { label: "Void", tone: "neutral" };
  if (i.status === "paid") return { label: "Paid", tone: "success" };
  if (i.status === "draft") return { label: "Not sent", tone: "warning" };
  if (i.due_on && i.due_on < today) return { label: "Overdue", tone: "danger" };
  return i.amount_paid > 0 ? { label: "Part paid", tone: "info" } : { label: "Sent", tone: "info" };
}

export const PAYMENT_METHODS = { card: "Card", cash: "Cash", check: "Check", zelle: "Zelle", bank: "Bank transfer", financing: "Financing", other: "Other" } as const;
export type PaymentMethod = keyof typeof PAYMENT_METHODS;

export const CATEGORIES = { equipment: "Equipment", installation: "Installation", service: "Service", supplies: "Filters and salt" } as const;

const WATER_CHECKLIST: Record<JobKind, string[]> = {
  installation: ["Shut off the water and check pressure", "Install the system and bypass", "Check for leaks", "Test the treated water", "Photo of the finished install", "Show the customer how it works"],
  service: ["Check the system settings", "Replace filters or media due", "Check for leaks", "Test the treated water"],
  delivery: ["Confirm salt or filter type", "Refill or drop off", "Note the level left"],
  other: [],
};
const GENERAL_CHECKLIST: Record<JobKind, string[]> = {
  installation: ["Go over the work with the customer", "Do the work", "Check everything works", "Clean up", "Photo of the finished work", "Show the customer how it works"],
  service: ["Check what is there now", "Do the service", "Check everything works"],
  delivery: ["Confirm what is being delivered", "Drop off"],
  other: [],
};
export const newChecklist = (kind: JobKind, template: TemplateId) => (template === "water_treatment" ? WATER_CHECKLIST : GENERAL_CHECKLIST)[kind].map((label) => ({ label, done: false }));

// ---- Automatic customer messages ----
export const MESSAGE_KINDS = {
  estimate_follow_up: {
    label: "Estimate follow-up", when: "2 and 5 days after an estimate was sent, while it is still open",
    text: "Hi {first_name}, this is {company}. Any questions about your estimate? You can look it over and approve it here: {link}",
  },
  visit_reminder: {
    label: "Visit reminder", when: "The day before a scheduled job",
    text: "Hi {first_name}, a reminder from {company}: your {job} is {time}. Reply here if you need a different time.",
  },
  invoice_reminder: {
    label: "Payment reminder", when: "1, 7 and 14 days after an invoice was due",
    text: "Hi {first_name}, a friendly reminder from {company} that {balance} is due on invoice #{number}. Details here: {link}",
  },
  review_request: {
    label: "Review request", when: "After a finished job, at most twice a year per customer. Needs your review link",
    text: "Hi {first_name}, thank you for choosing {company}! If you were happy with our work, a quick review would mean a lot: {link}",
  },
} as const;
export type MessageKind = keyof typeof MESSAGE_KINDS;
export type MessageSettings = Record<MessageKind, { on: boolean; text: string }>;

export function messageSettings(raw: unknown): MessageSettings {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, { on?: unknown; text?: unknown } | undefined>;
  return Object.fromEntries(Object.entries(MESSAGE_KINDS).map(([k, d]) => [k, {
    on: r[k]?.on !== false,
    text: typeof r[k]?.text === "string" && (r[k]!.text as string).trim() ? (r[k]!.text as string).slice(0, 600) : d.text,
  }])) as MessageSettings;
}

export const usd = (n: number) => n.toLocaleString("en-US", { style: "currency", currency: "USD" });

/** "Jan 21, 2027" from a stored calendar date. */
export const shortDay = (iso: string) => new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC", month: "short", day: "numeric", year: "numeric" });
