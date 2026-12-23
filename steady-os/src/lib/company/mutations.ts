"use server";
/**
 * A company's own words and customer fields, and the platform's list of companies. Company settings run as the
 * signed-in user, so row-level security decides; the list of companies checks for a platform admin first.
 */
import { cookies } from "next/headers";
import { z } from "zod";
import { AuthzError, LOCATION_COOKIE, requireAction, requirePlatformAdmin } from "@/lib/auth/context";
import { audit, fail, refresh, type Result } from "@/lib/backoffice/action";
import { FlowError } from "@/lib/backoffice/flow";
import { withSystem, withUser } from "@/lib/db";
import { createCompany } from "@/lib/company/create";
import { FIELD_KINDS, FieldError, readValue, type FieldKind, type FieldValues } from "@/lib/company/fields";
import { loadFields } from "@/lib/company/load";
import { FEATURE_IDS, TEMPLATE_IDS, type FeatureId, type TemplateId } from "@/lib/company/profile";

const short = (what: string) => z.string().trim().min(1, `Fill in ${what}`).max(80, `Keep ${what} under 80 characters`);
const line = (max = 200) => z.string().trim().max(max, `Keep each answer under ${max} characters`);
const profileSchema = z.object({
  about: line(1000).min(1, "Say what the company does"), voice: line(1000).min(1, "Say how the company sounds"), aiRules: line(1000),
  visit: short("what you call the sales visit"), visitFree: z.boolean(), visitOffer: short("how you offer the visit"), visitPitch: line(),
  install: short("what you call the main job"), topic: short("what customers ask about"), work: line(80),
  bookingIntro: line(400), concernsLabel: short("the label for what a lead needs"), concernsQuestion: short("the question on the booking page"), concernsExample: line(), serviceWords: line(1000),
  estimateExample: line(), jobExample: line(), planName: line(80), planVisit: line(80),
});

export async function saveProfile(input: z.input<typeof profileSchema>): Promise<Result> {
  try {
    const ctx = await requireAction("settings.manage");
    const v = profileSchema.parse(input);
    await withUser(ctx.userId, async (tx) => {
      const [o] = await tx`update organizations set profile = ${tx.json(v)}, updated_at = now() where id = ${ctx.organization.id} returning id`;
      if (!o) throw new AuthzError("Only someone with access to the whole company can change this.");
      await audit(tx, ctx, "settings.company", "organization", ctx.organization.id, v);
    });
    await refresh(ctx);
    return { ok: true, message: "Saved" };
  } catch (e) { return fail(e); }
}

const fieldSchema = z.object({
  id: z.string().uuid().nullable(), label: short("the field's name"), kind: z.enum(Object.keys(FIELD_KINDS) as [FieldKind, ...FieldKind[]]),
  options: z.array(z.string().trim().min(1).max(80)).max(50, "That is too many choices").transform((o) => [...new Set(o)]),
}).refine((v) => v.kind !== "choice" || v.options.length >= 2, "Add at least two choices");

export async function saveField(input: z.input<typeof fieldSchema>): Promise<Result> {
  try {
    const ctx = await requireAction("settings.manage");
    const v = fieldSchema.parse(input), org = ctx.organization.id;
    const options = v.kind === "choice" ? v.options : [];
    await withUser(ctx.userId, async (tx) => {
      if (v.id) {
        // The kind stays: answers already given would not fit another one.
        const [f] = await tx`update custom_fields set label = ${v.label}, options = ${options} where id = ${v.id} and organization_id = ${org} and kind = ${v.kind} and not archived returning id`;
        if (!f) throw new FlowError("That field was removed or its type can't be changed. Add a new one instead.");
      } else {
        const [{ n }] = await tx<{ n: number }[]>`select count(*)::int as n from custom_fields where organization_id = ${org} and not archived`;
        if (n >= 40) throw new FlowError("A company can have up to 40 extra fields.");
        await tx`insert into custom_fields (organization_id, label, kind, options, position) values (${org}, ${v.label}, ${v.kind}, ${options}, ${n})`;
      }
      await audit(tx, ctx, "settings.field", "custom_field", v.id ?? "new", v);
    }).catch((e: { code?: string }) => { throw e.code === "23505" ? new FlowError("There is already a field with that name.") : e.code === "42501" ? new AuthzError("Only someone with access to the whole company can change this.") : e; });
    await refresh(ctx);
    return { ok: true, message: v.id ? "Field saved" : "Field added" };
  } catch (e) { return fail(e); }
}

