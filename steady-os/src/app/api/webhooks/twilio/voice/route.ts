import { startCall } from "@/lib/own/inbound";
import { readTwilio, twiml, webhookUrl, xml } from "@/lib/messaging/twilio";

/** A customer is calling. Rings the forwarding phone, which has to press 1, so its voicemail can never swallow the call. */
export async function POST(req: Request) {
  const p = await readTwilio(req, "twilio/voice");
  if (!p) return new Response("invalid signature", { status: 403 });
  const call = await startCall(p);
  if (!call) return twiml("<Reject/>");
  if (!call.forwardTo) return twiml(`<Say>Thanks for calling ${xml(call.company)}. We can't pick up right now. We will get back to you soon.</Say>`);
  return twiml(`<Dial answerOnBridge="true" timeout="25" action="${xml(webhookUrl("twilio/voice/done"))}"><Number url="${xml(webhookUrl("twilio/voice/screen"))}">${call.forwardTo}</Number></Dial>`);
}
