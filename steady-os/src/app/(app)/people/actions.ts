"use server";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { AuthzError, requireAction } from "@/lib/auth/context";
import { ROLES } from "@/lib/auth/permissions";
import { withSystem, withUser } from "@/lib/db";
import { addLocation } from "@/lib/company/create";
import { newLink } from "@/lib/hq/invite";
import { fail } from "@/lib/hq/fail";
import type { Result } from "@/lib/backoffice/action";

const uuid = z.string().uuid(), opt = z.string().trim().max(120).default(""), date = z.string().regex(/^(\d{4}-\d\d-\d\d)?$/, "Pick a date").default("");
const access = z.object({ role: z.enum(ROLES), location_id: uuid.or(z.literal("")).default(""), extra: z.array(z.enum(["hq.edit", "hq.approve", "hq.manage"])).default([]), title: opt.pipe(z.string().max(80)), phone: opt.pipe(z.string().max(40)), manager_id: uuid.or(z.literal("")).default(""), started_on: date, access_until: date });
const person = access.extend({ first: z.string().trim().min(1, "Enter a first name").max(60), last: z.string().trim().min(1, "Enter a last name").max(60), email: z.string().trim().toLowerCase().email("Enter a valid email").max(200), course_id: uuid.or(z.literal("")).default("") });
export type PersonInput = z.input<typeof person>;
export type AccessInput = z.input<typeof access>;
type Linked = { ok: true; message: string; link: string | null } | { ok: false; error: string };
const done = (message: string, href?: string): Result => { revalidatePath("/", "layout"); return { ok: true, message, href }; };

export async function invitePerson(input: PersonInput): Promise<Linked> {
  try {
    const ctx = await requireAction("hq.people"), { first, last, location_id, ...v } = person.parse(input), l = newLink();
    const [{ r }] = await withUser(ctx.userId, (tx) => tx<{ r: { state: "added" | "invited" } }[]>`select hq_invite(${ctx.organization.id}, ${location_id || null}, ${tx.json({ ...v, full_name: `${first} ${last}` })}, ${l.hash}) as r`);
    revalidatePath("/", "layout");
    return r.state === "added" ? { ok: true, message: `${first} already signs in here, so they’re on the team now.`, link: null } : { ok: true, message: `${first} is invited. Send them this link.`, link: l.url };
  } catch (e) { return fail(e) as Linked; }
}
export async function renewInvite(id: string): Promise<Linked> {
  try {
    const ctx = await requireAction("hq.people"), l = newLink();
    await withUser(ctx.userId, (tx) => tx`select hq_reinvite(${uuid.parse(id)}, ${l.hash})`);
    revalidatePath("/people");
    return { ok: true, message: "New link ready. The old one stopped working.", link: l.url };
  } catch (e) { return fail(e) as Linked; }
}
export async function cancelInvite(id: string): Promise<Result> {
  try {
    const ctx = await requireAction("hq.people");
    await withUser(ctx.userId, (tx) => tx`select hq_uninvite(${uuid.parse(id)})`);
    return done("Invitation canceled. The link no longer works.");
  } catch (e) { return fail(e); }
}
export async function changePerson(id: string, input: AccessInput): Promise<Result> {
  try {
    const ctx = await requireAction("hq.people"), v = access.parse(input);
    await withUser(ctx.userId, (tx) => tx`select hq_person(${ctx.organization.id}, ${uuid.parse(id)}, ${tx.json(v)})`);
    return done("Saved");
  } catch (e) { return fail(e); }
}
export async function setActive(id: string, active: boolean): Promise<Result> {
  try {
    const ctx = await requireAction("hq.people");
    await withUser(ctx.userId, (tx) => tx`select hq_person(${ctx.organization.id}, ${uuid.parse(id)}, ${tx.json({ active })})`);
    return done(active ? "They can sign in again" : "Access ended. Their training record is kept.");
  } catch (e) { return fail(e); }
}
export async function resetLink(id: string): Promise<Linked> {
  try {
    const ctx = await requireAction("hq.people"), l = newLink();
    await withUser(ctx.userId, (tx) => tx`select hq_reset_link(${ctx.organization.id}, ${uuid.parse(id)}, ${l.hash})`);
    return { ok: true, message: "Send them this link. It works once, for two days.", link: l.url };
  } catch (e) { return fail(e) as Linked; }
}
export async function restartCourse(course: string, id: string): Promise<Result> {
  try {
    const ctx = await requireAction("hq.manage");
    await withUser(ctx.userId, (tx) => tx`select hq_restart(${uuid.parse(course)}, ${uuid.parse(id)})`);
    return done("Course started over");
  } catch (e) { return fail(e); }
}

// ---------------------------------------------------------------- locations
const text = z.string().trim().max(4000).default("");
const place = z.object({ city: opt, state: opt, territory: text, manager_id: uuid.or(z.literal("")).default(""), water: text, pricing: text, contacts: text });
export type PlaceInput = z.input<typeof place>;
export async function savePlace(id: string, input: PlaceInput): Promise<Result> {
  try {
    const ctx = await requireAction("hq.manage");
    await withUser(ctx.userId, (tx) => tx`select hq_place(${uuid.parse(id)}, ${tx.json(place.parse(input))})`);
    return done("Location saved");
  } catch (e) { return fail(e); }
}
export async function newPlace(input: PlaceInput & { name: string; timezone: string; copy: string }): Promise<Result> {
  try {
    const ctx = await requireAction("hq.standards");
    if (!ctx.permissions.has("settings.manage")) throw new AuthzError("Ask the owner to add the location.");
    const v = place.parse(input), name = z.string().trim().min(2, "Name the location").max(80).parse(input.name), tz = z.string().refine((t) => Intl.supportedValuesOf("timeZone").includes(t), "Pick a time zone").parse(input.timezone);
    const from = input.copy ? uuid.parse(input.copy) : null;
    const id = await withSystem((tx) => addLocation(tx, { organizationId: ctx.organization.id, name, timezone: tz, by: ctx.userId }));
    const c = await withUser(ctx.userId, async (tx) => {
      await tx`select hq_place(${id}, ${tx.json(v)})`;
      return from ? (await tx<{ r: { documents: number; assignments: number } }[]>`select hq_copy_place(${from}, ${id}) as r`)[0].r : null;
    });
    return done(`${name} added. Company training and procedures already apply there.${c?.documents ? ` ${c.documents} local documents were copied as drafts to check.` : ""}`, `/launch/place/${id}`);
  } catch (e) { return fail(e); }
}
export async function copyPlace(from: string, to: string): Promise<Result> {
  try {
    const ctx = await requireAction("hq.manage");
    const [{ r }] = await withUser(ctx.userId, (tx) => tx<{ r: { documents: number; assignments: number } }[]>`select hq_copy_place(${uuid.parse(from)}, ${uuid.parse(to)}) as r`);
    return done(`${r.documents} local documents copied as drafts, ${r.assignments} role assignments added`);
  } catch (e) { return fail(e); }
}
