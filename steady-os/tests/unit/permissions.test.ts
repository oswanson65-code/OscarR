import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { PERMISSIONS, ROLES, ROLE_PERMISSIONS, permissionsFor } from "@/lib/auth/permissions";

// Every migration that seeds role_permissions; the database holds the union of their rows.
const migrations = readdirSync("supabase/migrations").filter((f) => f.endsWith(".sql")).sort()
  .map((f) => readFileSync(`supabase/migrations/${f}`, "utf8"));

describe("role permission matrix", () => {
  it("matches the role_permissions seeds in the database migrations exactly", () => {
    for (const role of ROLES) {
      const sqlPerms = new Set<string>();
      for (const migration of migrations) {
        const m = migration.match(new RegExp(`\\('${role}', array\\[([^\\]]*)\\]\\)`));
        if (m) for (const s of m[1].split(",").map((x) => x.trim().replace(/'/g, "")).filter(Boolean)) sqlPerms.add(s);
      }
      expect(sqlPerms.size, `seed rows for ${role}`).toBeGreaterThan(0);
      expect([...sqlPerms].sort()).toEqual([...ROLE_PERMISSIONS[role]].sort());
    }
  });

  it("only uses known permissions", () => {
    for (const role of ROLES) for (const p of ROLE_PERMISSIONS[role]) expect(PERMISSIONS).toContain(p);
  });

  it("keeps finance away from sales roles and settings away from everyone but admins", () => {
    expect(permissionsFor(["sales_rep"]).has("finance.view")).toBe(false);
    expect(permissionsFor(["technician"]).has("leads.view")).toBe(false);
    const settings = ROLES.filter((r) => ROLE_PERMISSIONS[r].includes("settings.manage"));
    expect(settings.sort()).toEqual(["executive_admin", "owner"]);
    expect(ROLES.filter((r) => ROLE_PERMISSIONS[r].includes("users.manage"))).toEqual(["owner"]);
  });

  it("unions permissions across several roles", () => {
    const p = permissionsFor(["technician", "accountant"]);
    expect(p.has("appointments.view")).toBe(true);
    expect(p.has("finance.view")).toBe(true);
  });
});
