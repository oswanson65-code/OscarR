import { receiveText } from "@/lib/own/inbound";
import { readTwilio, twiml } from "@/lib/messaging/twilio";

export async function POST(req: Request) {
  const p = await readTwilio(req, "twilio/sms");
  if (!p) return new Response("invalid signature", { status: 403 });
  await receiveText(p);
  return twiml(); // no automatic answer; Twilio itself confirms STOP
}
