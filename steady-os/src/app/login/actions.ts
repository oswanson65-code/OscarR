"use server";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { z } from "zod";
import { devAuthAllowed, env } from "@/lib/env";
import { supabaseAdmin, supabaseServer } from "@/lib/supabase/server";
import { withSystem } from "@/lib/db";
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
  // Accounts exist only by invitation: an invited person's account is created here on their first request,
  // then everyone gets the same email link (shouldCreateUser: false).
  await createInvitedAccount(parsed.data.email).catch((e) => console.error("invited account creation failed", e));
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

/** Creates the Supabase Auth user for an email with a pending invitation and no account yet. */
async function createInvitedAccount(rawEmail: string) {
  const email = rawEmail.trim().toLowerCase();
  const [row] = await withSystem((tx) => tx<{ invited: boolean; has_account: boolean }[]>`
    select exists (select 1 from invitations where email = ${email} and accepted_at is null and profile_id is null and (expires_at is null or expires_at > now())) as invited,
           exists (select 1 from profiles where email = ${email}) as has_account`);
  if (!row?.invited || row.has_account) return;
  const admin = await supabaseAdmin();
  if (!admin) return;
  // email_confirm: they prove the address by clicking the sign-in link that follows.
  await admin.auth.admin.createUser({ email, email_confirm: true });
}
