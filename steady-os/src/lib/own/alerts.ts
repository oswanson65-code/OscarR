import "server-only";
import { withSystem, type Tx } from "@/lib/db";
import { nextSendTime } from "@/lib/followup/compliance";
import { enqueue } from "@/lib/jobs/queue";
import { sendDirect } from "@/lib/messaging/send";
import type { AlertKind } from "@/lib/own/alert-kinds";
import { loadChannels, twilioReady } from "@/lib/own/settings";

/** Texts the owner's own cell about something worth knowing right away. At night it waits until quiet hours end. */
export async function alertOwner(tx: Tx, locationId: string, kind: AlertKind, text: string, now = new Date()) {
  const s = await loadChannels(tx, locationId);
  if (!s.alertPhone || !s.alerts.includes(kind) || s.smsVia !== "twilio" || !twilioReady()) return;
  const [l] = await tx<{ timezone: string; qs: string; qe: string; is_demo: boolean }[]>`select timezone, is_demo, quiet_hours_start::text as qs, quiet_hours_end::text as qe from locations where id = ${locationId}`;
  if (l.is_demo) return;
  await enqueue("own.alert", { text: text.replace(/\s+/g, " ").trim().slice(0, 300) }, { locationId, tx, runAfter: nextSendTime(now, l.timezone, l.qs, l.qe) });
}

export async function sendAlert(locationId: string, text: string) {
  const s = await withSystem((tx) => loadChannels(tx, locationId));
  if (!s.alertPhone || s.smsVia !== "twilio") return; // turned off since
  await sendDirect(s, { id: "alert", channel: "sms", contactId: "", phone: s.alertPhone, email: null, body: text, subject: null });
}
