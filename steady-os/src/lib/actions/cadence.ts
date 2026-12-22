/** The follow-up plan for a lead nobody has reached: two calls a day, Monday to Saturday, for 14 days. */
export const FOLLOW_UP_DAYS = 14;

/** Local hours of the morning and afternoon calls. */
const WINDOWS = [
  { id: "am", from: 9, to: 13 },
  { id: "pm", from: 13, to: 19 },
] as const;

/** The calling window that is open right now in the business's time zone, or null outside calling hours. */
export function callWindow(now: Date, timeZone: string): { key: string; start: Date; end: Date } | null {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", {
      timeZone, year: "numeric", month: "2-digit", day: "2-digit", weekday: "short", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
    }).formatToParts(now).map((p) => [p.type, p.value]),
  );
  if (parts.weekday.startsWith("Sun")) return null;
  const hour = Number(parts.hour);
  const w = WINDOWS.find((x) => hour >= x.from && hour < x.to);
  if (!w) return null;
  const sinceStart = ((hour - w.from) * 3600 + Number(parts.minute) * 60 + Number(parts.second)) * 1000 + now.getMilliseconds();
  const start = new Date(now.getTime() - sinceStart);
  return { key: `${parts.year}-${parts.month}-${parts.day}:${w.id}`, start, end: new Date(start.getTime() + (w.to - w.from) * 3600_000) };
}
