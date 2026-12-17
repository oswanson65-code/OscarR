import { NextResponse, type NextRequest } from "next/server";
import { supabaseServer } from "@/lib/supabase/server";
import { env } from "@/lib/env";

/** Completes magic-link and invitation sign-ins (PKCE code exchange). */
export async function GET(req: NextRequest) {
  const code = req.nextUrl.searchParams.get("code");
  const base = env().APP_URL;
  if (!code) return NextResponse.redirect(new URL("/login?error=missing_code", base));
  const { error } = await (await supabaseServer()).auth.exchangeCodeForSession(code);
  return NextResponse.redirect(new URL(error ? "/login?error=link_expired" : "/", base));
}
