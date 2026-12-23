import { readTwilio, twiml, webhookUrl, xml } from "@/lib/messaging/twilio";

/** Heard only by the person picking up the forwarded call. */
export async function POST(req: Request) {
  const p = await readTwilio(req, "twilio/voice/screen");
  if (!p) return new Response("invalid signature", { status: 403 });
  return twiml(`<Gather numDigits="1" timeout="8" action="${xml(webhookUrl("twilio/voice/accept"))}"><Say>Customer call. Press 1 to answer.</Say></Gather><Hangup/>`);
}
