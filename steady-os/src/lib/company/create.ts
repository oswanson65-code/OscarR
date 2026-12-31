import "server-only";
import type { Tx } from "@/lib/db";
import { FlowError } from "@/lib/backoffice/flow";
import { mainPipeline } from "@/lib/own/pipeline";
import { standardWords } from "@/lib/own/settings";
import { loadCompany } from "@/lib/company/load";
import { TEMPLATES, words, type TemplateId } from "@/lib/company/profile";

export type NewCompany = {
  name: string; template: TemplateId; locationName: string; timezone: string;
  /** What the company does, for its AI, and what it calls its sales visit. Blank keeps the template's. */
  about: string; visit: string;
  /** Someone else who runs it. They get an owner's sign-in. */
  ownerEmail: string | null; createdBy: string;
};

/**
 * Sets up a company with its first location, ready to use: its own words, a sales pipeline and the person who made it
 * as owner. It keeps its own pipeline and starts with GoHighLevel off, since it has no account there.
 * Callers check that the person may add companies.
 */
export async function createCompany(tx: Tx, v: NewCompany): Promise<{ organizationId: string; locationId: string }> {
  const visit = v.visit && v.visit.toLowerCase() !== TEMPLATES[v.template].profile.visit ? v.visit : "";
  const profile = { ...(v.about ? { about: v.about } : {}), ...(visit ? { visit, visitOffer: words({ profile: { ...TEMPLATES[v.template].profile, visit } }).freeVisit } : {}) };
  const brand = { displayName: v.name, primaryColor: "#0B2545", accentColor: "#5FA8D3", logoUrl: null };
  const [org] = await tx<{ id: string }[]>`insert into organizations (name, brand, template, profile, features)
    values (${v.name}, ${tx.json(brand)}, ${v.template}, ${tx.json(profile)}, ${tx.json({ gohighlevel: false })}) returning id`;
  await tx`insert into memberships (organization_id, location_id, profile_id, role) values (${org.id}, null, ${v.createdBy}, 'owner')`;
  if (v.ownerEmail) await addPerson(tx, { organizationId: org.id, locationId: null, email: v.ownerEmail, role: "owner", invitedBy: v.createdBy });
  const loc = { id: await addLocation(tx, { organizationId: org.id, name: v.locationName, timezone: v.timezone, by: v.createdBy }) };
  await tx`insert into audit_log (organization_id, location_id, actor_id, actor_kind, action, entity, entity_id, after)
    values (${org.id}, ${loc.id}, ${v.createdBy}, 'user', 'company.create', 'organization', ${org.id}, ${tx.json({ name: v.name, template: v.template })})`;
  return { organizationId: org.id, locationId: loc.id };
}

/** A new place for a company, with its own pipeline and settings ready. Needs a system connection; callers check the person. */
export async function addLocation(tx: Tx, v: { organizationId: string; name: string; timezone: string; by: string }): Promise<string> {
  const base = v.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "main";
  const [taken] = await tx`select 1 from locations where organization_id = ${v.organizationId} and slug = ${base}`;
  if (taken) throw new FlowError(`There is already a location called ${v.name}. Pick it from the list.`);
  const [loc] = await tx<{ id: string }[]>`insert into locations (organization_id, name, slug, timezone) values (${v.organizationId}, ${v.name}, ${base}, ${v.timezone}) returning id`;
  const std = standardWords(await loadCompany(tx, loc.id));
  await tx`insert into channel_settings ${tx({ location_id: loc.id, pipeline_via: "steady_os", pipeline_since: new Date(), booking_title: std.bookingTitle, booking_intro: std.bookingIntro, lead_title: std.leadTitle, updated_by: v.by })}`;
  await mainPipeline(tx, loc.id);
  return loc.id;
}

/**
 * Gives an email address a role: straight away when the person already signs in to any company here, otherwise once
 * they sign in for the first time. Needs a system connection, because a company can't see people from other companies.
 */
export async function addPerson(tx: Tx, v: { organizationId: string; locationId: string | null; email: string; role: string; invitedBy: string }): Promise<"added" | "invited" | "already"> {
  const [p] = await tx<{ id: string }[]>`select id from profiles where email = ${v.email}`;
  if (!p) {
    const [old] = await tx`select 1 from invitations where organization_id = ${v.organizationId} and location_id is not distinct from ${v.locationId} and email = ${v.email} and role = ${v.role}::app_role and accepted_at is null`;
    if (old) return "already";
    await tx`insert into invitations (organization_id, location_id, email, role, invited_by) values (${v.organizationId}, ${v.locationId}, ${v.email}, ${v.role}::app_role, ${v.invitedBy})`;
    return "invited";
  }
  const [m] = await tx`insert into memberships (organization_id, location_id, profile_id, role) values (${v.organizationId}, ${v.locationId}, ${p.id}, ${v.role}::app_role) on conflict do nothing returning id`;
  return m ? "added" : "already";
}
