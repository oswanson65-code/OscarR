import { acceptCall } from "@/lib/own/inbound";
import { readTwilio, twiml } from "@/lib/messaging/twilio";

/** An empty answer lets the call through. */
export async function POST(req: Request) {
  const p = await readTwilio(req, "twilio/voice/accept");
  if (!p) return new Response("invalid signature", { status: 403 });
  if (p.Digits !== "1") return twiml("<Hangup/>");
  await acceptCall(p);
  return twiml();
}
