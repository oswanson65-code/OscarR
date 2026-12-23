/**
 * The follow-up schedules Steady CRM runs itself, replacing the GoHighLevel workflows of the same purpose.
 * Client-safe (no queries). Calls are not listed here: the Today page already brings unreached leads back twice a day.
 */
import { withArticle, words, type Company } from "@/lib/company/profile";

export type ScheduleId = "new_lead" | "water_test" | "quote";
export type Step = { label: string; text: string };
export type Schedule = { name: string; replaces: string; when: string; stops: string; steps: Step[] };
/** The schedules with their standard messages, in one company's words. */
export function schedules(c: Company): Record<ScheduleId, Schedule> {
  const w = words(c);
  const pitch = c.profile.visitPitch ? ` ${c.profile.visitPitch}` : "";
  return {
    new_lead: {
      name: "New lead", replaces: "1.00 Speed to Lead", when: "Starts when a new lead comes in and runs for 14 days.",
      stops: "Stops when they reply, call, book, get an estimate, are reached by phone, or opt out.",
      steps: [
        { label: "Right away", text: `Hi {first_name}, this is {company}. Thanks for reaching out! We'd love to set up your ${w.offer}. What day works best? Reply STOP to opt out.` },
        { label: "Day 1", text: `Hi {first_name}, {company} here. Do you still want your ${w.freeVisit}?${pitch}` },
        { label: "Day 3", text: `Hi {first_name}, we have a few openings this week for ${w.freeVisits}. Would a morning or an afternoon be easier?` },
        { label: "Day 8", text: `Hi {first_name}, just checking in from {company}. Any questions about ${w.topic} I can answer?` },
        { label: "Day 11", text: `Hi {first_name}, we can still get your ${w.freeVisit} on the calendar. Want me to send some times?` },
        { label: "Day 14", text: `Hi {first_name}, this is my last note for now. If you'd like your ${w.freeVisit} later, just reply here. {company}` },
      ],
    },
    water_test: {
      name: `${w.Visit} booked`, replaces: "2.00 Water Test Booked", when: `Starts when ${withArticle(w.visit)} is booked.`,
      stops: "Stops when the visit is cancelled. Moving it starts the reminders again for the new time.",
      steps: [
        { label: "When booked", text: `Hi {first_name}, your ${w.freeVisit} with {company} is set for {time}. Reply here if you need to change it.` },
        { label: "The day before", text: `Hi {first_name}, a reminder that {company} is coming by {time} for your ${w.freeVisit}. See you then!` },
        { label: "2 hours before", text: `Hi {first_name}, we'll see you soon for your ${w.visit} at {clock}. {company}` },
      ],
    },
    quote: {
      name: "Estimate sent", replaces: "3.00 Quote Follow-up", when: `Starts when you send an estimate from ${c.product} and runs for 14 days.`,
      stops: "Stops when they reply, call, approve, decline or opt out.",
      steps: [
        { label: "Day 1", text: "Hi {first_name}, did your estimate from {company} come through okay? Here it is again: {link}" },
        { label: "Day 3", text: "Hi {first_name}, any questions about your estimate? Happy to walk through the options. {link}" },
        { label: "Day 8", text: `Hi {first_name}, just checking in on your ${w.work}estimate. Is there anything you'd like changed? {link}` },
        { label: "Day 14", text: "Hi {first_name}, I'll leave your estimate with you. If you'd like to go ahead, you can approve it here: {link} {company}" },
      ],
    },
  };
}
export const SCHEDULE_IDS: ScheduleId[] = ["new_lead", "water_test", "quote"];

/** Days after the start for the day-based schedules. */
export const STEP_DAYS: Record<"new_lead" | "quote", number[]> = { new_lead: [0, 1, 3, 8, 11, 14], quote: [1, 3, 8, 14] };
/** How many messages each schedule has. */
export const STEP_COUNT: Record<ScheduleId, number> = { new_lead: 6, water_test: 3, quote: 4 };

export type FollowupConfig = Record<ScheduleId, { on: boolean; since: string | null; texts: string[] }>;

/** Saved settings on top of the defaults. A blank or missing text falls back to the standard one. */
export function followupConfig(raw: unknown, c: Company): FollowupConfig {
  const standard = schedules(c);
  const r = (raw && typeof raw === "object" ? raw : {}) as Partial<Record<ScheduleId, { on?: boolean; since?: string; texts?: string[] }>>;
  return Object.fromEntries(SCHEDULE_IDS.map((id) => [id, {
    on: r[id]?.on === true, since: r[id]?.since ?? null,
    texts: standard[id].steps.map((s, i) => r[id]?.texts?.[i]?.trim() || s.text),
  }])) as FollowupConfig;
}

/** The step due now for a day-based schedule: the latest one whose day has come, and the earlier ones it replaces. */
export function dueStep(days: number[], start: Date, now: Date, done: (step: number) => boolean): { step: number; missed: number[] } | null {
  const age = (now.getTime() - start.getTime()) / 86400_000;
  // A step more than two days late is dropped, so an outage never ends in a burst of old messages.
  const open = days.map((d, i) => ({ d, i })).filter(({ d, i }) => age >= d && !done(i));
  if (open.length === 0) return null;
  const last = open[open.length - 1];
  return age - last.d > 2 ? { step: -1, missed: open.map((o) => o.i) } : { step: last.i, missed: open.slice(0, -1).map((o) => o.i) };
}

/** Which water test message is due now, if any. */
export function dueVisitStep(bookedAt: Date, startsAt: Date, now: Date, done: (step: number) => boolean): number | null {
  const left = (startsAt.getTime() - now.getTime()) / 3600_000;
  const notice = (startsAt.getTime() - bookedAt.getTime()) / 3600_000;
  if (left <= 0.25) return null;
  if (!done(0) && left > 2) return 0;
  // Booked at short notice: the confirmation already said it all.
  if (left <= 2 && !done(2) && notice > 4) return 2;
  if (left <= 26 && left > 3 && !done(1) && notice > 30) return 1;
  return null;
}
