"use server";
import { z } from "zod";
import { requireAction } from "@/lib/auth/context";
import { fail, refresh, type Result } from "@/lib/backoffice/action";
import { FlowError } from "@/lib/backoffice/flow";
import { encrypt } from "@/lib/crypto";
import { withSystem, withUser } from "@/lib/db";
import { FlyraClient, FlyraError } from "@/lib/flyra/client";
import { PART_NAMES, startSync, testKey } from "@/lib/flyra/sync";
import { logActivity } from "@/lib/integrations/status";

const keySchema = z.string().trim().min(1, "Paste the key from Flyra first").max(300).regex(/^flr_[A-Za-z0-9_-]{10,}$/, "That doesn't look like a Flyra key. It starts with flr_live_");

/** Tries the key with Flyra before storing it, so "Connected" is only ever shown for one that works. */
export async function connectFlyra(input: string): Promise<Result> {
  try {
    const ctx = await requireAction("integrations.manage");
    if (ctx.location.isDemo) throw new FlowError("This is the demo location. Switch to your real one to connect Flyra.");
    const key = keySchema.parse(input);
    const { ok, error } = await testKey(new FlyraClient(key));
    if (!ok.length) throw new FlowError(error ?? "Flyra did not accept this key.");
    const enc = encrypt(key);
    const id = await withSystem(async (tx) => {
      const [c] = await tx<{ id: string }[]>`
        insert into integration_connections (organization_id, location_id, provider, status, auth_type, scopes, connected_by, connected_at)
        values (${ctx.location.organizationId}, ${ctx.location.id}, 'flyra', 'connected', 'api_key', ${ok}, ${ctx.userId}, now())
        on conflict (provider, coalesce(location_id, '00000000-0000-0000-0000-000000000000'::uuid)) do update set
          status = 'connected', scopes = excluded.scopes, connected_by = excluded.connected_by, connected_at = now(), last_error = null, last_success_at = null returning id`;
      await tx`insert into integration_secrets (connection_id, access_token_enc) values (${c.id}, ${enc}) on conflict (connection_id) do update set access_token_enc = excluded.access_token_enc, updated_at = now()`;
      return c.id;
    });
    await logActivity(id, "info", `Connected. The key can read: ${ok.map((p) => PART_NAMES[p]).join(", ")}`);
    await withUser(ctx.userId, (tx) => tx`select write_audit(${ctx.location.id}, 'integration.connect', 'integration', 'flyra', null, null, null)`);
    await startSync(ctx.location.id, true);
    await refresh(ctx);
    return { ok: true, message: "Flyra is connected. Your records are coming in now." };
  } catch (e) { return fail(e instanceof FlyraError ? new FlowError(e.message) : e); }
}

export async function syncFlyra(): Promise<Result> {
  try {
    const ctx = await requireAction("integrations.manage");
    if (!(await startSync(ctx.location.id, true))) throw new FlowError("Flyra isn't connected.");
    await refresh(ctx);
    return { ok: true, message: "Refreshing from Flyra" };
  } catch (e) { return fail(e); }
}

/** Forgets the key. Records already here stay, and texts go back to the service used before. */
export async function disconnectFlyra(): Promise<Result> {
  try {
    const ctx = await requireAction("integrations.manage");
    await withSystem(async (tx) => {
      const [c] = await tx<{ id: string }[]>`update integration_connections set status = 'disconnected' where provider = 'flyra' and location_id = ${ctx.location.id} returning id`;
      if (!c) return;
      await tx`delete from integration_secrets where connection_id = ${c.id}`;
      await tx`update channel_settings set sms_via = 'gohighlevel' where location_id = ${ctx.location.id} and sms_via = 'flyra'`;
      await tx`insert into integration_activity (connection_id, level, message) values (${c.id}, 'warn', 'Disconnected by a user; the key was deleted')`;
    });
    await withUser(ctx.userId, (tx) => tx`select write_audit(${ctx.location.id}, 'integration.disconnect', 'integration', 'flyra', null, null, null)`);
    await refresh(ctx);
    return { ok: true, message: "Flyra is disconnected" };
  } catch (e) { return fail(e); }
}
