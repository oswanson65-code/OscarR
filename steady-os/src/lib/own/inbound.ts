import "server-only";
import { withSystem, type Tx } from "@/lib/db";
import { enqueueRecompute } from "@/lib/jobs/queue";
import { normalizePhone } from "@/lib/ghl/mappers";
import { ensureConversation } from "@/lib/ghl/store";
import { queueMessage } from "@/lib/backoffice/run";
import { notifyTeam } from "@/lib/backoffice/flow";
import { canMessage, fillTemplate, nextSendTime } from "@/lib/followup/compliance";
import { loadReach } from "@/lib/followup/recommend";
import { alertOwner } from "@/lib/own/alerts";
import { findOrCreateContact, optIn, optOut } from "@/lib/own/contacts";
import { loadChannels } from "@/lib/own/settings";

type Loc = { id: string; is_demo: boolean; timezone: string; qs: string; qe: string; company: string };
/** Which company a number belongs to. Every number maps to exactly one location. */
export async function locationForNumber(tx: Tx, phone: string): Promise<Loc | null> {
  const [l] = await tx<Loc[]>`select l.id, l.is_demo, l.timezone, l.quiet_hours_start::text as qs, l.quiet_hours_end::text as qe, coalesce(o.brand->>'displayName', o.name) as company
    from channel_settings s join locations l on l.id = s.location_id join organizations o on o.id = l.organization_id where s.phone_number = ${phone}`;
  return l ?? null;
}

const STOP = /^(stop|stopall|stop all|unsubscribe|cancel|end|quit|revoke|optout|opt out)[.!]*$/i;
const START = /^(start|unstop|yes start)[.!]*$/i;

/** Acts on STOP and START in a text that reached us another way. */
export async function noteKeyword(tx: Tx, contactId: string, body: string) {
  const word = body.trim();
  if (STOP.test(word)) await optOut(tx, contactId, "stop_keyword", { text: word.slice(0, 40) });
  else if (START.test(word)) await optIn(tx, contactId, { text: word.slice(0, 40) });
}

async function logInbound(tx: Tx, loc: Loc, m: { contactId: string; channel: "sms" | "call"; body: string | null; status: string; sid: string }) {
  const conv = await ensureConversation(tx, loc.id, null, m.contactId);
  const [row] = await tx<{ id: string }[]>`insert into messages (location_id, conversation_id, contact_id, channel, direction, body, status, sent_at, provider, provider_id)
    values (${loc.id}, ${conv}, ${m.contactId}, ${m.channel}, 'inbound', ${m.body}, ${m.status}, now(), 'twilio', ${m.sid})
    on conflict (provider, provider_id) where provider_id is not null do nothing returning id`;
  if (row) await tx`update conversations set last_message_at = now(), last_message_preview = left(${m.body ?? "Phone call"}, 200), last_message_direction = 'inbound', unread_count = unread_count + 1, status = 'open' where id = ${conv}`;
  return row?.id ?? null;
}

/** Stores a text from a customer exactly once, and acts on STOP and START. */
export async function receiveText(p: Record<string, string>) {
  const locationId = await withSystem(async (tx) => {
    const loc = await locationForNumber(tx, p.To);
    const from = normalizePhone(p.From ?? null);
    if (!loc || !from || !p.MessageSid) return null;
    const { id } = await findOrCreateContact(tx, loc.id, { phone: from, source: "Text message" });
    const media = Number(p.NumMedia ?? 0);
    const body = [p.Body?.trim(), media > 0 ? `[${media} picture${media === 1 ? "" : "s"}, open Twilio to see ${media === 1 ? "it" : "them"}]` : ""].filter(Boolean).join("\n");
    if (!(await logInbound(tx, loc, { contactId: id, channel: "sms", body, status: "received", sid: p.MessageSid }))) return null;
    const word = (p.Body ?? "").trim();
    if (p.OptOutType === "STOP" || STOP.test(word)) await optOut(tx, id, "stop_keyword", { text: word.slice(0, 40) });
    else if (p.OptOutType === "START" || START.test(word)) await optIn(tx, id, { text: word.slice(0, 40) });
    else {
      await notifyTeam(tx, loc.id, "conversations.reply", "message", "New text message", body.slice(0, 140), "/conversations");
      await alertOwner(tx, loc.id, "text", `Text from ${from}: ${body.slice(0, 200)}`);
    }
    return loc.id;
  });
  if (locationId) await enqueueRecompute(locationId);
}

