/**
 * Decides whether a GoHighLevel contact is really a lead. GoHighLevel makes a contact for every address that emails
 * the business, so receipts, newsletters and teammates end up next to homeowners. Kept deliberately narrow: only
 * clear cases are set aside, a phone number, deal or appointment always keeps the contact, and people can override it.
 */
export type ClassifyInput = {
  name: string | null;
  email: string | null;
  phone: string | null;
  hasDeal: boolean;
  hasAppointment: boolean;
  isTeam: boolean;
};

const AUTOMATED = /^(?:.*[._+-])?(?:no-?reply|do-?not-?reply|mailer-daemon|postmaster|bounces?)(?:[._+-].*)?$|^(?:notifications?|notify|newsletters?|billing|invoices?|receipts?|alerts?|statements?)(?:[+._-].*)?$/i;

/** Returns why the contact is not a lead, or null when it should be treated as one. */
export function notLeadReason(c: ClassifyInput): string | null {
  if (/\(example\)/i.test(c.name ?? "")) return "GoHighLevel sample contact";
  if (c.hasDeal || c.hasAppointment) return null;
  if (c.isTeam) return "Team member";
  if (!c.phone && c.email && AUTOMATED.test(c.email.split("@")[0])) return "Automated sender";
  return null;
}
