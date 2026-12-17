import "server-only";
import { hkdfSync, timingSafeEqual } from "node:crypto";
import { env } from "@/lib/env";

/**
 * Keys Steady OS needs but nobody should have to invent by hand. Each is taken from its own environment
 * variable when set; otherwise it is derived (HKDF-SHA256) from a server-only secret that the Vercel Supabase
 * integration already provides. Rotating that master secret means reconnecting GoHighLevel.
 */
function master(): string | null {
  const e = env();
  return e.SUPABASE_JWT_SECRET || null;
}

export function derive(label: string, bytes = 32): Buffer | null {
  const m = master();
  return m ? Buffer.from(hkdfSync("sha256", m, "steady-os", label, bytes)) : null;
}

/** 32-byte AES key for tokens at rest. ENCRYPTION_KEY may be base64 of 32 bytes or any passphrase of 24+ characters. */
export function encryptionKey(): Buffer {
  const raw = env().ENCRYPTION_KEY;
  if (raw) {
    const b = Buffer.from(raw, "base64");
    if (b.length === 32 && /^[A-Za-z0-9+/]+={0,2}$/.test(raw)) return b;
    if (raw.length < 24) throw new Error("ENCRYPTION_KEY must be 32 bytes base64, or a passphrase of at least 24 characters");
    return Buffer.from(hkdfSync("sha256", raw, "steady-os", "encryption-key-passphrase", 32));
  }
  const d = derive("token-encryption-v1");
  if (!d) throw new Error("ENCRYPTION_KEY is not configured (or SUPABASE_JWT_SECRET to derive it). See steady-os/docs/setup.md.");
  return d;
}

/** Secret for server-to-server worker calls. Vercel Cron itself only sends CRON_SECRET when that variable is set. */
export function internalSecrets(): string[] {
  const out: string[] = [];
  const c = env().CRON_SECRET;
  if (c) out.push(c);
  const d = derive("internal-worker-v1");
  if (d) out.push(d.toString("base64url"));
  return out;
}

export function bearerMatches(header: string | null, secrets: string[]): boolean {
  if (!header) return false;
  const a = Buffer.from(header);
  return secrets.some((s) => {
    const b = Buffer.from(`Bearer ${s}`);
    return a.length === b.length && timingSafeEqual(a, b);
  });
}
