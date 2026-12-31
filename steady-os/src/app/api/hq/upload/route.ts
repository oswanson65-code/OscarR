import { requireAction } from "@/lib/auth/context";
import { devAuthAllowed } from "@/lib/env";
import { PATH, saveLocal } from "@/lib/hq/files";
import { MAX_FILE } from "@/lib/hq/types";

/** Development only. In production the browser sends files straight to private storage. */
export async function PUT(req: Request) {
  if (!devAuthAllowed()) return new Response("Not found", { status: 404 });
  const ctx = await requireAction("hq.edit").catch(() => null);
  if (!ctx) return new Response("Not allowed", { status: 403 });
  const p = new URL(req.url).searchParams.get("path") ?? "";
  const file = (await req.formData()).get("");
  if (!PATH.test(p) || !p.startsWith(ctx.organization.id) || !(file instanceof Blob) || file.size > MAX_FILE) return new Response("Bad request", { status: 400 });
  await saveLocal(p, Buffer.from(await file.arrayBuffer()));
  return Response.json({ ok: true });
}
