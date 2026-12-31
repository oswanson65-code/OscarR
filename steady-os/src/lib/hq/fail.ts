import "server-only";
import { fail as failed, type Result } from "@/lib/backoffice/action";
import { StorageMissing } from "@/lib/hq/files";

/** The database's own refusals are written for people. Anything else stays generic. */
export function fail(e: unknown): Result {
  const d = e as { code?: string; message?: string };
  if (["P0001", "42501", "23514"].includes(d?.code ?? "") && d.message && !/row-level|violates|permission denied|function/.test(d.message)) return { ok: false, error: `${d.message}.`.replace(/\.\.$/, ".") };
  if (d?.code === "42501") return { ok: false, error: "You do not have permission to do that." };
  if (e instanceof StorageMissing) return { ok: false, error: e.message };
  return failed(e);
}
