/** Follow-up recommendation types. Client-safe. */
export const FOLLOW_UP_KINDS = {
  speed_to_lead: { label: "New lead, not contacted", why: "New leads contacted within minutes book far more often." },
  appointment_confirmation: { label: "Unconfirmed water test", why: "Confirming the day before protects the show rate." },
  no_show: { label: "No-show to recover", why: "A warm, no-pressure reschedule wins back many missed tests." },
  no_reply: { label: "Reached out, no reply yet", why: "A second, shorter touch two days later often gets the reply." },
  estimate: { label: "Estimate waiting on a decision", why: "Check in to answer questions; mention financing only if relevant." },
  reactivation: { label: "Old lead to reactivate", why: "Leads gone quiet 60 to 180 days ago can be worth a friendly check-in." },
} as const;
export type FollowUpKind = keyof typeof FOLLOW_UP_KINDS;
