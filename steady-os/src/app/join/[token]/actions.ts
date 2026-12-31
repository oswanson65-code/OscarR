"use server";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { z } from "zod";
import { DEV_SESSION_COOKIE, signDevToken } from "@/lib/auth/session";
import { visitor } from "@/lib/backoffice/action";
import { withSystem } from "@/lib/db";
import { devAuthAllowed, env } from "@/lib/env";
import { openInvite } from "@/lib/hq/invite";
import { supabaseAdmin, supabaseServer } from "@/lib/supabase/server";

export type JoinState = { error?: string };
const form = z.object({ token: z.string(), name: z.string().trim().min(2, "Enter your name").max(120), password: z.string().min(10, "Use at least 10 characters for the password").max(72, "That password is too long") });

/** Turns an invitation into an account and signs the person in. No email has to arrive for this to work. */
export async function join(_: JoinState, data: FormData): Promise<JoinState> {
  try { await visitor(20, "join"); } catch { return { error: "Too many tries. Wait a few minutes and try again." }; }
  const v = form.safeParse(Object.fromEntries(data));
  if (!v.success) return { error: v.error.issues[0].message };
  const i = await openInvite(v.data.token);
  if (!i) return { error: "This link has expired or was already used. Ask for a new one." };
  if (i.known && !i.profile_id) return { error: "This email already has an account. Sign in instead." };

  if (env().AUTH_MODE === "dev" && devAuthAllowed()) {
    const id = await withSystem(async (tx) => {
      if (i.profile_id) { await tx`update invitations set accepted_at = now() where id = ${i.id}`; return i.profile_id; }
      return (await tx<{ id: string }[]>`insert into auth.users (email, raw_user_meta_data) values (${i.email}, ${tx.json({ full_name: v.data.name })}) returning id`)[0].id;
    });
    (await cookies()).set(DEV_SESSION_COOKIE, signDevToken(id), { httpOnly: true, sameSite: "lax", path: "/" });
    redirect("/");
  }
  const admin = await supabaseAdmin();
  if (!admin) return { error: "Sign-in isn't switched on for this app yet. Tell the person who invited you." };
  // The link is the proof here: it went to them from someone who may add people, and it works once.
  const r = i.profile_id ? await admin.auth.admin.updateUserById(i.profile_id, { password: v.data.password })
    : await admin.auth.admin.createUser({ email: i.email, password: v.data.password, email_confirm: true, user_metadata: { full_name: v.data.name } });
  if (r.error) {
    console.error("join failed", r.error.message);
    return { error: /password/i.test(r.error.message) ? "Pick a different password. That one is too easy to guess." : "That didn't work. Try again, or ask for a new link." };
  }
  if (i.profile_id) await withSystem((tx) => tx`update invitations set accepted_at = now() where id = ${i.id}`);
  const { error } = await (await supabaseServer()).auth.signInWithPassword({ email: i.email, password: v.data.password });
  redirect(error ? "/login" : "/");
}
