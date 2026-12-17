/**
 * Built-in follow-up automations. Client-safe (no queries). Each one watches for a condition and proposes a
 * message for a person to approve; none sends on its own. Turn one off and mark it "handled in GoHighLevel"
 * when a GoHighLevel workflow already does the same job, so customers never get duplicate messages.
 */
import type { FollowUpKind as FollowUpKindId } from "@/lib/followup/kinds";

export type AutomationConfig = {
  /** message: propose a Steady OS text or email. ghl_workflow: propose adding the contact to a GoHighLevel workflow, which then sends its own sequence. */
  action: "message" | "ghl_workflow";
  workflowId: string | null;
  channel: "auto" | "sms" | "email";
  template: string;
  subject: string;
  delayMinutes: number; // speed to lead only: wait this long for a person to reach out first
  maxPerRun: number;
};

export type AutomationTemplate = {
  id: FollowUpKindId;
  name: string;
  trigger: string;
  action: string;
  defaults: AutomationConfig;
};

const base = { action: "message" as const, workflowId: null, channel: "auto" as const, subject: "Following up from Steady Water Co.", delayMinutes: 0, maxPerRun: 20 };

export const AUTOMATION_TEMPLATES: AutomationTemplate[] = [
  {
    id: "speed_to_lead",
    name: "New lead acknowledgment",
    trigger: "A new lead has not been called, texted or emailed after the wait time.",
    action: "Propose a short, friendly text offering the free in-home water test.",
    defaults: { ...base, delayMinutes: 10, template: "Hi {first_name}, this is Steady Water Co. Thanks for reaching out! We offer a free in-home water test. What day works best for a quick visit? Reply STOP to opt out." },
  },
  {
    id: "appointment_confirmation",
    name: "Water test confirmation",
    trigger: "A water test in the next 48 hours is still unconfirmed.",
    action: "Propose a confirmation text with the appointment time.",
    defaults: { ...base, template: "Hi {first_name}, this is Steady Water Co. confirming your free water test on {appointment_time}. Reply YES to confirm, or tell us a time that works better." },
  },
  {
    id: "no_show",
    name: "No-show recovery",
    trigger: "A customer missed their appointment in the last 10 days and has not rebooked.",
    action: "Propose a warm, no-pressure reschedule message.",
    defaults: { ...base, template: "Hi {first_name}, sorry we missed you for your water test. No problem at all! Would you like to pick a new time? Just reply with a day that works." },
  },
  {
    id: "no_reply",
    name: "Second touch after no reply",
    trigger: "We reached out 2 to 14 days ago and the lead has not replied or booked.",
    action: "Propose one short follow-up. Frequency limits stop it after three unanswered messages a week.",
    defaults: { ...base, template: "Hi {first_name}, just following up from Steady Water Co. Happy to answer any questions about your water or book your free test whenever it suits you." },
  },
  {
    id: "estimate",
    name: "Estimate check-in",
    trigger: "An estimate has waited more than 3 days with no conversation.",
    action: "Propose a check-in offering to answer questions.",
    defaults: { ...base, template: "Hi {first_name}, checking in on the water treatment recommendation we put together for your home. Any questions I can answer? Steady Water Co." },
  },
  {
    id: "reactivation",
    name: "Old lead reactivation",
    trigger: "A lead that never bought has been quiet for 60 to 180 days (at most once a month).",
    action: "Propose a friendly check-in.",
    defaults: { ...base, maxPerRun: 10, template: "Hi {first_name}, it's Steady Water Co. We're still offering free in-home water tests in your area if you'd like one. Just reply and we'll find a time. Reply STOP to opt out." },
  },
];

export const TEMPLATE_BY_ID = Object.fromEntries(AUTOMATION_TEMPLATES.map((t) => [t.id, t])) as Record<FollowUpKindId, AutomationTemplate>;

export function mergeConfig(id: FollowUpKindId, raw: unknown): AutomationConfig {
  const d = TEMPLATE_BY_ID[id].defaults;
  const r = (raw && typeof raw === "object" ? raw : {}) as Partial<AutomationConfig>;
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  return {
    action: r.action === "ghl_workflow" || r.action === "message" ? r.action : d.action,
    workflowId: typeof r.workflowId === "string" && uuid.test(r.workflowId) ? r.workflowId : null,
    channel: r.channel === "sms" || r.channel === "email" || r.channel === "auto" ? r.channel : d.channel,
    template: typeof r.template === "string" && r.template.trim() ? r.template.slice(0, 1000) : d.template,
    subject: typeof r.subject === "string" && r.subject.trim() ? r.subject.slice(0, 200) : d.subject,
    delayMinutes: Number.isFinite(r.delayMinutes) ? Math.max(0, Math.min(1440, Number(r.delayMinutes))) : d.delayMinutes,
    maxPerRun: Number.isFinite(r.maxPerRun) ? Math.max(1, Math.min(100, Number(r.maxPerRun))) : d.maxPerRun,
  };
}
