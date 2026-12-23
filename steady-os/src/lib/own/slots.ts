/** Which visit times can be booked. Pure functions, so the rules are unit tested. Times of day are local to the location. */
export type Hours = Record<string, [string, string]>; // weekday (0 = Sunday) -> [open, close]
export const DEFAULT_HOURS: Hours = { "1": ["08:00", "17:00"], "2": ["08:00", "17:00"], "3": ["08:00", "17:00"], "4": ["08:00", "17:00"], "5": ["08:00", "17:00"] };
export type Busy = { start: Date; end: Date };
export type SlotRules = { timezone: string; hours: Hours; minutes: number; gapMinutes: number; leadHours: number; daysAhead: number; daysOff?: string[] };
export type SlotDay = { day: string; times: string[] };

const STEP = 30;
const MIN = 60_000;
const toMin = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));

function offsetMs(at: Date, tz: string) {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" })
    .formatToParts(at).map((x) => [x.type, x.value]));
  return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - Math.floor(at.getTime() / 1000) * 1000;
}

/** The instant a local date and time of day happens, across daylight saving changes. */
export function localToUtc(day: string, minutes: number, tz: string): Date {
  const wall = Date.parse(`${day}T00:00:00Z`) + minutes * MIN;
  const guess = new Date(wall - offsetMs(new Date(wall), tz));
  return new Date(wall - offsetMs(guess, tz));
}

export const localDay = (at: Date, tz: string) => new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(at);

/** Open start times by day. A visit never touches another booking or the travel time around it. */
export function openSlots(r: SlotRules, busy: Busy[], now = new Date()): SlotDay[] {
  const earliest = now.getTime() + r.leadHours * 3600_000;
  const first = Date.parse(`${localDay(now, r.timezone)}T00:00:00Z`);
  const out: SlotDay[] = [];
  for (let n = 0; n <= r.daysAhead; n++) {
    const d = new Date(first + n * 86400_000);
    const day = d.toISOString().slice(0, 10);
    const open = r.hours[String(d.getUTCDay())];
    if (!open || r.daysOff?.includes(day)) continue;
    const times: string[] = [];
    for (let m = toMin(open[0]); m + r.minutes <= toMin(open[1]); m += STEP) {
      const s = localToUtc(day, m, r.timezone).getTime();
      const e = s + r.minutes * MIN;
      if (s < earliest) continue;
      if (busy.some((b) => s < b.end.getTime() + r.gapMinutes * MIN && e + r.gapMinutes * MIN > b.start.getTime())) continue;
      times.push(new Date(s).toISOString());
    }
    if (times.length) out.push({ day, times });
  }
  return out;
}
