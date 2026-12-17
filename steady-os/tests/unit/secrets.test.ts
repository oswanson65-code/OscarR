import { afterEach, describe, expect, it, vi } from "vitest";

async function fresh(vars: Record<string, string | undefined>) {
  vi.resetModules();
  for (const [k, v] of Object.entries(vars)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  return import("@/lib/secrets");
}
const saved = { ENCRYPTION_KEY: process.env.ENCRYPTION_KEY, SUPABASE_JWT_SECRET: process.env.SUPABASE_JWT_SECRET, CRON_SECRET: process.env.CRON_SECRET };
afterEach(() => fresh(saved));

describe("derived secrets", () => {
  it("uses a base64 32-byte ENCRYPTION_KEY as is", async () => {
    const k = Buffer.alloc(32, 3).toString("base64");
    const s = await fresh({ ENCRYPTION_KEY: k, SUPABASE_JWT_SECRET: undefined });
    expect(s.encryptionKey().equals(Buffer.alloc(32, 3))).toBe(true);
  });

  it("accepts a long passphrase and rejects a short one", async () => {
    let s = await fresh({ ENCRYPTION_KEY: "correct horse battery staple steady", SUPABASE_JWT_SECRET: undefined });
    expect(s.encryptionKey()).toHaveLength(32);
    s = await fresh({ ENCRYPTION_KEY: "short", SUPABASE_JWT_SECRET: undefined });
    expect(() => s.encryptionKey()).toThrow(/24 characters/);
  });

  it("derives a stable key from the Supabase JWT secret when no key is set, different per purpose", async () => {
    const s = await fresh({ ENCRYPTION_KEY: undefined, SUPABASE_JWT_SECRET: "jwt-secret-from-supabase-integration" });
    const a = s.encryptionKey();
    expect(a).toHaveLength(32);
    expect(s.encryptionKey().equals(a)).toBe(true);
    expect(s.derive("internal-worker-v1")!.equals(a)).toBe(false);
  });

  it("fails clearly with no key material at all", async () => {
    const s = await fresh({ ENCRYPTION_KEY: undefined, SUPABASE_JWT_SECRET: undefined });
    expect(() => s.encryptionKey()).toThrow(/not configured/);
  });

  it("accepts CRON_SECRET or the derived worker secret as bearer, nothing else", async () => {
    const s = await fresh({ CRON_SECRET: "cron-secret-value", SUPABASE_JWT_SECRET: "jwt" });
    const [cron, internal] = s.internalSecrets();
    expect(s.bearerMatches(`Bearer ${cron}`, s.internalSecrets())).toBe(true);
    expect(s.bearerMatches(`Bearer ${internal}`, s.internalSecrets())).toBe(true);
    expect(s.bearerMatches("Bearer nope", s.internalSecrets())).toBe(false);
    expect(s.bearerMatches(null, s.internalSecrets())).toBe(false);
  });
});
