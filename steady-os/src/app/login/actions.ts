"use server";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { z } from "zod";
import { devAuthAllowed, env } from "@/lib/env";
import { supabaseServer } from "@/lib/supabase/server";
import { DEV_SESSION_COOKIE, signDevToken } from "@/lib/auth/session";
import { rateLimit } from "@/lib/rate-limit";

export type LoginState = { error?: string; sent?: boolean };

async function limited() {
  const ip = (await headers()).get("x-forwarded-for")?.split(",")[0]?.trim() ?? "local";
  return !rateLimit(`login:${ip}`, 10, 10 * 60_000);
}

export async function passwordSignIn(_: LoginState, form: FormData): Promise<LoginState> {
  if (await limited()) return { error: "Too many attempts. Wait a few minutes and try again." };
  const parsed = z.object({ email: z.string().email(), password: z.string().min(8) }).safeParse(Object.fromEntries(form));
  if (!parsed.success) return { error: "Enter your email and a password of at least 8 characters." };
  const { error } = await (await supabaseServer()).auth.signInWithPassword(parsed.data);
  if (error) return { error: "That email and password do not match an account." };
  redirect("/");
}

export async function magicLink(_: LoginState, form: FormData): Promise<LoginState> {
  if (await limited()) return { error: "Too many attempts. Wait a few minutes and try again." };
  const parsed = z.object({ email: z.string().email() }).safeParse(Object.fromEntries(form));
  if (!parsed.success) return { error: "Enter a valid email address." };
  // shouldCreateUser: false — accounts are created by invitation only.
  await (await supabaseServer()).auth.signInWithOtp({
    email: parsed.data.email,
    options: { shouldCreateUser: false, emailRedirectTo: new URL("/auth/callback", env().APP_URL).toString() },
  });
  // Same answer whether or not the account exists, so the form cannot be used to discover accounts.
  return { sent: true };
}

export async function devSignIn(form: FormData) {
  if (!devAuthAllowed()) throw new Error("Development sign-in is disabled.");
  const id = z.string().uuid().parse(form.get("userId"));
  (await cookies()).set(DEV_SESSION_COOKIE, signDevToken(id), { httpOnly: true, sameSite: "lax", path: "/" });
  redirect("/");
}
