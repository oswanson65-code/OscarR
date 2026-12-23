/**
 * Outreach guardrails checked before Steady OS proposes or sends any AI or automated message:
 * opt-out (GoHighLevel DND), per-channel consent, quiet hours in the location's time zone, and frequency limits.
 * Pure functions, so the rules are unit tested and identical everywhere they are used.
 */
export type Channel = "sms" | "email";

export type ContactReach = {
  phone: string | null;
  email: string | null;
  dnd: boolean;
  /** Latest consent status per channel ('all' applies to every channel). */
  consent: Partial<Record<Channel | "all", "granted" | "revoked" | "unknown">>;
  /** Outbound messages to this contact since their last inbound message, newest first. */
  outboundSinceReply: Date[];
};

export const FREQUENCY = {
  minHoursBetween: 24, // at most one AI or automated message per day while the customer has not replied
  maxUnansweredPerWeek: 3, // stop after three unanswered messages in seven days
};

export type Check = { ok: true } | { ok: false; reason: string };

export function canMessage(c: ContactReach, channel: Channel, now = new Date()): Check {
  if (c.dnd) return { ok: false, reason: "The customer opted out of messages (Do Not Disturb)." };
  const all = c.consent.all;
  const ch = c.consent[channel];
  if (all === "revoked" || ch === "revoked") return { ok: false, reason: `The customer revoked ${channel === "sms" ? "text" : "email"} consent.` };
  if (channel === "sms" && !c.phone) return { ok: false, reason: "No phone number on file." };
  if (channel === "email" && !c.email) return { ok: false, reason: "No email address on file." };
  const last = c.outboundSinceReply[0];
  if (last && now.getTime() - last.getTime() < FREQUENCY.minHoursBetween * 3600_000) {
    return { ok: false, reason: "Already messaged in the last 24 hours without a reply." };
  }
  const week = c.outboundSinceReply.filter((d) => now.getTime() - d.getTime() < 7 * 86400_000).length;
  if (week >= FREQUENCY.maxUnansweredPerWeek) return { ok: false, reason: "Three unanswered messages this week. Pause before trying again." };
  return { ok: true };
}

/** Picks the channel to propose: text when allowed (fastest response), otherwise email. */
export function pickChannel(c: ContactReach, now = new Date()): { channel: Channel; check: Check } {
  const sms = canMessage(c, "sms", now);
  if (sms.ok) return { channel: "sms", check: sms };
  const email = canMessage(c, "email", now);
  if (email.ok) return { channel: "email", check: email };
  return { channel: c.phone ? "sms" : "email", check: c.phone ? sms : email };
}

/** Minutes since local midnight for an instant in a time zone. */
export function localMinutes(d: Date, tz: string) {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: tz, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(d);
  const h = Number(parts.find((p) => p.type === "hour")?.value ?? 0);
  const m = Number(parts.find((p) => p.type === "minute")?.value ?? 0);
  return h * 60 + m;
}

const toMin = (hhmm: string) => {
  const [h, m] = hhmm.split(":").map(Number);
  return h * 60 + (m || 0);
};

/** True when `d` falls inside quiet hours (e.g. 20:00 to 08:00, which wraps midnight). */
export function inQuietHours(d: Date, tz: string, start: string, end: string) {
  const t = localMinutes(d, tz);
  const s = toMin(start);
  const e = toMin(end);
  return s <= e ? t >= s && t < e : t >= s || t < e;
}

/** The next instant outside quiet hours (now, if it already is). Steps by minute boundaries, at most a day. */
export function nextSendTime(d: Date, tz: string, start: string, end: string): Date {
  if (!inQuietHours(d, tz, start, end)) return d;
  const now = localMinutes(d, tz);
  const e = toMin(end);
  const wait = (e - now + 1440) % 1440;
  const t = new Date(d.getTime() + wait * 60_000);
  t.setSeconds(0, 0);
  return t;
}

/** Fills {first_name}, {name}, {company} and {appointment_time} placeholders in a message template. */
export function fillTemplate(template: string, vars: Record<string, string | null | undefined>) {
  return template.replace(/\{(\w+)\}/g, (_, k: string) => (vars[k] ?? "").toString()).replace(/\s+([,.!?])/g, "$1").replace(/ {2,}/g, " ")
    .replace(/(?<!\.)\.\.(?!\.)/g, ".").trim(); // a company name like "Water Co." can end a sentence
}
