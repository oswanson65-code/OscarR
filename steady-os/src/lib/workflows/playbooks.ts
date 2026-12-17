/**
 * Follow-up playbooks: the customer journeys Steady Water Co. automates, each carried out by one or more
 * GoHighLevel workflows. Client-safe (no queries).
 *
 * GoHighLevel stays the place that sends texts and emails (its workflows hold the wording, waits and branches).
 * Steady OS maps each workflow to a playbook so the team can see what is covered, what is still a draft, and
 * what has no workflow at all; it can add a contact to a workflow (with consent and duplicate checks), and it
 * takes contacts out again when they opt out or the deal closes.
 */
import type { FollowUpKind } from "@/lib/followup/kinds";

export type PlaybookId =
  | "new_lead" | "missed_call" | "reply_alerts" | "appointment_reminders" | "no_show" | "test_result"
  | "estimate_follow_up" | "stop_on_close" | "job_booked" | "invoice" | "review_request" | "referral"
  | "stale_lead" | "reactivation" | "long_term_nurture" | "seasonal" | "follow_up_date" | "list_hygiene"
  | "opt_out" | "filter_reminder" | "membership_renewal" | "qualified_lead_signal";

export type Playbook = {
  id: PlaybookId;
  name: string;
  stage: "Speed to lead" | "Appointments" | "Sales" | "After the sale" | "Nurture" | "Compliance and data" | "Service";
  goal: string;
  /** How the workflow should start in GoHighLevel. Shown so the team can check the trigger is set. */
  ghlTrigger: string;
  /** Matched against workflow names to suggest a mapping on first sync. */
  match: RegExp;
  /** A Steady OS follow-up rule that does the same job. When a published workflow covers this playbook, that rule is switched to "handled in GoHighLevel" so customers never get both. */
  overlaps?: FollowUpKind;
  /** Take contacts out of these workflows when their opportunity is won or lost. */
  stopOnClose: boolean;
  /** Steady OS may add contacts to these workflows (the rest only make sense from their GoHighLevel trigger). */
  enrollable: boolean;
  sendsMessages: boolean;
};

