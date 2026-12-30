import "server-only";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { devAuthAllowed } from "@/lib/env";
import { supabaseAdmin } from "@/lib/supabase/server";

/**
 * Uploaded files live in a private storage bucket that no visitor can read. The browser gets a one-time address to
 * send a file to, and a short-lived address to read one, each only after the database has agreed this person may.
 * On a developer's machine without Supabase they go to a folder instead.
 */
const BUCKET = "hq", LOCAL = path.join(process.cwd(), ".hq-files");
export const PATH = /^[0-9a-f-]{36}\/[0-9a-f-]{36}\/[\w.-]{1,120}$/;
const local = () => devAuthAllowed();
const localPath = (p: string) => { if (!PATH.test(p) || p.includes("..")) throw new Error("Bad file path"); return path.join(LOCAL, p); };

export class StorageMissing extends Error { constructor() { super("File storage isn't switched on for this app yet. Links and videos from YouTube, Loom or Google Drive work without it."); } }

async function bucket() {
  const sb = await supabaseAdmin();
  if (!sb) throw new StorageMissing();
  return sb;
}

export async function uploadTicket(org: string, name: string): Promise<{ path: string; url: string }> {
  const clean = name.normalize("NFKD").replace(/[^\w.-]+/g, "-").replace(/\.{2,}/g, ".").slice(-100) || "file";
  const p = `${org}/${randomUUID()}/${clean}`;
  if (local()) return { path: p, url: `/api/hq/upload?path=${encodeURIComponent(p)}` };
  const sb = await bucket();
  let r = await sb.storage.from(BUCKET).createSignedUploadUrl(p);
  if (r.error) {
    // The first upload ever: make the bucket, private, and try again.
    await sb.storage.createBucket(BUCKET, { public: false });
    r = await sb.storage.from(BUCKET).createSignedUploadUrl(p);
  }
  if (r.error || !r.data) throw new Error(`Storage refused the upload: ${r.error?.message}`);
  return { path: p, url: r.data.signedUrl };
}

export async function fileExists(p: string): Promise<boolean> {
  if (!PATH.test(p)) return false;
  if (local()) return stat(localPath(p)).then(() => true, () => false);
  const { data } = await (await bucket()).storage.from(BUCKET).exists(p);
  return data;
}

/** An address that works for ten minutes, or the bytes themselves in development. */
export async function openFile(p: string, download: string | null): Promise<{ url: string } | { bytes: Buffer }> {
  if (local()) return { bytes: await readFile(localPath(p)) };
  const { data, error } = await (await bucket()).storage.from(BUCKET).createSignedUrl(p, 600, download ? { download } : undefined);
  if (error || !data) throw new Error(`Storage couldn't open the file: ${error?.message}`);
  return { url: data.signedUrl };
}

export async function saveLocal(p: string, bytes: Buffer) {
  if (!local()) throw new Error("Only for development");
  await mkdir(path.dirname(localPath(p)), { recursive: true });
  await writeFile(localPath(p), bytes);
}
