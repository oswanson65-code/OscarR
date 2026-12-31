import "server-only";
import { cache } from "react";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { withUser } from "@/lib/db";
import { getSessionUserId } from "@/lib/auth/session";
import { permissionsFor, type Permission, type Role } from "@/lib/auth/permissions";
import { FEATURE_IDS, FEATURES, toCompany, type Company, type CompanyRow, type FeatureId } from "@/lib/company/profile";

export const LOCATION_COOKIE = "steady_location";

export type LocationSummary = { id: string; name: string; isDemo: boolean; timezone: string; organizationId: string; company: string };

export type AppContext = {
  userId: string;
  email: string;
  fullName: string | null;
  organization: { id: string; name: string; brand: Brand };
  /** The active company: its words and features. */
  company: Company;
  /** May add companies and choose their features. */
  platformAdmin: boolean;
  locations: LocationSummary[];
  location: LocationSummary;
  roles: Role[];
  permissions: Set<Permission>;
};

export type Brand = { displayName: string; primaryColor: string; accentColor: string; logoUrl: string | null };

export class AuthzError extends Error {
  constructor(message = "You do not have permission to do that.") {
    super(message);
  }
}

/** Loads the signed-in user, their memberships and the active location. Cached once per request. */
export const getAppContext = cache(async (): Promise<AppContext | null> => {
  const userId = await getSessionUserId();
  if (!userId) return null;
  const wanted = (await cookies()).get(LOCATION_COOKIE)?.value;

  return withUser(userId, async (tx) => {
    const [profile] = await tx<{ email: string; full_name: string | null; default_location_id: string | null }[]>`
      select email, full_name, default_location_id from profiles where id = ${userId}`;
    if (!profile) return null;

    const locations = await tx<{ id: string; name: string; is_demo: boolean; timezone: string; organization_id: string; company: string }[]>`
      select l.id, l.name, l.is_demo, l.timezone, l.organization_id, coalesce(nullif(o.brand->>'displayName', ''), o.name) as company
      from locations l join organizations o on o.id = l.organization_id order by o.is_home desc, company, l.is_demo, l.name`;
    if (locations.length === 0) return null;

    const pick =
      locations.find((l) => l.id === wanted) ??
      locations.find((l) => l.id === profile.default_location_id) ??
      locations[0];

    const roleRows = await tx<{ role: Role; extra: Permission[] }[]>`
      select distinct m.role, m.extra from memberships m
      where m.profile_id = ${userId} and access_live(m) and m.organization_id = ${pick.organization_id}
        and (m.location_id is null or m.location_id = ${pick.id})`;
    const roles = [...new Set(roleRows.map((r) => r.role))];

    const [org] = await tx<(CompanyRow & { brand: Brand; admin: boolean })[]>`
      select id, name, brand, template, is_home, profile, features, is_platform_admin() as admin from organizations where id = ${pick.organization_id}`;

    // A feature that is off takes its permissions with it, so its menus, pages and actions are all closed.
    const company = toCompany(org), permissions = permissionsFor(roles);
    for (const f of FEATURE_IDS) if (!company.features[f]) for (const p of FEATURES[f].permissions) permissions.delete(p);
    for (const r of roleRows) for (const p of r.extra) permissions.add(p);
    // Flyra runs customers and jobs. The older CRM pages stay with the owner and administrators; crm_open() is the same rule in the database.
    if (company.home && (org.features as { staffCrm?: boolean } | null)?.staffCrm !== true && !roles.some((r) => r === "owner" || r === "executive_admin"))
      for (const p of permissions) if (!p.startsWith("hq.") && p !== "ai.use") permissions.delete(p);
    // Steady HQ belongs to Steady only. Other companies on the platform don't have it.
    if (!company.home) for (const p of permissions) if (p.startsWith("hq.")) permissions.delete(p);

    const toSummary = (l: (typeof locations)[number]): LocationSummary => ({
      id: l.id, name: l.name, isDemo: l.is_demo, timezone: l.timezone, organizationId: l.organization_id, company: l.company,
    });

    return {
      userId,
      email: profile.email,
      fullName: profile.full_name,
      organization: { id: org.id, name: org.name, brand: org.brand },
      company,
      platformAdmin: org.admin,
      locations: locations.map(toSummary),
      location: toSummary(pick),
      roles,
      permissions,
    };
  });
});

/** For pages: redirects to sign-in when there is no session, and to the dashboard home when a permission is missing. */
export async function requirePage(permission?: Permission): Promise<AppContext> {
  const ctx = await getAppContext();
  if (!ctx) redirect("/login");
  if (permission && !ctx.permissions.has(permission)) redirect("/forbidden");
  return ctx;
}

/** For pages of a feature that has no permission of its own. */
export function requireFeature(ctx: AppContext, feature: FeatureId) {
  if (!ctx.company.features[feature]) redirect("/forbidden");
}

/** For the pages that manage the companies on the platform. */
export async function requirePlatformAdmin(): Promise<AppContext> {
  const ctx = await getAppContext();
  if (!ctx) throw new AuthzError("Your session has ended. Sign in again.");
  if (!ctx.platformAdmin) throw new AuthzError("Only the person who runs the platform can do that.");
  return ctx;
}

/** For server actions and route handlers: throws instead of redirecting. */
export async function requireAction(permission: Permission): Promise<AppContext> {
  const ctx = await getAppContext();
  if (!ctx) throw new AuthzError("Your session has ended. Sign in again.");
  if (!ctx.permissions.has(permission)) throw new AuthzError();
  return ctx;
}
