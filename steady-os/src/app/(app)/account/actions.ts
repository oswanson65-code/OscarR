"use server";
import { z } from "zod";
import { getAppContext } from "@/lib/auth/context";
import { withUser } from "@/lib/db";
import { env } from "@/lib/env";
import { fail } from "@/lib/hq/fail";
import { FlowError } from "@/lib/backoffice/flow";
import type { Result } from "@/lib/backoffice/action";
import { supabaseServer } from "@/lib/supabase/server";
import { revalidatePath } from "next/cache";

export async function saveName(name: string): Promise<Result> {
  try {
    const ctx = await getAppContext();
    if (!ctx) throw new FlowError("Sign in again first.");
    const n = z.string().trim().min(2, "Enter your name").max(120).parse(name);
    await withUser(ctx.userId, (tx) => tx`update profiles set full_name = ${n}, updated_at = now() where id = ${ctx.userId}`);
    revalidatePath("/", "layout");
    return { ok: true, message: "Name saved" };
  } catch (e) { return fail(e); }
}
export async function savePassword(password: string): Promise<Result> {
  try {
    const ctx = await getAppContext();
    if (!ctx) throw new FlowError("Sign in again first.");
    const p = z.string().min(10, "Use at least 10 characters").max(72, "That password is too long").parse(password);
    if (env().AUTH_MODE === "dev") throw new FlowError("Passwords aren't used in development.");
    const { error } = await (await supabaseServer()).auth.updateUser({ password: p });
    if (error) throw new FlowError(/reauth|recent|nonce/i.test(error.message) ? "Sign out, sign in again, then change it." : "Pick a different password.");
    return { ok: true, message: "Password changed" };
  } catch (e) { return fail(e); }
}
