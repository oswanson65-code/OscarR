import "server-only";
import { z } from "zod";

/**
 * Server environment. Parsed lazily so `next build` works without secrets,
 * but every code path that needs a value fails loudly if it is missing.
 * Nothing in here is ever sent to the browser.
 */
const schema = z.object({
  DATABASE_URL: z.string().min(1),
  APP_URL: z.string().url().default("http://localhost:3000"),
  NEXT_PUBLIC_SUPABASE_URL: z.string().url().optional(),
  NEXT_PUBLIC_SUPABASE_ANON_KEY: z.string().optional(),
  SUPABASE_SERVICE_ROLE_KEY: z.string().optional(),
  ENCRYPTION_KEY: z.string().optional(),
  CRON_SECRET: z.string().optional(),
  GHL_CLIENT_ID: z.string().optional(),
  GHL_CLIENT_SECRET: z.string().optional(),
  GHL_WEBHOOK_PUBLIC_KEYS: z.string().optional(),
  GHL_PRIVATE_INTEGRATION_TOKEN: z.string().optional(),
  GHL_API_BASE: z.string().url().default("https://services.leadconnectorhq.com"),
  GHL_AUTH_BASE: z.string().url().default("https://marketplace.gohighlevel.com"),
  AUTH_MODE: z.enum(["supabase", "dev"]).default("supabase"),
});

export type Env = z.infer<typeof schema>;
let cached: Env | null = null;

export function env(): Env {
  if (!cached) {
    const parsed = schema.safeParse(process.env);
    if (!parsed.success) {
      throw new Error(
        "Invalid server environment: " +
          parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; "),
      );
    }
    cached = parsed.data;
  }
  return cached;
}

export function requireEnv<K extends keyof Env>(key: K): NonNullable<Env[K]> {
  const v = env()[key];
  if (v === undefined || v === null || v === "") {
    throw new Error(`${String(key)} is not configured. See steady-os/docs/setup.md.`);
  }
  return v as NonNullable<Env[K]>;
}

/** Dev sign-in is only allowed on a localhost APP_URL outside Vercel. */
export function devAuthAllowed(): boolean {
  const e = env();
  if (e.AUTH_MODE !== "dev") return false;
  if (process.env.VERCEL || process.env.VERCEL_ENV) return false;
  const host = new URL(e.APP_URL).hostname;
  return host === "localhost" || host === "127.0.0.1";
}
