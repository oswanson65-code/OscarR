import "server-only";
import { withSystem } from "@/lib/db";
import { startSync } from "@/lib/flyra/sync";
import { enqueue, enqueueRecompute } from "@/lib/jobs/queue";

/**
 * Called after a page is served. Time-based tasks (a lead still waiting, a call due this afternoon) and the repair
 * sync would otherwise only refresh on the daily crons, so opening the app refreshes them when they are stale. The
 * update claims the slot, so many open tabs still cause one refresh.
 */
export async function freshenLocation(locationId: string) {
  await startSync(locationId); // Flyra keeps its own, shorter clock
  const claimed = await withSystem(async (tx) => {
    const actions = await tx`update locations set freshened_at = now()
      where id = ${locationId} and (freshened_at is null or freshened_at < now() - interval '10 minutes') returning id`;
    if (actions.length === 0) return { actions: false, sync: false };
    const sync = await tx`update locations l set reconciled_at = now()
      where l.id = ${locationId} and not l.is_demo and (l.reconciled_at is null or l.reconciled_at < now() - interval '2 hours')
        and exists (select 1 from integration_connections c where c.location_id = l.id and c.provider = 'gohighlevel' and c.status = 'connected')
      returning id`;
    return { actions: true, sync: sync.length > 0 };
  });
  if (claimed.sync) await enqueue("ghl.import", { entity: "users", cursor: null, mode: "reconcile" }, { locationId });
  if (claimed.actions) await enqueueRecompute(locationId);
  return claimed;
}
