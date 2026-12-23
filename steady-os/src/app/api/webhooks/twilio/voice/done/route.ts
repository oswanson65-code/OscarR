import { callLength, finishCall } from "@/lib/own/inbound";
import { readTwilio, twiml } from "@/lib/messaging/twilio";

/** Ringing ended. The phone may have picked up without pressing 1, so what counts is whether the two sides were joined. */
export async function POST(req: Request) {
  const p = await readTwilio(req, "twilio/voice/done");
  if (!p) return new Response("invalid signature", { status: 403 });
  const answered = p.DialBridged !== undefined ? p.DialBridged === "true" : p.DialCallStatus === "completed" && Number(p.DialCallDuration ?? 0) > 0;
  await finishCall(p, answered);
  if (answered) await callLength(p);
  return twiml(answered ? "<Hangup/>" : "<Say>Sorry we missed you. We will get back to you soon.</Say>");
}