export const PLAYBOOKS: Playbook[] = [
  {
    id: "new_lead", name: "New lead follow-up", stage: "Speed to lead",
    goal: "Reply within minutes, offer the free in-home water test, create a call task and keep trying until the lead books or goes quiet.",
    ghlTrigger: "Form submitted, Facebook or TikTok lead form, or contact created with a lead source tag.",
    match: /new (inbound )?(facebook|tiktok|lead|website)|new lead|fast ?5|claim offer|follow-?up to schedule/i,
    overlaps: "speed_to_lead", stopOnClose: true, enrollable: true, sendsMessages: true,
  },
  {
    id: "missed_call", name: "Missed call", stage: "Speed to lead",
    goal: "Text back right after a missed call and alert the team so someone calls back.",
    ghlTrigger: "Call status: missed (inbound).",
    match: /missed (inbound )?call/i, stopOnClose: false, enrollable: false, sendsMessages: true,
  },
  {
    id: "reply_alerts", name: "Customer replied alerts", stage: "Speed to lead",
    goal: "Tell the assigned person the moment a customer replies by text, email or Facebook.",
    ghlTrigger: "Customer replied (by channel).",
    match: /replied alert|inbound text alert/i, stopOnClose: false, enrollable: false, sendsMessages: false,
  },
  {
    id: "appointment_reminders", name: "Water test confirmation and reminders", stage: "Appointments",
    goal: "Confirm the booking, remind the day before and the morning of, so more water tests happen.",
    ghlTrigger: "Appointment booked or status confirmed in a water test calendar.",
    match: /appt confirmation|appointment confirmation|confirmation (&|and|\+) reminders|reminders/i,
    overlaps: "appointment_confirmation", stopOnClose: false, enrollable: false, sendsMessages: true,
  },
  {
    id: "no_show", name: "No-show and cancellation recovery", stage: "Appointments",
    goal: "A warm, no-pressure invitation to rebook after a missed or cancelled water test.",
    ghlTrigger: "Appointment status: no-show or cancelled.",
    match: /no ?show|cancell?ed|reschedule/i,
    overlaps: "no_show", stopOnClose: true, enrollable: true, sendsMessages: true,
  },
  {
    id: "test_result", name: "Water test result and pipeline update", stage: "Sales",
    goal: "When the consultant records the visit outcome, move the opportunity to the right stage.",
    ghlTrigger: "Result form submitted.",
    match: /result form|update opportunity/i, stopOnClose: false, enrollable: false, sendsMessages: false,
  },
  {
    id: "estimate_follow_up", name: "Estimate follow-up", stage: "Sales",
    goal: "Check the customer got the recommendation, answer questions, mention financing only when relevant, and stop when they decide.",
    ghlTrigger: "Opportunity moved to Estimate sent, or the Quoted tag is added.",
    match: /quote|quoted|estimate|post-call summary/i,
    overlaps: "estimate", stopOnClose: true, enrollable: true, sendsMessages: true,
  },
  {
    id: "stop_on_close", name: "Stop follow-up when won or lost", stage: "Sales",
    goal: "End every sales sequence as soon as the deal is won or lost.",
    ghlTrigger: "Opportunity status changed to won or lost.",
    match: /stop .*(won|lost)/i, stopOnClose: false, enrollable: false, sendsMessages: false,
  },
  {
    id: "job_booked", name: "Installation booked", stage: "After the sale",
    goal: "Introduce the installer, confirm the install date and alert the installer.",
    ghlTrigger: "Opportunity moved to Installation scheduled, or an installation appointment is booked.",
    match: /job booked|install/i, stopOnClose: false, enrollable: true, sendsMessages: true,
  },
  {
    id: "invoice", name: "Invoice sent and paid", stage: "After the sale",
    goal: "Send the invoice with a payment link, then a thank-you when it is paid.",
    ghlTrigger: "Invoice sent; invoice paid.",
    match: /invoice/i, stopOnClose: false, enrollable: false, sendsMessages: true,
  },
  {
    id: "review_request", name: "Review request", stage: "After the sale",
    goal: "Ask happy customers for a Google review a few days after installation; route unhappy answers to the owner.",
    ghlTrigger: "Opportunity won or installation completed; review survey submitted.",
    match: /review/i, stopOnClose: false, enrollable: true, sendsMessages: true,
  },
  {
    id: "referral", name: "Referrals", stage: "After the sale",
    goal: "Invite referrals from happy customers, contact referred friends, and thank the referrer when one converts.",
    ghlTrigger: "Referral form submitted; referral converted.",
    match: /referral/i, stopOnClose: false, enrollable: true, sendsMessages: true,
  },
  {
    id: "stale_lead", name: "Stale lead check-in", stage: "Nurture",
    goal: "One friendly attempt to restart the conversation with a lead that went quiet.",
    ghlTrigger: "Contact has had no activity for the set number of days.",
    match: /stale lead/i,
    overlaps: "no_reply", stopOnClose: true, enrollable: true, sendsMessages: true,
  },
  {
    id: "reactivation", name: "Database reactivation", stage: "Nurture",
    goal: "Reach old leads who never bought with a free water test offer, at most once.",
    ghlTrigger: "Added from Steady OS or a list, not automatically.",
    match: /reactivation|re-?engag/i,
    overlaps: "reactivation", stopOnClose: true, enrollable: true, sendsMessages: true,
  },
  {
    id: "long_term_nurture", name: "Long-term nurture", stage: "Nurture",
    goal: "Helpful monthly water education for people not ready yet, without pressure.",
    ghlTrigger: "Opportunity moved to Long-term nurture; month assignment workflows start the monthly series.",
    match: /nurture/i, stopOnClose: true, enrollable: true, sendsMessages: true,
  },
  {
    id: "seasonal", name: "Holidays and birthdays", stage: "Nurture",
    goal: "Light-touch greetings that keep the brand familiar.",
    ghlTrigger: "Date fields (birthday, holiday dates).",
    match: /birthday|happy |holiday/i, stopOnClose: false, enrollable: false, sendsMessages: true,
  },
  {
    id: "follow_up_date", name: "Follow-up date reminders", stage: "Sales",
    goal: "Remind the assigned person on the follow-up date the customer asked for.",
    ghlTrigger: "Follow-up date custom field reached.",
    match: /follow-?up date/i, stopOnClose: false, enrollable: false, sendsMessages: false,
  },
  {
    id: "list_hygiene", name: "Contact clean-up", stage: "Compliance and data",
    goal: "Flag contacts missing a name, email or phone so the record can be fixed.",
    ghlTrigger: "Contact created or updated.",
    match: /clean ?up|check\/update info/i, stopOnClose: false, enrollable: false, sendsMessages: false,
  },
  {
    id: "opt_out", name: "Opt-outs and bounces", stage: "Compliance and data",
    goal: "Set Do Not Disturb by channel on STOP, unsubscribe, bounce or complaint, and resubscribe only when the customer re-engages.",
    ghlTrigger: "Customer replied STOP; email unsubscribed, bounced or complained; customer re-engaged.",
    match: /unsubscribe|bounced|complain|\bdnd|resubscribe|customer stop/i, stopOnClose: false, enrollable: false, sendsMessages: false,
  },
  {
    id: "qualified_lead_signal", name: "Qualified lead signal to Meta", stage: "Compliance and data",
    goal: "Tell Meta which leads became qualified, so ads optimise for real customers instead of cheap leads.",
    ghlTrigger: "Opportunity moved to Qualified.",
    match: /meta .*qualified|qualified lead/i, stopOnClose: false, enrollable: false, sendsMessages: false,
  },
  {
    id: "filter_reminder", name: "Filter replacement reminders", stage: "Service",
    goal: "Remind customers when their filters are due, based on their installed equipment.",
    ghlTrigger: "Filter due date custom field (Steady OS will set it once equipment records arrive in Phase 4).",
    match: /filter/i, stopOnClose: false, enrollable: true, sendsMessages: true,
  },
  {
    id: "membership_renewal", name: "Membership renewal reminders", stage: "Service",
    goal: "Remind members before renewal and after a failed payment.",
    ghlTrigger: "Membership renewal date custom field (Phase 4).",
    match: /membership|renewal/i, stopOnClose: false, enrollable: true, sendsMessages: true,
  },
];

