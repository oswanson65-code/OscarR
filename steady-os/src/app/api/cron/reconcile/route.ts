import { NextResponse, type NextRequest } from "next/server";
import { cronAuthorized } from "@/lib/cron-auth";
import { withSystem } from "@/lib/db";
import { enqueue, enqueueRecompute } from "@/lib/jobs/queue";

/** Nightly: re-sync recently changed GoHighLevel data to repair any missed webhook, and refresh every action list. */
export async function GET(req: NextRequest) {
  if (!cronAuthorized(req.headers.get("authorization"))) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const day = new Date().toISOString().slice(0, 10);
  const conns = await withSystem((tx) => tx<{ location_id: string }[]>`
    select location_id from integration_connections where provider = 'gohighlevel' and status = 'connected' and location_id is not null`);
  for (const c of conns) {
    await enqueue("ghl.import", { entity: "users", cursor: null, mode: "reconcile" }, { locationId: c.location_id, idempotencyKey: `reconcile:${c.location_id}:${day}` });
    await enqueue("ghl.workflows.sync", {}, { locationId: c.location_id, idempotencyKey: `workflows:${c.location_id}:${day}` });
  }
  for (const c of await withSystem((tx) => tx<{ location_id: string }[]>`select location_id from integration_connections where provider = 'flyra' and status in ('connected', 'error')`)) {
    await enqueue("flyra.start", { force: true }, { locationId: c.location_id, idempotencyKey: `flyra:${c.location_id}:${day}` });
  }
  const locs = await withSystem((tx) => tx<{ id: string }[]>`select id from locations`);
  for (const l of locs) {
    await enqueueRecompute(l.id);
  }
  // Keep webhook payloads for 90 days (data retention).
  await withSystem((tx) => tx`delete from webhook_events where received_at < now() - interval '90 days'`);
  await withSystem((tx) => tx`delete from sync_runs where started_at < now() - interval '14 days'`);
  await withSystem((tx) => tx`delete from jobs where status = 'succeeded' and updated_at < now() - interval '14 days'`);
  return NextResponse.json({ queued: conns.length });
}
