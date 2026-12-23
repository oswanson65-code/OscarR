import { textStatus } from "@/lib/own/inbound";
import { readTwilio } from "@/lib/messaging/twilio";

export async function POST(req: Request) {
  const p = await readTwilio(req, "twilio/status");
  if (!p) return new Response("invalid signature", { status: 403 });
  await textStatus(p);
  return new Response(null, { status: 204 });
}
