/** Turns what Flyra sends into what this app stores. Pure functions: nothing is guessed when a value is missing. */
import { localToUtc } from "@/lib/own/slots";
import type { EstimateStatus, JobKind, JobStatus } from "@/lib/backoffice/types";

type Any = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

export const text = (v: unknown, max = 5000): string | null => {
  const s = typeof v === "string" || typeof v === "number" ? String(v).trim() : "";
  return s ? s.slice(0, max) : null;
};

/** Flyra writes some ids with their kind in front ("cus_…") and others without. Stored without, so both match. */
export const rawId = (v: unknown): string | null => text(v, 100)?.replace(/^[a-z]+_(?=[0-9a-f]{8}-)/i, "") ?? null;

/** Times normally carry their zone. One that doesn't is read as the company's own clock. */
export function time(v: unknown, tz: string): Date | null {
  const s = text(v, 40);
  if (!s) return null;
  const local = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}):(\d{2})(:\d{2}(\.\d+)?)?$/.exec(s);
  if (local) return localToUtc(local[1], Number(local[2]) * 60 + Number(local[3]), tz);
  const d = new Date(s);
  return /^\d{4}-\d{2}-\d{2}./.test(s) && !Number.isNaN(d.getTime()) ? d : null;
}

const JOB: Record<string, JobStatus> = { scheduled: "scheduled", overdue: "scheduled", on_the_way: "on_the_way", arrival: "in_progress", in_progress: "in_progress", completed: "completed", cancelled: "cancelled", canceled: "cancelled" };
/** A job without a time can't be on the calendar, whatever Flyra calls it. */
export function jobStatus(status: unknown, start: Date | null): JobStatus {
  const s = JOB[String(status)] ?? "scheduled";
  return !start && (s === "scheduled" || s === "on_the_way") ? "unscheduled" : s;
}

export function jobKind(words: string): JobKind {
  const w = words.toLowerCase();
  if (/install/.test(w)) return "installation";
  if (/service|maint|filter|repair|test|inspect|clean/.test(w)) return "service";
  if (/deliver|salt/.test(w)) return "delivery";
  return "other";
}

const ESTIMATE: [RegExp, EstimateStatus][] = [
  [/accept|approv|signed|won|convert|invoic/, "accepted"], [/declin|reject|lost/, "declined"], [/expir/, "expired"], [/view|open/, "viewed"], [/sent|pending|await/, "sent"],
];
export const estimateStatus = (s: unknown): EstimateStatus => ESTIMATE.find(([re]) => re.test(String(s).toLowerCase()))?.[1] ?? "draft";

/** "water_test_booked" -> "Water test booked" */
export function stageName(slug: string): string {
  const s = slug.replace(/[_-]+/g, " ").trim();
  return s ? s[0].toUpperCase() + s.slice(1) : "New lead";
}

export type Who = { first: string | null; last: string | null; email: string | null; phone: string | null; address: string | null; city: string | null; state: string | null; zip: string | null };
export function person(r: Any): Who {
  const display = text(r.display_name ?? r.name, 160);
  const named = text(r.first_name, 80) || text(r.last_name, 80);
  const [first, ...rest] = named ? [] : (display && /[a-z]/i.test(display) ? display : "").split(/\s+/).filter(Boolean);
  const email = text(r.email, 200)?.toLowerCase() ?? null;
  return {
    first: text(r.first_name, 80) ?? first ?? null, last: text(r.last_name, 80) ?? (rest.join(" ") || null),
    email: email && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : null, phone: text(r.mobile_phone ?? r.phone, 30),
    address: [text(r.address ?? r.address_line1, 200), text(r.unit ?? r.address_line2, 60)].filter(Boolean).join(" ") || null,
    city: text(r.city, 80), state: text(r.state, 40), zip: text(r.zip ?? r.postal_code, 12),
  };
}

export const dollars = (cents: unknown): number => (typeof cents === "number" && Number.isFinite(cents) && cents > 0 ? Math.round(cents) / 100 : 0);

export function invoiceState(s: unknown): "draft" | "sent" | "paid" | "void" {
  const v = String(s).toLowerCase();
  return v === "paid" || v === "draft" ? v : /^(void|voided|deleted|cancell?ed)$/.test(v) ? "void" : "sent"; // Flyra: anything else is still owed
}

/** Flyra doesn't publish what an invoice row looks like. An amount is read only from a name that says it is in cents; without a total, nothing is guessed. */
export function invoiceMoney(r: Any): { total: number; paid: number } {
  const cents = (...names: string[]) => names.map((n) => r[n]).find((v) => typeof v === "number" && Number.isInteger(v) && v >= 0) as number | undefined;
  const total = cents("total_cents", "amount_cents");
  if (total === undefined) throw new UnknownForm("Flyra sent invoices without an amount this app can read, so none are shown here. Open Flyra for invoices.");
  if (invoiceState(r.status) === "paid") return { total: total / 100, paid: total / 100 };
  const left = cents("balance_cents", "balance_due_cents", "amount_due_cents", "outstanding_cents", "remaining_cents");
  const paid = left !== undefined ? total - left : cents("amount_paid_cents", "paid_cents", "paid_amount_cents") ?? 0;
  return { total: total / 100, paid: Math.min(total, Math.max(0, paid)) / 100 };
}

/** Flyra's answer can't be read with certainty, so nothing is stored from it. */
export class UnknownForm extends Error {}
