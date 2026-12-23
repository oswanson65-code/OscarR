import "server-only";
import { createHmac, timingSafeEqual } from "node:crypto";
import { env } from "@/lib/env";

/** Twilio, called over its REST API directly. Texts, and forwarding calls to a cell phone. */
export type TwilioParams = Record<string, string>;
export const webhookUrl = (path: string) => `${env().APP_URL.replace(/\/$/, "")}/api/webhooks/${path}`;

/** Twilio signs the full address plus every form field in name order, with the account's auth token. */
export function twilioSignature(url: string, params: TwilioParams, token: string) {
  const data = url + Object.keys(params).sort().map((k) => k + params[k]).join("");
  return createHmac("sha1", token).update(data, "utf8").digest("base64");
}

/** Reads a webhook and returns its fields, or null when it did not come from Twilio. */
export async function readTwilio(req: Request, path: string): Promise<TwilioParams | null> {
  const token = env().TWILIO_AUTH_TOKEN;
  const given = req.headers.get("x-twilio-signature");
  if (!token || !given) return null;
  const raw = await req.text();
  if (raw.length > 100_000) return null;
  const params = Object.fromEntries(new URLSearchParams(raw));
  const a = Buffer.from(given), b = Buffer.from(twilioSignature(webhookUrl(path), params, token));
  return a.length === b.length && timingSafeEqual(a, b) ? params : null;
}

export async function twilioRequest(method: "GET" | "POST", path: string, params: TwilioParams) {
  const e = env();
  const q = new URLSearchParams(params);
  return fetch(`${e.TWILIO_API_BASE}/2010-04-01/Accounts/${e.TWILIO_ACCOUNT_SID}/${path}${method === "GET" ? `?${q}` : ""}`, {
    method, body: method === "POST" ? q : undefined, signal: AbortSignal.timeout(15_000),
    headers: { Authorization: `Basic ${Buffer.from(`${e.TWILIO_ACCOUNT_SID}:${e.TWILIO_AUTH_TOKEN}`).toString("base64")}` },
  });
}

/** Points a number we own at this app, so nobody has to paste addresses into Twilio. Returns a plain reason when it can't. */
export async function connectNumber(phone: string): Promise<string | null> {
  try {
    const res = await twilioRequest("GET", "IncomingPhoneNumbers.json", { PhoneNumber: phone });
    if (res.status === 401) return "Twilio did not accept the account keys.";
    if (!res.ok) return "Twilio could not be reached. Try again in a minute.";
    const list = ((await res.json()) as { incoming_phone_numbers?: { sid: string; phone_number: string }[] }).incoming_phone_numbers ?? [];
    const n = list.find((x) => x.phone_number === phone);
    if (!n) return "That number is not in your Twilio account yet.";
    const set = await twilioRequest("POST", `IncomingPhoneNumbers/${n.sid}.json`, {
      SmsUrl: webhookUrl("twilio/sms"), SmsMethod: "POST", VoiceUrl: webhookUrl("twilio/voice"), VoiceMethod: "POST", StatusCallback: webhookUrl("twilio/call-status"), StatusCallbackMethod: "POST",
    });
    return set.ok ? null : "Twilio would not update that number.";
  } catch {
    return "Twilio could not be reached. Try again in a minute.";
  }
}

export const xml = (s: string) => s.replace(/[<>&'"]/g, (c) => `&#${c.charCodeAt(0)};`);
export const twiml = (inner = "") => new Response(`<?xml version="1.0" encoding="UTF-8"?><Response>${inner}</Response>`, { headers: { "Content-Type": "text/xml" } });
