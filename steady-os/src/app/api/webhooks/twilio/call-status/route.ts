import { finishCall } from "@/lib/own/inbound";
import { readTwilio } from "@/lib/messaging/twilio";

/** The whole call is over. Only matters when the caller hung up while it was still ringing; otherwise it is already closed. */
export async function POST(req: Request) {
  const p = await readTwilio(req, "twilio/call-status");
  if (!p) return new Response("invalid signature", { status: 403 });
  if (["completed", "busy", "no-answer", "failed", "canceled"].includes(p.CallStatus ?? "")) await finishCall(p, false);
  return new Response(null, { status: 204 });
}
