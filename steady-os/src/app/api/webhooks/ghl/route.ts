import { NextResponse, after, type NextRequest } from "next/server";
import { withSystem } from "@/lib/db";
import { env } from "@/lib/env";
import { GHL_WEBHOOK_KEYS_DEFAULT } from "@/lib/ghl/config";
import { parseKeyList, verifyGhlSignature } from "@/lib/ghl/webhook-verify";
import { sha256 } from "@/lib/crypto";
import { enqueue } from "@/lib/jobs/queue";
import { runWorker } from "@/lib/jobs/worker";
import { rateLimit } from "@/lib/rate-limit";

/**
 * GoHighLevel webhook receiver. Verifies the Ed25519 signature on the raw body, stores each event exactly once
 * (unique on webhookId), queues processing, and answers 200 quickly so GoHighLevel does not retry.
 */
export async function POST(req: NextRequest) {
  if (!rateLimit("ghl-webhook", 600, 60_000)) return NextResponse.json({ error: "rate limited" }, { status: 429 });
  const raw = await req.text();
  if (raw.length > 1_000_000) return NextResponse.json({ error: "payload too large" }, { status: 413 });

  const keys = parseKeyList(env().GHL_WEBHOOK_PUBLIC_KEYS, GHL_WEBHOOK_KEYS_DEFAULT);
  if (!verifyGhlSignature(raw, req.headers.get("x-ghl-signature"), keys)) {
    return NextResponse.json({ error: "invalid signature" }, { status: 401 });
  }

  let payload: Record<string, unknown>;
  try {
    payload = JSON.parse(raw);
  } catch {
    return NextResponse.json({ error: "invalid json" }, { status: 400 });
  }

  const eventId = String(payload.webhookId ?? payload.id ?? sha256(raw));
  const type = String(payload.type ?? "unknown");
  const locationRef = (payload.locationId as string | undefined) ?? null;

  const [row] = await withSystem((tx) => tx<{ id: number }[]>`
    insert into webhook_events (provider, event_id, event_type, location_ref, signature_valid, payload)
    values ('gohighlevel', ${eventId}, ${type}, ${locationRef}, true, ${tx.json(payload as never)})
    on conflict (provider, event_id) do nothing
    returning id`);

  if (!row) return NextResponse.json({ ok: true, duplicate: true });

  await enqueue("ghl.webhook", { eventId: row.id }, { idempotencyKey: `ghl.webhook:${row.id}` });
  // Process right after responding so changes appear within seconds; Cron picks up anything left over.
  after(() => runWorker({ budgetMs: 20_000 }).catch(() => undefined));
  return NextResponse.json({ ok: true });
}
