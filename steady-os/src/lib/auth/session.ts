import "server-only";
import { cookies } from "next/headers";
import { createHmac, timingSafeEqual } from "node:crypto";
import { devAuthAllowed, env } from "@/lib/env";
import { supabaseServer } from "@/lib/supabase/server";

export const DEV_SESSION_COOKIE = "steady_dev_session";

/**
 * Returns the signed-in user's id, or null.
 * Production: Supabase Auth verifies the JWT in the session cookie (getClaims checks the signature).
 * Local development only: AUTH_MODE=dev with a localhost APP_URL allows picking a seeded user, signed with
 * an HMAC so the cookie cannot be forged. It is refused on Vercel and on any non-localhost URL.
 */
export async function getSessionUserId(): Promise<string | null> {
  if (env().AUTH_MODE === "dev") {
    if (!devAuthAllowed()) return null;
    const raw = (await cookies()).get(DEV_SESSION_COOKIE)?.value;
    return raw ? verifyDevToken(raw) : null;
  }
  if (!env().NEXT_PUBLIC_SUPABASE_URL || !env().NEXT_PUBLIC_SUPABASE_ANON_KEY) return null;
  const supabase = await supabaseServer();
  const { data, error } = await supabase.auth.getClaims();
  if (error || !data?.claims?.sub) return null;
  return data.claims.sub;
}

function devSecret(): string {
  return env().ENCRYPTION_KEY ?? "local-dev-only-secret"; // dev sign-in only; never used on Vercel
}

export function signDevToken(userId: string): string {
  const exp = Date.now() + 12 * 3600_000;
  const body = `${userId}.${exp}`;
  const mac = createHmac("sha256", devSecret()).update(body).digest("base64url");
  return `${body}.${mac}`;
}

export function verifyDevToken(token: string): string | null {
  const [userId, exp, mac] = token.split(".");
  if (!userId || !exp || !mac) return null;
  const expected = createHmac("sha256", devSecret()).update(`${userId}.${exp}`).digest("base64url");
  const a = Buffer.from(mac);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  if (Number(exp) < Date.now()) return null;
  return /^[0-9a-f-]{36}$/i.test(userId) ? userId : null;
}
