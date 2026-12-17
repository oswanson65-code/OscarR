import "server-only";
import { cache } from "react";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { withUser } from "@/lib/db";
import { getSessionUserId } from "@/lib/auth/session";
import { permissionsFor, type Permission, type Role } from "@/lib/auth/permissions";

export const LOCATION_COOKIE = "steady_location";

export type LocationSummary = { id: string; name: string; isDemo: boolean; timezone: string; organizationId: string };

export type AppContext = {
  userId: string;
  email: string;
  fullName: string | null;
  organization: { id: string; name: string; brand: Brand };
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

    const locations = await tx<{ id: string; name: string; is_demo: boolean; timezone: string; organization_id: string }[]>`
      select id, name, is_demo, timezone, organization_id from locations order by is_demo, name`;
    if (locations.length === 0) return null;

    const pick =
      locations.find((l) => l.id === wanted) ??
      locations.find((l) => l.id === profile.default_location_id) ??
      locations[0];

    const roleRows = await tx<{ role: Role }[]>`
      select distinct m.role from memberships m
      where m.profile_id = ${userId} and m.active and m.organization_id = ${pick.organization_id}
        and (m.location_id is null or m.location_id = ${pick.id})`;
    const roles = roleRows.map((r) => r.role);

    const [org] = await tx<{ id: string; name: string; brand: Brand }[]>`
      select id, name, brand from organizations where id = ${pick.organization_id}`;

    const toSummary = (l: (typeof locations)[number]): LocationSummary => ({
      id: l.id, name: l.name, isDemo: l.is_demo, timezone: l.timezone, organizationId: l.organization_id,
    });

    return {
      userId,
      email: profile.email,
      fullName: profile.full_name,
      organization: org,
      locations: locations.map(toSummary),
      location: toSummary(pick),
      roles,
      permissions: permissionsFor(roles),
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

/** For server actions and route handlers: throws instead of redirecting. */
export async function requireAction(permission: Permission): Promise<AppContext> {
  const ctx = await getAppContext();
  if (!ctx) throw new AuthzError("Your session has ended. Sign in again.");
  if (!ctx.permissions.has(permission)) throw new AuthzError();
  return ctx;
}