/** Delivery updates arrive out of order, so a final answer is never replaced by an earlier step. */
export async function textStatus(p: Record<string, string>) {
  const to = { delivered: "delivered", undelivered: "failed", failed: "failed" }[p.MessageStatus ?? ""];
  if (!to || !p.MessageSid) return;
  await withSystem(async (tx) => {
    const [m] = await tx<{ location_id: string; contact_id: string }[]>`update messages set status = ${to} where provider = 'twilio' and provider_id = ${p.MessageSid} and direction = 'outbound' and status not in ('delivered', 'failed') returning location_id, contact_id`;
    if (m && p.ErrorCode === "21610") await optOut(tx, m.contact_id, "carrier", { sid: p.MessageSid });
    else if (m && to === "failed") await notifyTeam(tx, m.location_id, "conversations.reply", "message", "A text was not delivered", `The phone company returned code ${p.ErrorCode ?? "unknown"}.`, "/conversations");
  });
}

/** A call came in. Returns where to ring, or null when the number isn't one of ours. */
export async function startCall(p: Record<string, string>): Promise<{ company: string; forwardTo: string | null } | null> {
  return withSystem(async (tx) => {
    const loc = await locationForNumber(tx, p.To);
    if (!loc || !p.CallSid) return null;
    const from = normalizePhone(p.From ?? null);
    // A hidden caller ID arrives as a word or a placeholder number: ring through, with nobody to file it under.
    if (from && /^\+1[2-9]\d{9}$/.test(from)) {
      const { id } = await findOrCreateContact(tx, loc.id, { phone: from, source: "Phone call" });
      await logInbound(tx, loc, { contactId: id, channel: "call", body: null, status: "ringing", sid: p.CallSid });
    }
    return { company: loc.company, forwardTo: (await loadChannels(tx, loc.id)).forwardTo };
  });
}

/** Someone pressed 1. Recorded right away, so a call that was answered can never be taken for a missed one. */
export const acceptCall = (p: Record<string, string>) => finishCall({ CallSid: p.ParentCallSid ?? "" }, true);

/** How long an answered call lasted, known once it ends. */
export const callLength = (p: Record<string, string>) => withSystem((tx) => tx`update messages set call_duration_seconds = ${Number(p.DialCallDuration ?? 0)}
  where provider = 'twilio' and provider_id = ${p.CallSid ?? ""} and channel = 'call' and status = 'completed'`);

/**
 * Closes a call once. A missed one goes on the call-back list, and the caller gets the text back if that is on.
 * Both the end of ringing and the end of the call report here; whichever arrives first counts.
 */
export async function finishCall(p: Record<string, string>, answered: boolean, now = new Date()) {
  const locationId = await withSystem(async (tx) => {
    const [m] = await tx<{ id: string; location_id: string; contact_id: string }[]>`
      update messages set status = ${answered ? "completed" : "missed"}, body = ${answered ? "Phone call" : "Missed call"}
      where provider = 'twilio' and provider_id = ${p.CallSid ?? ""} and channel = 'call' and status = 'ringing' returning id, location_id, contact_id`;
    if (!m) return null;
    if (answered) {
      await tx`insert into contact_attempts (location_id, contact_id, outcome) values (${m.location_id}, ${m.contact_id}, 'reached')`;
      return m.location_id;
    }
    await notifyTeam(tx, m.location_id, "conversations.reply", "message", "Missed call", "Call them back as soon as you can.", "/conversations");
    await alertOwner(tx, m.location_id, "missed_call", `Missed call from ${normalizePhone(p.From ?? null) ?? "a customer"}. Call them back as soon as you can.`, now);
    const s = await loadChannels(tx, m.location_id);
    const loc = await locationForNumber(tx, p.To);
    if (!loc || !s.missedCallText || s.smsVia !== "twilio") return m.location_id;
    const reach = (await loadReach(tx, [m.contact_id])).get(m.contact_id)!;
    // They just called, so the only limits are opt-outs and one text back a day.
    const [recent] = await tx`select 1 from messages where contact_id = ${m.contact_id} and direction = 'outbound' and channel = 'sms' and sent_at > ${now}::timestamptz - interval '24 hours' limit 1`;
    if (recent || !canMessage({ ...reach, outboundSinceReply: [] }, "sms", now).ok) return m.location_id;
    const [c] = await tx<{ first_name: string | null }[]>`select first_name from contacts where id = ${m.contact_id}`;
    await queueMessage(tx, loc, { contactId: m.contact_id, channel: "sms", body: fillTemplate(s.missedCallText, { first_name: c.first_name ?? "there", company: loc.company }), sentBy: null, sendAt: nextSendTime(now, loc.timezone, loc.qs, loc.qe), now });
    return m.location_id;
  });
  if (locationId) await enqueueRecompute(locationId);
}
