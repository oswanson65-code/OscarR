import { formatDistanceToNowStrict } from "date-fns";

/** Request time for server components (each render is a fresh request). */
export function requestNow() {
  return Date.now();
}
export function ago(d: Date | string | null | undefined) {
  if (!d) return "—";
  return `${formatDistanceToNowStrict(new Date(d))} ago`;
}
export function money(n: number | string | null | undefined) {
  if (n === null || n === undefined) return "—";
  return Number(n).toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });
}
export function displayName(c: { full_name?: string | null; email?: string | null; phone?: string | null }) {
  return c.full_name ?? c.email ?? c.phone ?? "Unnamed contact";
}
export function inTz(d: Date | string, tz: string, opts: Intl.DateTimeFormatOptions) {
  return new Intl.DateTimeFormat("en-US", { timeZone: tz, ...opts }).format(new Date(d));
}
/** Relative time that reads correctly in both directions ("in 2 hours", "3 hours ago"). */
export function relative(d: Date | string | null | undefined) {
  if (!d) return "—";
  return formatDistanceToNowStrict(new Date(d), { addSuffix: true });
}
