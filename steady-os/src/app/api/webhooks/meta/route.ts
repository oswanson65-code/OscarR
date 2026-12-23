import { fromMeta, metaReady, metaVerifyToken, receiveMetaWebhook } from "@/lib/own/meta";

/** Meta checks the address once by asking for its own challenge back. */
export async function GET(req: Request) {
  const q = new URL(req.url).searchParams;
  if (!metaReady() || q.get("hub.mode") !== "subscribe" || q.get("hub.verify_token") !== metaVerifyToken()) return new Response("not allowed", { status: 403 });
  return new Response(q.get("hub.challenge") ?? "", { headers: { "Content-Type": "text/plain", "X-Content-Type-Options": "nosniff" } });
}

export async function POST(req: Request) {
  const raw = await req.text();
  if (raw.length > 500_000 || !fromMeta(raw, req.headers.get("x-hub-signature-256"))) return new Response("invalid signature", { status: 403 });
  let body;
  try { body = JSON.parse(raw); } catch { return new Response("not JSON", { status: 400 }); }
  await receiveMetaWebhook(body);
  return Response.json({ ok: true });
}
