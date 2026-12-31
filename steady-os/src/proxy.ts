import { NextResponse, type NextRequest } from "next/server";
import { createServerClient } from "@supabase/ssr";
import { supabasePublicConfig } from "@/lib/supabase/public-config";

/**
 * Optimistic check only: refreshes the Supabase session cookie and sends visitors without a session to /login.
 * Real authorization happens on the server for every page, action and query (and in Postgres RLS).
 */
const PUBLIC = [/^\/login/, /^\/auth\//, /^\/api\/webhooks\//, /^\/api\/cron\//, /^\/api\/integrations\/(crm|ghl)\/callback/, /^\/api\/health/,
  // A new employee's own invitation. The token is checked on the page and again when they press Start.
  /^\/join\/[\w-]{43}$/,
  // Estimate, invoice, visit and unsubscribe links customers open without an account. The long random token in the address is the key.
  /^\/(e|i|b|u)\/[\w-]{20,}$/,
  // The public booking page, only served when the location turned it on.
  /^\/book\/[a-z0-9-]{3,60}$/,
  // The website question form and the script that adds it to a website, also only while switched on.
  /^\/(ask|w)\/[\w-]{20,64}$/];

export async function proxy(req: NextRequest) {
  const path = req.nextUrl.pathname;
  const res = NextResponse.next({ request: req });
  const isPublic = PUBLIC.some((r) => r.test(path));

  if (process.env.AUTH_MODE === "dev") {
    if (!isPublic && !req.cookies.get("steady_dev_session")) return NextResponse.redirect(new URL("/login", req.url));
    return res;
  }

  const cfg = supabasePublicConfig();
  if (!cfg) return isPublic ? res : NextResponse.redirect(new URL("/login", req.url));
  const { url, key } = cfg;

  let response = res;
  const supabase = createServerClient(url, key, {
    cookies: {
      getAll: () => req.cookies.getAll(),
      setAll: (list) => {
        for (const { name, value } of list) req.cookies.set(name, value);
        response = NextResponse.next({ request: req });
        for (const { name, value, options } of list) response.cookies.set(name, value, options);
      },
    },
  });
  const { data } = await supabase.auth.getClaims();
  if (!data?.claims && !isPublic) return NextResponse.redirect(new URL("/login", req.url));
  return response;
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico)$).*)"],
};
