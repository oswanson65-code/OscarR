import "server-only";
import { randomBytes } from "node:crypto";
import { env, requireEnv } from "@/lib/env";
import { GHL_SCOPES } from "@/lib/ghl/config";
import type { Tx } from "@/lib/db";
import { encrypt } from "@/lib/crypto";

export type TokenResponse = {
  access_token: string;
  refresh_token: string;
  expires_in: number;
  scope?: string;
  userType?: string;
  locationId?: string;
  companyId?: string;
  userId?: string;
};

export function redirectUri(): string {
  return new URL("/api/integrations/crm/callback", env().APP_URL).toString();
}

/** GoHighLevel client IDs look like "<appId>-<suffix>"; the app ID is also the version_id of its install link. */
export function appIdFromClientId(clientId: string): string {
  return clientId.split("-")[0];
}

/**
 * GoHighLevel's consent page is /v2/oauth/chooselocation and needs version_id. Without it the page fails with
 * "error.noAppVersionIdFound" / "No integration found with the id". This matches the app's own install link.
 */
export function buildAuthorizeUrl(state: string): string {
  const clientId = requireEnv("GHL_CLIENT_ID");
  const url = new URL("/v2/oauth/chooselocation", env().GHL_AUTH_BASE);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("redirect_uri", redirectUri());
  url.searchParams.set("client_id", clientId);
  url.searchParams.set("scope", GHL_SCOPES.join(" "));
  url.searchParams.set("state", state);
  url.searchParams.set("version_id", env().GHL_APP_VERSION_ID || appIdFromClientId(clientId));
  return url.toString();
}

export function newState(): string {
  return randomBytes(24).toString("base64url");
}

async function tokenRequest(params: Record<string, string>): Promise<TokenResponse> {
  const res = await fetch(new URL("/oauth/token", env().GHL_API_BASE), {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
    body: new URLSearchParams({
      client_id: requireEnv("GHL_CLIENT_ID"),
      client_secret: requireEnv("GHL_CLIENT_SECRET"),
      user_type: "Location",
      ...params,
    }),
  });
  const text = await res.text();
  if (!res.ok) {
    // Never include the response body verbatim: it can echo credentials.
    throw new TokenError(res.status, `GoHighLevel token request failed with HTTP ${res.status}`);
  }
  const json = JSON.parse(text) as TokenResponse;
  if (!json.access_token || !json.refresh_token) throw new TokenError(500, "GoHighLevel returned no tokens");
  return json;
}

export class TokenError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

export function exchangeCode(code: string) {
  return tokenRequest({ grant_type: "authorization_code", code, redirect_uri: redirectUri() });
}

export function refreshToken(refresh: string) {
  return tokenRequest({ grant_type: "refresh_token", refresh_token: refresh });
}

/** Saves a token pair. Refresh tokens are single-use, so this must run in the same transaction that consumed the old one. */
export async function storeTokens(tx: Tx, connectionId: string, t: TokenResponse) {
  const expiresAt = new Date(Date.now() + Math.max(60, t.expires_in - 60) * 1000);
  await tx`
    insert into integration_secrets (connection_id, access_token_enc, refresh_token_enc, access_token_expires_at, refresh_lock_until, updated_at)
    values (${connectionId}, ${encrypt(t.access_token)}, ${encrypt(t.refresh_token)}, ${expiresAt}, null, now())
    on conflict (connection_id) do update set
      access_token_enc = excluded.access_token_enc,
      refresh_token_enc = excluded.refresh_token_enc,
      access_token_expires_at = excluded.access_token_expires_at,
      refresh_lock_until = null,
      updated_at = now()`;
}
