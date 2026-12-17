import { NextResponse, type NextRequest } from "next/server";
import { withSystem, withUser } from "@/lib/db";
import { env } from "@/lib/env";
import { getAppContext } from "@/lib/auth/context";
import { exchangeCode, installedLocationIds, locationTokenFromCompany, storeTokens, type TokenResponse } from "@/lib/ghl/oauth";
import { enqueue } from "@/lib/jobs/queue";
import { logActivity } from "@/lib/integrations/status";

/**
 * OAuth callback from GoHighLevel. Checks the one-time state belongs to the signed-in user, exchanges the code,
 * stores encrypted tokens, maps the GoHighLevel sub-account to the Steady OS location, and queues the first import.
 */
export async function GET(req: NextRequest) {
  const back = (msg: string) => NextResponse.redirect(new URL(`/integrations?ghl=${encodeURIComponent(msg)}`, env().APP_URL));
  const code = req.nextUrl.searchParams.get("code");
  const state = req.nextUrl.searchParams.get("state");
  if (!code || !state) return back("missing_code");

  const ctx = await getAppContext();
  if (!ctx) return NextResponse.redirect(new URL("/login", env().APP_URL));

  const [st] = await withSystem((tx) => tx<{ location_id: string; profile_id: string }[]>`
    delete from oauth_states where state = ${state} and provider = 'gohighlevel' and expires_at > now()
    returning location_id, profile_id`);
  if (!st || st.profile_id !== ctx.userId) return back("invalid_state");
  if (!ctx.locations.some((l) => l.id === st.location_id)) return back("forbidden");

  let tokens: TokenResponse;
  try {
    tokens = await exchangeCode(code);
  } catch {
    return back("token_exchange_failed");
  }
  if (!tokens.locationId && tokens.userType === "Company" && tokens.companyId) {
    // Agency install: find the one sub-account it was installed on (or the one already mapped) and mint its Location token.
    try {
      const [mapped] = await withSystem((tx) => tx<{ ghl_location_id: string | null }[]>`
        select ghl_location_id from locations where id = ${st.location_id}`);
      let ghlLocationId = mapped?.ghl_location_id ?? null;
      if (!ghlLocationId) {
        const ids = await installedLocationIds(tokens);
        if (ids.length > 1) return back("choose_one_location");
        ghlLocationId = ids[0] ?? null;
      }
      if (!ghlLocationId) return back("not_a_location_install");
      tokens = await locationTokenFromCompany(tokens, ghlLocationId);
    } catch {
      return back("location_token_failed");
    }
  }
  if (!tokens.locationId) return back("not_a_location_install");

  const result = await withSystem(async (tx) => {
    const [loc] = await tx<{ ghl_location_id: string | null; organization_id: string }[]>`
      select ghl_location_id, organization_id from locations where id = ${st.location_id}`;
    if (loc.ghl_location_id && loc.ghl_location_id !== tokens.locationId) return "location_mismatch";
    const [taken] = await tx`select 1 from locations where ghl_location_id = ${tokens.locationId!} and id <> ${st.location_id}`;
    if (taken) return "already_mapped";
    await tx`update locations set ghl_location_id = ${tokens.locationId!} where id = ${st.location_id}`;
    const [conn] = await tx<{ id: string }[]>`
      insert into integration_connections (organization_id, location_id, provider, status, auth_type, external_account_id, scopes, connected_by, connected_at, last_error)
      values (${loc.organization_id}, ${st.location_id}, 'gohighlevel', 'connected', 'oauth', ${tokens.locationId!},
        ${(tokens.scope ?? "").split(" ").filter(Boolean)}, ${ctx.userId}, now(), null)
      on conflict (provider, coalesce(location_id, '00000000-0000-0000-0000-000000000000'::uuid)) do update set
        status = 'connected', auth_type = 'oauth', external_account_id = excluded.external_account_id, scopes = excluded.scopes,
        connected_by = excluded.connected_by, connected_at = now(), last_error = null
      returning id`;
    await storeTokens(tx, conn.id, tokens);
    return conn.id;
  });
  if (result === "location_mismatch" || result === "already_mapped") return back(result);

  await logActivity(result, "info", "Connected to GoHighLevel");
  await withUser(ctx.userId, (tx) => tx`select write_audit(${st.location_id}, 'integration.connect', 'integration', 'gohighlevel', null, ${tx.json({ ghlLocationId: tokens.locationId })}, null)`);
  await enqueue("ghl.import", { entity: "users", cursor: null, mode: "initial" }, { locationId: st.location_id, idempotencyKey: `initial:${result}:${Date.now()}` });
  await enqueue("ghl.workflows.sync", {}, { locationId: st.location_id, idempotencyKey: `workflows:${result}:${Date.now()}` });
  return back("connected");
}
