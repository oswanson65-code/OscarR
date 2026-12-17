import "server-only";
import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import { supabasePublicConfig } from "@/lib/supabase/public-config";

/** Supabase client bound to the request's auth cookies. Used only for authentication, never for data access. */
export async function supabaseServer() {
  const cookieStore = await cookies();
  const cfg = supabasePublicConfig();
  if (!cfg) throw new Error("Supabase is not configured (NEXT_PUBLIC_SUPABASE_URL and a publishable key). See docs/setup.md.");
  return createServerClient(cfg.url, cfg.key, {
    cookies: {
      getAll: () => cookieStore.getAll(),
      setAll: (list) => {
        try {
          for (const { name, value, options } of list) cookieStore.set(name, value, options);
        } catch {
          // Called from a Server Component: the proxy refreshes the session instead.
        }
      },
    },
  });
}

/** Service-role client for Auth admin calls (creating invited users). Server only; never sent to the browser. */
export async function supabaseAdmin() {
  const { createClient } = await import("@supabase/supabase-js");
  const { env } = await import("@/lib/env");
  const e = env();
  if (!e.NEXT_PUBLIC_SUPABASE_URL || !e.SUPABASE_SERVICE_ROLE_KEY) return null;
  return createClient(e.NEXT_PUBLIC_SUPABASE_URL, e.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
}
