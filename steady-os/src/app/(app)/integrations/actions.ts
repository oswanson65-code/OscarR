"use server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { requireAction } from "@/lib/auth/context";
import { withSystem, withUser } from "@/lib/db";
import { env } from "@/lib/env";
import { buildAuthorizeUrl, newState } from "@/lib/ghl/oauth";
import { enqueue } from "@/lib/jobs/queue";
import { logActivity } from "@/lib/integrations/status";
import { z } from "zod";

async function requireGhl() {
  const ctx = await requireAction("integrations.manage");
  if (!ctx.company.features.gohighlevel) throw new Error("GoHighLevel is switched off for this company.");
  return ctx;
}

export async function startGhlConnect() {
  const ctx = await requireGhl();
  if (!env().GHL_CLIENT_ID || !env().GHL_CLIENT_SECRET) throw new Error("GoHighLevel app credentials are not configured.");
  const state = newState();
  await withSystem((tx) => tx`
    insert into oauth_states (state, provider, location_id, profile_id, expires_at)
    values (${state}, 'gohighlevel', ${ctx.location.id}, ${ctx.userId}, now() + interval '10 minutes')`);
  redirect(buildAuthorizeUrl(state));
}

/** Fallback for setup and testing: uses GHL_PRIVATE_INTEGRATION_TOKEN from the server environment. No webhooks arrive this way. */
export async function connectWithPrivateToken(form: FormData) {
  const ctx = await requireGhl();
  if (!env().GHL_PRIVATE_INTEGRATION_TOKEN) throw new Error("GHL_PRIVATE_INTEGRATION_TOKEN is not set on the server.");
  const ghlLocationId = z.string().trim().regex(/^[A-Za-z0-9]{10,40}$/, "Enter the GoHighLevel location ID").parse(form.get("ghlLocationId"));
  const connId = await withSystem(async (tx) => {
    const [taken] = await tx`select 1 from locations where ghl_location_id = ${ghlLocationId} and id <> ${ctx.location.id}`;
    if (taken) throw new Error("That GoHighLevel location is already mapped to another Steady CRM location.");
    await tx`update locations set ghl_location_id = ${ghlLocationId} where id = ${ctx.location.id}`;
    const [c] = await tx<{ id: string }[]>`
      insert into integration_connections (organization_id, location_id, provider, status, auth_type, external_account_id, connected_by, connected_at)
      values (${ctx.location.organizationId}, ${ctx.location.id}, 'gohighlevel', 'connected', 'private_token', ${ghlLocationId}, ${ctx.userId}, now())
      on conflict (provider, coalesce(location_id, '00000000-0000-0000-0000-000000000000'::uuid)) do update set
        status = 'connected', auth_type = 'private_token', external_account_id = excluded.external_account_id, connected_at = now(), last_error = null
      returning id`;
    return c.id;
  });
  await logActivity(connId, "info", "Connected with a private integration token (no real-time webhooks)");
  await withUser(ctx.userId, (tx) => tx`select write_audit(${ctx.location.id}, 'integration.connect_private_token', 'integration', 'gohighlevel', null, null, null)`);
  await enqueue("ghl.import", { entity: "users", cursor: null, mode: "initial" }, { locationId: ctx.location.id, idempotencyKey: `initial-pit:${connId}:${Date.now()}` });
  await enqueue("ghl.workflows.sync", {}, { locationId: ctx.location.id, idempotencyKey: `workflows-pit:${connId}:${Date.now()}` });
  revalidatePath("/integrations");
}

export async function syncNow() {
  const ctx = await requireGhl();
  await enqueue("ghl.import", { entity: "users", cursor: null, mode: "reconcile" }, {
    locationId: ctx.location.id, idempotencyKey: `manual-sync:${ctx.location.id}:${Math.floor(Date.now() / 60_000)}`,
  });
  revalidatePath("/integrations");
}

export async function disconnectGhl() {
  const ctx = await requireAction("integrations.manage");
  const [c] = await withSystem(async (tx) => {
    const rows = await tx<{ id: string }[]>`
      update integration_connections set status = 'disconnected' where provider = 'gohighlevel' and location_id = ${ctx.location.id} returning id`;
    if (rows[0]) await tx`delete from integration_secrets where connection_id = ${rows[0].id}`;
    return rows;
  });
  if (c) await logActivity(c.id, "warn", "Disconnected by a user; stored tokens were deleted");
  await withUser(ctx.userId, (tx) => tx`select write_audit(${ctx.location.id}, 'integration.disconnect', 'integration', 'gohighlevel', null, null, null)`);
  revalidatePath("/integrations");
}
