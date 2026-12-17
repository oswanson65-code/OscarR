/**
 * Guardrails for adding a contact to a GoHighLevel workflow. Pure, so the rules are unit tested and identical
 * for a person, Steady AI and automations. Checked when the request is made and again just before the call.
 */
import { PLAYBOOK_BY_ID, type PlaybookId } from "@/lib/workflows/playbooks";
import type { Check } from "@/lib/followup/compliance";

export const ENROLL_RULES = {
  /** Never add the same contact to the same workflow twice within this many days. */
  repeatDays: 30,
};

export type EnrollFacts = {
  contact: {
    ghlId: string | null;
    dnd: boolean;
    consent: Partial<Record<"sms" | "email" | "all", string>>;
    hasClosedDeal: boolean; // an opportunity won or lost
  };
  workflow: { name: string; status: string; removed: boolean };
  playbook: PlaybookId | null;
  activeInWorkflow: boolean;
  /** Days since this contact was last added to this workflow by Steady OS (null: never). */
  daysSinceLastInWorkflow: number | null;
  /** Name of another workflow for the same playbook the contact is in right now, if any. */
  activeSamePlaybook: string | null;
};

export function canEnroll(f: EnrollFacts): Check {
  const pb = f.playbook ? PLAYBOOK_BY_ID[f.playbook] : null;
  if (f.workflow.removed) return { ok: false, reason: `"${f.workflow.name}" no longer exists in GoHighLevel.` };
  if (f.workflow.status !== "published") {
    return { ok: false, reason: `"${f.workflow.name}" is a ${f.workflow.status} in GoHighLevel, so it would not run. Publish it there first.` };
  }
  if (pb && !pb.enrollable) {
    return { ok: false, reason: `${pb.name} workflows start from their own GoHighLevel trigger (${pb.ghlTrigger.replace(/\.$/, "")}), not by adding contacts.` };
  }
  if (!f.contact.ghlId) return { ok: false, reason: "This contact is not in GoHighLevel yet. Wait for the sync to finish." };
  if (f.contact.dnd) return { ok: false, reason: "The customer opted out of messages (Do Not Disturb in GoHighLevel)." };
  if (!pb || pb.sendsMessages) {
    const c = f.contact.consent;
    if (c.all === "revoked" || (c.sms === "revoked" && c.email === "revoked")) {
      return { ok: false, reason: "The customer revoked consent to be contacted." };
    }
  }
  if (f.activeInWorkflow) return { ok: false, reason: `Already in "${f.workflow.name}".` };
  if (f.daysSinceLastInWorkflow !== null && f.daysSinceLastInWorkflow < ENROLL_RULES.repeatDays) {
    return { ok: false, reason: `Added to "${f.workflow.name}" in the last ${ENROLL_RULES.repeatDays} days. Steady OS will not repeat it so soon.` };
  }
  if (f.activeSamePlaybook) {
    return { ok: false, reason: `Already in "${f.activeSamePlaybook}", which does the same job. Two at once would send duplicate messages.` };
  }
  if (pb?.stopOnClose && f.contact.hasClosedDeal) {
    return { ok: false, reason: `This customer's deal is already won or lost, and ${pb.name.toLowerCase()} stops at that point.` };
  }
  return { ok: true };
}

/** Why an active enrollment should be ended now, or null to leave it running. */
export function stopReason(e: { playbook: PlaybookId | null; enrolledAt: Date | null }, c: { dnd: boolean; consentRevoked: boolean; closedAt: Date | null }): string | null {
  if (c.dnd) return "Customer opted out (Do Not Disturb)";
  if (c.consentRevoked) return "Customer revoked consent";
  const pb = e.playbook ? PLAYBOOK_BY_ID[e.playbook] : null;
  if (pb?.stopOnClose && c.closedAt && e.enrolledAt && c.closedAt.getTime() >= e.enrolledAt.getTime()) return "Deal won or lost";
  return null;
}
