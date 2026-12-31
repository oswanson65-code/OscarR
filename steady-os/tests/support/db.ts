import postgres from "postgres";
import { toCompany } from "@/lib/company/profile";

export const admin = postgres(process.env.DATABASE_URL!, { prepare: false, max: 2, onnotice: () => {} });
export const hasDb = !process.env.SKIP_DB;

/** Steady as it runs today, and a company with nothing to do with water. */
export const STEADY = toCompany({ id: "steady", name: "Steady Water Co.", brand: null, template: "water_treatment", is_home: true, profile: {}, features: {} });
export const ROOFER = toCompany({ id: "roofer", name: "Peak Roofing", brand: { displayName: "Peak Roofing" }, template: "home_service", is_home: false, profile: { visit: "roof inspection", visitOffer: "free roof inspection" }, features: { gohighlevel: false } });

/** Minimal org + location fixture. Returns ids. */
export async function makeLocation(name: string, ghlLocationId: string | null = null) {
  const [org] = await admin<{ id: string }[]>`select id from organizations where name = 'Test Org'`;
  const orgId = org?.id ?? (await admin<{ id: string }[]>`insert into organizations (name, is_home, features) values ('Test Org', true, '{"staffCrm": true}') returning id`)[0].id;
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, "-") + "-" + Math.random().toString(36).slice(2, 7);
  const [loc] = await admin<{ id: string }[]>`insert into locations (organization_id, name, slug, ghl_location_id) values (${orgId}, ${name}, ${slug}, ${ghlLocationId}) returning id`;
  return { orgId, locationId: loc.id };
}

export async function makeUser(email: string, orgId: string, locationId: string | null, role: string) {
  const [u] = await admin<{ id: string }[]>`insert into auth.users (email) values (${email}) returning id`;
  await admin`insert into memberships (organization_id, location_id, profile_id, role) values (${orgId}, ${locationId}, ${u.id}, ${role}::app_role)`;
  return u.id;
}
