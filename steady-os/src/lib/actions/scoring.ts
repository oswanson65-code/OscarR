/**
 * Daily action center prioritisation. Pure and deterministic so it can be unit tested and explained:
 * every point added comes with a human-readable reason shown on the task.
 *
 * score = base(kind) + urgency + intent + value, clamped to 0..100
 *   urgency: overdue tasks gain up to +20 (1 point per 15 minutes overdue); tasks due within 2 hours gain +10
 *   intent:  +10 when the customer's own words show buying or scheduling intent; +15 for a complaint
 *   value:   +1 per $1,000 of potential revenue, up to +10
 */
export type TaskKind =
  | "missed_call" | "customer_complaint" | "unanswered_message" | "new_lead" | "unconfirmed_appointment"
  | "no_show" | "overdue_follow_up" | "estimate_follow_up" | "appointment_today" | "hot_lead" | "call_again" | "custom"
  | "job_to_schedule" | "invoice_to_send" | "invoice_overdue";

export const TASK_GROUPS = { calls: "Calls", replies: "Replies", appointments: "Appointments", follow_ups: "Follow-ups", office: "Jobs and money" } as const;
export type TaskGroup = keyof typeof TASK_GROUPS;

export const TASK_KINDS: Record<TaskKind, { label: string; base: number; group: TaskGroup }> = {
  missed_call: { label: "Missed call", base: 70, group: "calls" },
  customer_complaint: { label: "Customer complaint", base: 70, group: "replies" },
  new_lead: { label: "New lead awaiting contact", base: 65, group: "calls" },
  unanswered_message: { label: "Unanswered message", base: 60, group: "replies" },
  hot_lead: { label: "High-intent lead", base: 55, group: "calls" },
  unconfirmed_appointment: { label: "Unconfirmed appointment", base: 50, group: "appointments" },
  call_again: { label: "Call again", base: 50, group: "calls" },
  no_show: { label: "No-show to recover", base: 50, group: "appointments" },
  overdue_follow_up: { label: "Overdue follow-up", base: 45, group: "follow_ups" },
  estimate_follow_up: { label: "Estimate follow-up", base: 40, group: "follow_ups" },
  appointment_today: { label: "Appointment today", base: 30, group: "appointments" },
  job_to_schedule: { label: "Job needs a time", base: 55, group: "office" },
  invoice_overdue: { label: "Overdue invoice", base: 50, group: "office" },
  invoice_to_send: { label: "Invoice to send", base: 45, group: "office" },
  custom: { label: "Follow-up task", base: 50, group: "follow_ups" },
};

const INTENT = /\b(price|pricing|cost|quote|estimate|install|schedule|book|appointment|available|when can|interested|softener|reverse osmosis|filter system)\b/i;
const COMPLAINT = /\b(complain|complaint|leak|leaking|broken|not working|unhappy|disappointed|refund|angry|terrible|worst)\b/i;

export function hasIntent(text: string | null | undefined) {
  return !!text && INTENT.test(text);
}
export function isComplaint(text: string | null | undefined) {
  return !!text && COMPLAINT.test(text);
}

export type ScoreInput = { kind: TaskKind; dueAt: Date | null; now: Date; text?: string | null; potentialValue?: number | null };

export function scoreTask(i: ScoreInput): { score: number; reasons: string[] } {
  const reasons: string[] = [];
  let score = TASK_KINDS[i.kind].base;
  reasons.push(`${TASK_KINDS[i.kind].label} (+${score})`);

  if (i.dueAt) {
    const minsOver = (i.now.getTime() - i.dueAt.getTime()) / 60_000;
    if (minsOver > 0) {
      const pts = Math.min(20, Math.floor(minsOver / 15));
      if (pts > 0) {
        score += pts;
        reasons.push(`Overdue by ${formatMinutes(minsOver)} (+${pts})`);
      }
    } else if (minsOver > -120) {
      score += 10;
      reasons.push("Due within 2 hours (+10)");
    }
  }
  if (i.kind !== "customer_complaint" && hasIntent(i.text)) {
    score += 10;
    reasons.push("Customer mentioned buying or scheduling (+10)");
  }
  if (i.kind === "customer_complaint" || isComplaint(i.text)) {
    if (i.kind !== "customer_complaint") {
      score += 15;
      reasons.push("Message reads like a complaint (+15)");
    }
  }
  if (i.potentialValue && i.potentialValue > 0) {
    const pts = Math.min(10, Math.floor(i.potentialValue / 1000));
    if (pts > 0) {
      score += pts;
      reasons.push(`$${Math.round(i.potentialValue).toLocaleString("en-US")} potential revenue (+${pts})`);
    }
  }
  return { score: Math.max(0, Math.min(100, score)), reasons };
}

export function formatMinutes(m: number) {
  if (m < 60) return `${Math.round(m)} min`;
  if (m < 48 * 60) return `${Math.round(m / 60)} h`;
  return `${Math.round(m / 1440)} days`;
}