/** Takes a field off every customer page. Answers already given stay in the database. */
export async function removeField(id: string): Promise<Result> {
  try {
    const ctx = await requireAction("settings.manage");
    const fid = z.string().uuid().parse(id);
    await withUser(ctx.userId, async (tx) => {
      const [f] = await tx`update custom_fields set archived = true where id = ${fid} and organization_id = ${ctx.organization.id} and not archived returning id`;
      if (!f) throw new FlowError("That field is already gone.");
      await audit(tx, ctx, "settings.field_remove", "custom_field", fid, {});
    });
    await refresh(ctx);
    return { ok: true, message: "Field removed" };
  } catch (e) { return fail(e); }
}

export async function saveFieldValues(contactId: string, input: Record<string, unknown>): Promise<Result> {
  try {
    const ctx = await requireAction("customers.edit");
    const id = z.string().uuid().parse(contactId);
    const raw = z.record(z.string().uuid(), z.union([z.string().max(2000), z.boolean(), z.number()])).parse(input);
    await withUser(ctx.userId, async (tx) => {
      const set: FieldValues = {}, clear: string[] = [];
      for (const f of await loadFields(tx, ctx.organization.id)) {
        if (!(f.id in raw)) continue;
        const v = readValue(f, raw[f.id]);
        if (v === null) clear.push(f.id); else set[f.id] = v;
      }
      const [c] = await tx`update contacts set custom = (custom || ${tx.json(set)}) - ${clear}::text[] where id = ${id} and location_id = ${ctx.location.id} returning id`;
      if (!c) throw new FlowError("Customer not found.");
      await audit(tx, ctx, "contact.fields", "contact", id, set);
    }).catch((e) => { throw e instanceof FieldError ? new FlowError(e.message) : e; });
    await refresh(ctx);
    return { ok: true, message: "Saved" };
  } catch (e) { return fail(e); }
}

// ---------------------------------------------------------------- the platform's companies
const companySchema = z.object({
  name: short("the company's name"), template: z.enum(TEMPLATE_IDS as [TemplateId, ...TemplateId[]]), about: line(1000), visit: line(80).transform((v) => v.toLowerCase()), locationName: short("the first location"),
  timezone: z.string().refine((tz) => Intl.supportedValuesOf("timeZone").includes(tz), "Pick a valid time zone"),
  ownerEmail: z.union([z.literal(""), z.string().trim().toLowerCase().email("Enter a valid email").max(200)]).transform((v) => v || null),
});

/** Adds a company and opens it. */
export async function addCompany(input: z.input<typeof companySchema>): Promise<Result> {
  try {
    const ctx = await requirePlatformAdmin();
    const v = companySchema.parse(input);
    const { locationId } = await withSystem(async (tx) => {
      const [same] = await tx`select 1 from organizations where lower(name) = lower(${v.name}) or lower(brand->>'displayName') = lower(${v.name})`;
      if (same) throw new FlowError("There is already a company with that name.");
      return createCompany(tx, { ...v, createdBy: ctx.userId });
    });
    (await cookies()).set(LOCATION_COOKIE, locationId, { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/" });
    return { ok: true, message: `${v.name} is ready`, href: "/settings?tab=company" };
  } catch (e) { return fail(e); }
}

export async function setFeature(organizationId: string, feature: FeatureId, on: boolean): Promise<Result> {
  try {
    const ctx = await requirePlatformAdmin();
    const v = z.object({ id: z.string().uuid(), f: z.enum(FEATURE_IDS as [FeatureId, ...FeatureId[]]), on: z.boolean() }).parse({ id: organizationId, f: feature, on });
    await withSystem(async (tx) => {
      const [o] = await tx`update organizations set features = features || ${tx.json({ [v.f]: v.on })}, updated_at = now() where id = ${v.id} returning id`;
      if (!o) throw new FlowError("Company not found.");
      await tx`insert into audit_log (organization_id, actor_id, actor_kind, action, entity, entity_id, after) values (${v.id}, ${ctx.userId}, 'user', 'company.feature', 'organization', ${v.id}, ${tx.json({ [v.f]: v.on })})`;
    });
    await refresh(ctx);
    return { ok: true, message: v.on ? "Switched on" : "Switched off" };
  } catch (e) { return fail(e); }
}
