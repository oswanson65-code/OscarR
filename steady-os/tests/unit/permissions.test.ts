import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { PERMISSIONS, ROLES, ROLE_PERMISSIONS, permissionsFor } from "@/lib/auth/permissions";

const migration = readFileSync("supabase/migrations/20261217000001_core.sql", "utf8");

describe("role permission matrix", () => {
  it("matches the role_permissions seed in the database migration exactly", () => {
    for (const role of ROLES) {
      const m = migration.match(new RegExp(`\\('${role}', array\\[([^\\]]*)\\]\\)`));
      expect(m, `seed row for ${role}`).not.toBeNull();
      const sqlPerms = m![1].split(",").map((s) => s.trim().replace(/'/g, "")).filter(Boolean).sort();
      expect(sqlPerms).toEqual([...ROLE_PERMISSIONS[role]].sort());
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