export const PLAYBOOK_BY_ID = Object.fromEntries(PLAYBOOKS.map((p) => [p.id, p])) as Record<PlaybookId, Playbook>;

export const isPlaybookId = (v: unknown): v is PlaybookId => typeof v === "string" && v in PLAYBOOK_BY_ID;

/**
 * The playbook a workflow most likely belongs to, by its name, or null. Order matters: the first playbook whose
 * pattern matches wins, so specific journeys (missed call, opt-outs, stop on close) are listed before broad ones.
 */
const MATCH_ORDER: PlaybookId[] = [
  "opt_out", "stop_on_close", "qualified_lead_signal", "missed_call", "reply_alerts", "follow_up_date", "list_hygiene",
  "test_result", "no_show", "appointment_reminders", "job_booked", "invoice", "review_request", "referral",
  "estimate_follow_up", "stale_lead", "reactivation", "seasonal", "new_lead", "long_term_nurture",
  "filter_reminder", "membership_renewal",
];

export function suggestPlaybook(workflowName: string): PlaybookId | null {
  for (const id of MATCH_ORDER) if (PLAYBOOK_BY_ID[id].match.test(workflowName)) return id;
  return null;
}

/** Link to a workflow in the GoHighLevel workflow builder. */
export function workflowUrl(ghlLocationId: string | null, ghlWorkflowId: string) {
  return ghlLocationId ? `https://app.gohighlevel.com/v2/location/${encodeURIComponent(ghlLocationId)}/automation/workflow/${encodeURIComponent(ghlWorkflowId)}` : null;
}
