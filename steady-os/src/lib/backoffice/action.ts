import "server-only";
import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { z } from "zod";
import { AuthzError, type AppContext } from "@/lib/auth/context";
import type { Tx } from "@/lib/db";
import { FlowError } from "@/lib/backoffice/flow";
import { enqueueRecompute } from "@/lib/jobs/queue";
import { rateLimit } from "@/lib/rate-limit";

/** What every back office and booking server action shares. */
export type Result = { ok: true; message?: string; href?: string } | { ok: false; error: string };

export function fail(e: unknown): Result {
  if (e instanceof AuthzError || e instanceof FlowError) return { ok: false, error: e.message };
  if (e instanceof z.ZodError) return { ok: false, error: [...new Set(e.issues.map((i) => i.message))].join(". ") };
  console.error(e);
  return { ok: false, error: "Something went wrong. Nothing was changed." };
}

export const audit = (tx: Tx, ctx: AppContext, action: string, entity: string, id: string, after: unknown) =>
  tx`select write_audit(${ctx.location.id}, ${action}, ${entity}, ${id}, null, ${tx.json(after as never)}, null)`;

export async function refresh(ctx: AppContext) {
  await enqueueRecompute(ctx.location.id);
  revalidatePath("/", "layout");
}

/** Public actions have no account to check, so each address gets a limited number of tries. */
export async function visitor(max = 20, name = "public") {
  const ip = (await headers()).get("x-forwarded-for")?.split(",")[0]?.trim() ?? null;
  if (!rateLimit(`${name}:${ip}`, max, 60_000)) throw new FlowError("Too many tries. Wait a minute and try again.");
  return ip;
}
