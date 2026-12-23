import "server-only";
import { env } from "@/lib/env";
import { twilioRequest, webhookUrl } from "@/lib/messaging/twilio";
import { publicUrl } from "@/lib/backoffice/flow";
import { unsubscribeToken } from "@/lib/own/unsubscribe";
import type { ChannelSettings } from "@/lib/own/settings";

export class SendError extends Error {
  constructor(message: string, public retryable: boolean, public o: { unconfirmed?: boolean; optedOut?: boolean } = {}) { super(message); }
  get unconfirmed() { return !!this.o.unconfirmed; }
  get optedOut() { return !!this.o.optedOut; }
}

export type Outgoing = { id: string; channel: string; contactId: string; phone: string | null; email: string | null; body: string; subject: string | null };
type Channels = Pick<ChannelSettings, "phoneNumber" | "emailFrom" | "emailReplyTo" | "mailingAddress">;

/** Sends through the location's own Twilio number or email domain. */
export const sendDirect = (s: Channels, m: Outgoing): Promise<{ id: string }> => (m.channel === "sms" ? sendText(s, m) : sendEmail(s, m));

async function sendText(s: Channels, m: Outgoing) {
  if (!env().TWILIO_ACCOUNT_SID || !env().TWILIO_AUTH_TOKEN || !s.phoneNumber) throw new SendError("Texting is not set up yet. Add the Twilio number in Settings.", false);
  if (!m.phone) throw new SendError("This contact has no phone number.", false);
  let res: Response;
  try {
    res = await twilioRequest("POST", "Messages.json", { To: m.phone, From: s.phoneNumber, Body: m.body, StatusCallback: webhookUrl("twilio/status") });
  } catch {
    // It may have gone out, and Twilio has no way to ask twice safely, so this is never repeated automatically.
    throw new SendError("Twilio did not confirm this text. Check there before trying again.", false, { unconfirmed: true });
  }
  const j = (await res.json().catch(() => ({}))) as { sid?: string; code?: number; message?: string };
  if (res.ok && j.sid) return { id: j.sid };
  if (j.code === 21610) throw new SendError("The customer opted out of texts.", false, { optedOut: true });
  if (res.ok || res.status >= 500) throw new SendError("Twilio did not confirm this text. Check there before trying again.", false, { unconfirmed: true });
  throw new SendError(`Twilio refused the text: ${j.message ?? res.status}`, res.status === 429);
}

async function sendEmail(s: Channels, m: Outgoing) {
  const key = env().RESEND_API_KEY;
  if (!key || !s.emailFrom) throw new SendError("Email is not set up yet. Add the sending address in Settings.", false);
  if (!m.email) throw new SendError("This contact has no email address.", false);
  const token = unsubscribeToken(m.contactId);
  const text = `${m.body}\n\n--\n${s.mailingAddress}\nStop these emails: ${publicUrl("u", token)}`;
  let res: Response;
  try {
    // The idempotency key makes a repeat within 24 hours harmless, so a timeout can simply be tried again.
    res = await fetch(`${env().RESEND_API_BASE}/emails`, {
      method: "POST", signal: AbortSignal.timeout(15_000),
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json", "Idempotency-Key": `message-${m.id}` },
      body: JSON.stringify({
        from: s.emailFrom, to: [m.email], subject: m.subject || "A message for you", text, reply_to: s.emailReplyTo ?? undefined,
        headers: { "List-Unsubscribe": `<${webhookUrl(`unsubscribe?t=${token}`)}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" },
      }),
    });
  } catch {
    throw new SendError("The email service did not answer.", true);
  }
  const j = (await res.json().catch(() => ({}))) as { id?: string; message?: string };
  if (res.ok && j.id) return { id: j.id };
  throw new SendError(`The email was refused: ${j.message ?? res.status}`, res.ok || res.status === 429 || res.status >= 500);
}
