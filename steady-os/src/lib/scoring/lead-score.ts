/**
 * Transparent, rules-based lead scoring (0 to 100). Pure and deterministic so it can be unit tested and explained:
 * every point comes with a human-readable reason that is shown next to the score.
 *
 * Signals are facts Steady OS already holds (what the customer wrote, whether they replied, their appointments,
 * pipeline stage, service area, past purchases). It deliberately never uses sensitive personal characteristics
 * or guesses about a customer's finances. Weights are configurable per location in Settings.
 * Predictive models can replace this later, once there is enough reliable conversion data.
 */
import { hasIntent } from "@/lib/actions/scoring";

export type ScoreSignals = {
  inboundTexts: string[];              // the customer's own recent messages (last 30 days)
  concerns: string | null;             // customer concerns recorded on the contact
  postalCode: string | null;
  serviceZips: string[];               // the location's service area; empty = not configured
  inboundLast30d: number;
  repliedAfterOutreach: boolean;       // an inbound message after our first outbound touch
  outboundAttemptsNoReply: number;     // outbound touches with no reply since (0 when they replied)
  upcomingAppointment: boolean;        // booked or confirmed sales appointment in the future
  showedAppointment: boolean;
  noShowWithoutRebook: boolean;
  estimateStage: boolean;              // open opportunity at Estimate sent, Follow-up required or Financing pending
  lostOpportunity: boolean;            // most recent opportunity closed lost
  previousCustomer: boolean;           // lifecycle customer or a won opportunity
  daysSinceLastInbound: number | null;
  optedOut: boolean;                   // DND or revoked consent on every channel
};

export const SCORE_FACTORS = {
  base: { label: "Starting score", points: 20 },
  intent: { label: "Customer asked about price, an install or booking", points: 15 },
  service: { label: "Asked about a specific system (softener, RO or whole-home)", points: 10 },
  in_area: { label: "Inside the service area", points: 5 },
  out_of_area: { label: "Outside the service area", points: -20 },
  engaged: { label: "Messaged us in the last 30 days (per message, up to 3)", points: 4 },
  replied: { label: "Replied after we reached out", points: 10 },
  unresponsive: { label: "No reply after 3 or more attempts", points: -10 },
  appointment_upcoming: { label: "Water test or appointment booked", points: 20 },
  appointment_showed: { label: "Completed a water test or appointment", points: 15 },
  no_show: { label: "Missed an appointment and has not rebooked", points: -10 },
  estimate: { label: "Has an open estimate", points: 15 },
  lost: { label: "Most recent opportunity was lost", points: -20 },
  previous_customer: { label: "Existing or previous customer", points: 10 },
  recent_2d: { label: "Last message within 2 days", points: 10 },
  recent_7d: { label: "Last message within 7 days", points: 5 },
  stale_30d: { label: "No message from them in over 30 days", points: -10 },
  opted_out: { label: "Opted out of messages", points: -25 },
} as const;
export type FactorId = keyof typeof SCORE_FACTORS;
export type Weights = Partial<Record<FactorId, number>>;
export type ScoreFactor = { id: FactorId; label: string; points: number };

const SERVICE = /\b(softener|soft water|reverse osmosis|\bro\b|drinking water system|whole[- ]?(home|house)|filtration system|iron filter|carbon filter|well water)\b/i;

export function mentionsService(text: string | null | undefined, words: RegExp = SERVICE) {
  return !!text && words.test(text);
}

/** A company's own list of words that show a lead wants something specific. Null when it has none. */
export function serviceWords(list: string): RegExp | null {
  const w = list.split(",").map((x) => x.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s+")).filter(Boolean);
  return w.length ? new RegExp(`(?<![\\p{L}\\p{N}])(${w.join("|")})(?![\\p{L}\\p{N}])`, "iu") : null;
}

export function defaultWeights(): Record<FactorId, number> {
  return Object.fromEntries(Object.entries(SCORE_FACTORS).map(([k, v]) => [k, v.points])) as Record<FactorId, number>;
}

/** Keeps only known factors with sane values, so a bad settings row can never break scoring. */
export function sanitizeWeights(raw: unknown): Weights {
  const out: Weights = {};
  if (!raw || typeof raw !== "object") return out;
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (k in SCORE_FACTORS && typeof v === "number" && Number.isFinite(v)) out[k as FactorId] = Math.max(-50, Math.min(50, Math.round(v)));
  }
  return out;
}

export function scoreLead(s: ScoreSignals, weights: Weights = {}, service?: RegExp | null, label = (text: string) => text): { score: number; factors: ScoreFactor[] } {
  const w = { ...defaultWeights(), ...weights };
  const factors: ScoreFactor[] = [];
  const add = (id: FactorId, times = 1) => {
    const points = w[id] * times;
    if (points !== 0) factors.push({ id, label: label(SCORE_FACTORS[id].label), points });
  };

  add("base");
  const words = [...s.inboundTexts, s.concerns ?? ""];
  if (words.some((t) => hasIntent(t))) add("intent");
  if (words.some((t) => mentionsService(t, service ?? undefined))) add("service");

  if (s.serviceZips.length > 0 && s.postalCode) {
    const zip = s.postalCode.trim().slice(0, 5);
    add(s.serviceZips.includes(zip) ? "in_area" : "out_of_area");
  }

  if (s.inboundLast30d > 0) add("engaged", Math.min(3, s.inboundLast30d));
  if (s.repliedAfterOutreach) add("replied");
  else if (s.outboundAttemptsNoReply >= 3) add("unresponsive");

  if (s.upcomingAppointment) add("appointment_upcoming");
  if (s.showedAppointment) add("appointment_showed");
  if (s.noShowWithoutRebook) add("no_show");
  if (s.estimateStage) add("estimate");
  if (s.lostOpportunity) add("lost");
  if (s.previousCustomer) add("previous_customer");

  if (s.daysSinceLastInbound !== null) {
    if (s.daysSinceLastInbound <= 2) add("recent_2d");
    else if (s.daysSinceLastInbound <= 7) add("recent_7d");
    else if (s.daysSinceLastInbound > 30) add("stale_30d");
  }
  if (s.optedOut) add("opted_out");

  const total = factors.reduce((t, f) => t + f.points, 0);
  return { score: Math.max(0, Math.min(100, Math.round(total))), factors };
}

export function scoreBand(score: number): { label: string; tone: "danger" | "warning" | "info" | "neutral" } {
  if (score >= 70) return { label: "Hot", tone: "danger" };
  if (score >= 50) return { label: "Warm", tone: "warning" };
  if (score >= 30) return { label: "Cool", tone: "info" };
  return { label: "Cold", tone: "neutral" };
}
