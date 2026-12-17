import "server-only";
import { withSystem, type Tx } from "@/lib/db";
import { ghlFor, GhlApiError } from "@/lib/ghl/client";
import { PLAYBOOKS, suggestPlaybook, type PlaybookId } from "@/lib/workflows/playbooks";

type Any = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

export const MISSING_SCOPE_MESSAGE =
  "GoHighLevel refused to list workflows. Add the workflows.readonly scope to the Steady OS app in the GoHighLevel developer portal, then reconnect GoHighLevel on the Integrations page.";

/**
 * Reads the workflow list from GoHighLevel into ghl_workflows. New workflows get a suggested playbook from their
 * name (only once, so a person's change is never overwritten). Workflows that disappeared are marked removed.
 * A missing permission is recorded on the location instead of failing the job, so the page can explain it.
 */
export async function syncWorkflows(locationId: string): Promise<{ ok: boolean; total: number; added: number; error?: string }> {
  const client = await ghlFor(locationId);
  let list: Any[];
  try {
    const res = await client.request<{ workflows?: Any[] }>("GET", "/workflows/", { query: { locationId: client.ghlLocationId } });
    list = res?.workflows ?? [];
  } catch (e) {
    if (e instanceof GhlApiError && (e.status === 401 || e.status === 403)) {
      await withSystem((tx) => tx`update locations set ghl_workflows_error = ${MISSING_SCOPE_MESSAGE} where id = ${locationId}`);
      return { ok: false, total: 0, added: 0, error: MISSING_SCOPE_MESSAGE };
    }
    throw e;
  }
  const added = await withSystem((tx) => storeWorkflows(tx, locationId, list));
  return { ok: true, total: list.length, added };
}

/** Upserts the list (used by the sync and by tests). Returns how many workflows were new. */
export async function storeWorkflows(tx: Tx, locationId: string, list: Any[]): Promise<number> {
  let added = 0;
  const seen: string[] = [];
  for (const w of list) {
    if (!w?.id || !w?.name) continue;
    seen.push(String(w.id));
    const [row] = await tx<{ id: string; inserted: boolean }[]>`
      insert into ghl_workflows (location_id, ghl_id, name, status, ghl_version, ghl_updated_at, raw, synced_at, removed_at)
      values (${locationId}, ${String(w.id)}, ${String(w.name).slice(0, 300)}, ${String(w.status ?? "unknown")}, ${Number.isFinite(w.version) ? w.version : null},
        ${w.updatedAt ? new Date(w.updatedAt) : null}, ${tx.json(w)}, now(), null)
      on conflict (location_id, ghl_id) do update set name = excluded.name, status = excluded.status, ghl_version = excluded.ghl_version,
        ghl_updated_at = excluded.ghl_updated_at, raw = excluded.raw, synced_at = now(), removed_at = null
      returning id, (xmax = 0) as inserted`;
    if (row.inserted) {
      added++;
      const pb = suggestPlaybook(String(w.name));
      if (pb) await tx`insert into workflow_playbook_links (location_id, workflow_id, playbook) values (${locationId}, ${row.id}, ${pb}) on conflict do nothing`;
    }
  }
  await tx`update ghl_workflows set removed_at = now() where location_id = ${locationId} and removed_at is null and not (ghl_id = any(${seen}))`;
  await tx`update locations set ghl_workflows_synced_at = now(), ghl_workflows_error = null where id = ${locationId}`;
  await applyCoverage(tx, locationId);
  return added;
}

/**
 * Keeps Steady OS follow-up rules from doubling up with GoHighLevel: when a published workflow covers a playbook,
 * the overlapping rule is switched off and marked "handled in GoHighLevel". If that coverage goes away (the
 * workflow is unpublished, deleted or unmapped), a rule the map switched off is released again (still off, so a
 * person decides whether to turn it on). Rules a person marked by hand are left alone.
 */
export async function applyCoverage(tx: Tx, locationId: string) {
  const covered = new Set((await tx<{ playbook: PlaybookId }[]>`
    select distinct l.playbook from workflow_playbook_links l join ghl_workflows w on w.id = l.workflow_id
    where l.location_id = ${locationId} and w.status = 'published' and w.removed_at is null`).map((r) => r.playbook));
  for (const pb of PLAYBOOKS) {
    if (!pb.overlaps) continue;
    if (covered.has(pb.id)) {
      // An automation set to add contacts to a GoHighLevel workflow is the workflow's trigger, not a duplicate.
      await tx`update automations set handled_in_ghl = true, enabled = false, handled_source = 'workflow_map'
        where location_id = ${locationId} and template = ${pb.overlaps} and not handled_in_ghl
          and coalesce(config->>'action', 'message') = 'message'`;
    } else {
      await tx`update automations set handled_in_ghl = false, handled_source = null
        where location_id = ${locationId} and template = ${pb.overlaps} and handled_in_ghl and handled_source = 'workflow_map'`;
    }
  }
}
