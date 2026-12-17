import { describe, expect, it } from "vitest";
import { withAliases } from "@/lib/env";
import { cleanUrl } from "@/lib/db";

describe("environment aliases for the Vercel Supabase integration", () => {
  it("maps integration variable names onto ours", () => {
    const e = withAliases({
      POSTGRES_URL: "postgres://u:p@pooler.example.com:6543/postgres?sslmode=require&supa=base-pooler.x",
      SUPABASE_URL: "https://abc.supabase.co",
      NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_x",
      SUPABASE_SECRET_KEY: "sb_secret_x",
      VERCEL_PROJECT_PRODUCTION_URL: "steady-os.vercel.app",
    } as unknown as NodeJS.ProcessEnv);
    expect(e.DATABASE_URL).toContain("pooler.example.com");
    expect(e.NEXT_PUBLIC_SUPABASE_URL).toBe("https://abc.supabase.co");
    expect(e.NEXT_PUBLIC_SUPABASE_ANON_KEY).toBe("sb_publishable_x");
    expect(e.SUPABASE_SERVICE_ROLE_KEY).toBe("sb_secret_x");
    expect(e.APP_URL).toBe("https://steady-os.vercel.app");
  });

  it("lets explicitly set names win and ignores empty strings", () => {
    const e = withAliases({ DATABASE_URL: "postgres://a/b", POSTGRES_URL: "postgres://c/d", APP_URL: "", VERCEL_PROJECT_PRODUCTION_URL: "x.vercel.app" } as unknown as NodeJS.ProcessEnv);
    expect(e.DATABASE_URL).toBe("postgres://a/b");
    expect(e.APP_URL).toBe("https://x.vercel.app");
  });

  it("strips connection-string extras postgres would reject, keeping SSL", () => {
    expect(cleanUrl("postgres://u:p@h.example.com:6543/postgres?sslmode=require&supa=base-pooler.x")).toBe("postgres://u:p@h.example.com:6543/postgres?sslmode=require");
    expect(cleanUrl("postgres://u:p@h.example.com:5432/postgres")).toContain("sslmode=require");
    expect(cleanUrl("postgres://u:p@localhost:5432/db")).toBe("postgres://u:p@localhost:5432/db");
  });
});
