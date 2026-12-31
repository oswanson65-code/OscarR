"use server";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { AuthzError, requireAction, type AppContext } from "@/lib/auth/context";
import { ROLES } from "@/lib/auth/permissions";
import { audit, fail as failed, type Result } from "@/lib/backoffice/action";
import { FlowError } from "@/lib/backoffice/flow";
import { addLocation } from "@/lib/company/create";
import { withSystem, withUser, type Tx } from "@/lib/db";
import { find, type Hit } from "@/lib/hq/data";
import { fileExists, StorageMissing, uploadTicket } from "@/lib/hq/files";
import { DEPT_IDS, fileType, hrefFor, KIND_IDS, MAX_FILE, type Content, type Data } from "@/lib/hq/types";

/** The database's own refusals are written for people. Anything else stays generic. */
function fail(e: unknown): Result {
  const d = e as { code?: string; message?: string };
  if (["P0001", "42501", "23514"].includes(d?.code ?? "") && d.message && !/row-level|violates|permission denied|function/.test(d.message)) return { ok: false, error: `${d.message}.`.replace(/\.\.$/, ".") };
  if (d?.code === "42501") return { ok: false, error: "You do not have permission to do that." };
  if (e instanceof StorageMissing) return { ok: false, error: e.message };
  return failed(e);
}
const done = (message?: string, href?: string): Result => { revalidatePath("/", "layout"); return { ok: true, message, href }; };
const uuid = z.string().uuid();
const short = (n: number) => z.string().trim().max(n);
const list = z.array(short(600)).max(60).optional();
const web = z.string().trim().max(1000).refine((s) => s === "" || /^https?:\/\/[^\s]+$/i.test(s), "Links start with https://");

const dataSchema = z.object({
  role: short(200).optional(), when: short(1000).optional(), resources: list, steps: z.array(z.object({ t: short(400), how: short(3000).optional(), decide: short(1500).optional() })).max(80).optional(),
  mistakes: list, exceptions: list, escalate: short(1500).optional(), done: list,
  minutes: z.number().int().min(1).max(600).optional(), quiz: z.array(z.object({ q: short(500).min(3, "Every question needs words"), o: z.array(short(300)).min(2, "Every question needs at least two answers").max(6), a: z.number().int().min(0).max(5) })).max(30).optional(),
  pass: z.number().int().min(1).max(100).optional(), practical: z.boolean().optional(), practice: short(3000).optional(), valid_days: z.number().int().min(1).max(1500).optional(),
  required_for: z.array(z.enum(ROLES)).optional(), order: z.number().int().optional(),
  concern: short(1000).optional(), say: short(2000).optional(), ask: short(1000).optional(), next: short(1000).optional(), avoid: short(1000).optional(), keywords: list,
  id: short(40).optional(), category: short(80).optional(), supplier: short(200).optional(), model: short(200).optional(), explain: short(2000).optional(), best: short(1000).optional(), limits: list, specs: list, sizes: list,
  install: list, upkeep: list, warranty: short(1000).optional(), issues: list,
  for: z.enum(ROLES).optional(), reports_to: short(200).optional(), duties: list, recurring: list, decides: list, measures: list,
  phases: z.array(z.object({ name: short(120), steps: z.array(z.object({ id: short(60), t: short(300), how: short(3000).optional(), must: z.boolean().optional(), approve: z.boolean().optional(), after: list, docs: list, day: z.number().int().optional() })).max(60) })).max(20).optional(),
}).strict();
const contentSchema = z.object({
  kind: z.enum(KIND_IDS as [string, ...string[]]), title: short(200).min(2, "Give it a title"), summary: short(600).default(""), body: z.string().max(60_000).default(""), data: dataSchema.default({}),
  department: z.enum(DEPT_IDS as [string, ...string[]]).default("company"), tags: z.array(short(40)).max(20).default([]), audience: z.array(z.enum(ROLES)).default([]),
  level: z.enum(["team", "managers", "founder"]).default("team"), shared_with: z.array(uuid).max(50).default([]), requires_ack: z.boolean().default(false), owner_id: uuid.nullable().default(null),
  source_kind: z.enum(["company", "manufacturer", "public", "skool", "draft"]).default("draft"), source_url: web.nullable().default(null),
  file_path: z.string().max(300).nullable().default(null), file_name: short(300).nullable().default(null), file_size: z.number().int().max(MAX_FILE).nullable().default(null), file_hash: z.string().regex(/^[0-9a-f]{64}$/).nullable().default(null),
  review_days: z.number().int().min(1).max(1500).nullable().default(null), links: z.array(z.object({ to: short(100), rel: z.enum(["related", "lesson"]).optional(), section: short(120).optional() })).max(200).default([]),
});

export type SaveInput = { id?: string | null; base?: string | null; local?: boolean; mode: "draft" | "submit" | "publish"; note?: string; ack?: boolean; course?: string; content: Content };
export async function saveItem(input: SaveInput): Promise<Result> {
  try {
    const ctx = await requireAction("hq.edit");
    const c = contentSchema.parse(input.content);
    if (["link", "video"].includes(c.kind) && !c.source_url && !c.file_path) throw new FlowError("Add the link or a file first.");
    if (c.file_path) {
      if (!c.file_path.startsWith(`${ctx.organization.id}/`) || !(await fileExists(c.file_path))) throw new FlowError("The file didn't finish uploading. Try it again.");
    }
    const mode = z.enum(["draft", "submit", "publish"]).parse(input.mode);
    // Publishing from the editor means its gaps have been filled in.
    const content = { ...c, tags: mode === "publish" ? c.tags?.filter((t) => t !== "needs-details") : c.tags, file_type: c.file_name ? fileType(c.file_name) : null };
    const r = await withUser(ctx.userId, async (tx) => {
      const [r] = await tx<{ r: { id: string; slug: string; state: string } }[]>`
      select hq_save(${ctx.organization.id}, ${input.local || input.base ? ctx.location.id : null}, ${input.id ? uuid.parse(input.id) : null}, ${input.base ? uuid.parse(input.base) : null}, ${tx.json(content as never)}, ${mode}, ${short(1000).parse(input.note ?? "")}, ${!!input.ack}) as r`;
      if (input.course && r.r.state !== "proposed") {
        // The course keeps its own contents and approval; this only adds one line at the end of it.
        const [k] = await tx<{ c: Content | null; id: string }[]>`select id, hq_content(id) as c from hq_items where id = ${uuid.parse(input.course)} and kind = 'course'`;
        if (!k?.c) throw new AuthzError("You can't change that course.");
        const links = k.c.links ?? [];
        if (!links.some((l) => l.to === r.r.id)) await tx`select hq_save(${ctx.organization.id}, null, ${k.id}, null, ${tx.json({ ...k.c, links: [...links, { to: r.r.id, rel: "lesson", section: links.at(-1)?.section ?? "" }] } as never)}, ${mode === "publish" ? "publish" : "submit"}, ${`Added ${c.title}`})`;
      }
      return r;
    });
    const said = { draft: "Draft saved", review: "Sent for approval", approved: "Published", proposed: "Your change was sent for approval. The current version stays up until then." }[r.r.state];
    return done(said, hrefFor({ kind: c.kind, slug: r.r.slug }));
  } catch (e) { return fail(e); }
}

export async function setStatus(ids: string[], to: "approved" | "draft" | "archived" | "checked"): Promise<Result> {
  try {
    const ctx = await requireAction("hq.approve");
    const list = z.array(uuid).min(1, "Choose at least one").max(500).parse(ids);
    const [{ n }] = await withUser(ctx.userId, (tx) => tx<{ n: number }[]>`select hq_status(${list}::uuid[], ${to}) as n`);
    return done({ approved: `${n} approved. ${n === 1 ? "Its audience" : "Their audiences"} can see ${n === 1 ? "it" : "them"} now.`, draft: "Moved back to draft", archived: "Archived. You can restore it any time.", checked: "Marked as still correct" }[to]);
  } catch (e) { return fail(e); }
}
export async function decide(version: string, ok: boolean): Promise<Result> {
  try {
    const ctx = await requireAction("hq.approve");
    await withUser(ctx.userId, (tx) => tx`select hq_decide(${uuid.parse(version)}, ${ok})`);
    return done(ok ? "Change published" : "Change turned down. The current version stays.");
  } catch (e) { return fail(e); }
}

// ---------------------------------------------------------------- files
export async function startUpload(name: string, bytes: number, hash: string): Promise<{ ok: true; path: string; url: string; same: { title: string; href: string } | null } | { ok: false; error: string }> {
  try {
    const ctx = await requireAction("hq.edit");
    if (!fileType(name)) throw new FlowError("That kind of file isn't supported. Use PDF, Word, Excel, PowerPoint, images, video or audio.");
    if (bytes > MAX_FILE) throw new FlowError("Files can be up to 50 MB. For a longer video, upload it to YouTube (unlisted), Loom or Google Drive and paste the link.");
    const [same] = await withUser(ctx.userId, (tx) => tx<{ title: string; kind: string; slug: string }[]>`select title, kind, slug from hq_items where organization_id = ${ctx.organization.id} and file_hash = ${z.string().regex(/^[0-9a-f]{64}$/).parse(hash)} and status <> 'archived' limit 1`);
    const t = await uploadTicket(ctx.organization.id, name);
    return { ok: true, ...t, same: same ? { title: same.title, href: hrefFor(same) } : null };
  } catch (e) { return fail(e) as { ok: false; error: string }; }
}

// ---------------------------------------------------------------- reading and learning
export async function search(q: string, kinds?: string[]): Promise<Hit[]> {
  const ctx = await requireAction("hq.view");
  return withUser(ctx.userId, (tx) => find(tx, ctx, String(q), { limit: 12, kinds: kinds?.filter((k) => (KIND_IDS as string[]).includes(k)) as never }));
}
export async function complete(id: string, answers: number[] | null): Promise<{ ok: true; passed: boolean; score: number | null; wrong: number[] } | { ok: false; error: string }> {
  try {
    const ctx = await requireAction("hq.view");
    const a = answers && z.array(z.number().int().min(-1).max(5)).max(30).parse(answers);
    const [{ r }] = await withUser(ctx.userId, (tx) => tx<{ r: { passed: boolean; score: number | null; wrong: number[] } }[]>`select hq_complete(${uuid.parse(id)}, ${a}::int[]) as r`);
    revalidatePath("/", "layout");
    return { ok: true, ...r };
  } catch (e) { return fail(e) as { ok: false; error: string }; }
}
export async function acknowledge(id: string): Promise<Result> {
  try {
    const ctx = await requireAction("hq.view");
    await withUser(ctx.userId, (tx) => tx`select hq_ack(${uuid.parse(id)})`);
    return done("Thanks. That's recorded.");
  } catch (e) { return fail(e); }
}
export async function keep(id: string, v: { saved?: boolean; note?: string }): Promise<Result> {
  try {
    const ctx = await requireAction("hq.view");
    const note = v.note === undefined ? null : short(8000).parse(v.note), saved = v.saved ?? null;
    await withUser(ctx.userId, (tx) => tx`insert into hq_shelf (profile_id, item_id, saved, note) values (${ctx.userId}, ${uuid.parse(id)}, ${saved ?? false}, ${note ?? ""})
      on conflict (profile_id, item_id) do update set saved = coalesce(${saved}, hq_shelf.saved), note = coalesce(${note}, hq_shelf.note)`);
    return done(saved === null ? "Note saved" : saved ? "Saved. Find it under My work." : "Removed from saved");
  } catch (e) { return fail(e); }
}

// ---------------------------------------------------------------- managing people
export async function signoff(item: string, person: string, ok: boolean, note: string): Promise<Result> {
  try {
    const ctx = await requireAction("hq.manage");
    await withUser(ctx.userId, (tx) => tx`select hq_signoff(${uuid.parse(item)}, ${uuid.parse(person)}, ${ok}, ${short(1000).parse(note)})`);
    return done(ok ? "Signed off" : "They'll be asked to do it again");
  } catch (e) { return fail(e); }
}
export async function assign(v: { item: string; to: string; due: string | null; everywhere: boolean }): Promise<Result> {
  try {
    const ctx = await requireAction("hq.manage");
    const role = ROLES.find((r) => r === v.to) ?? null, person = role ? null : uuid.parse(v.to);
    const due = v.due ? z.string().regex(/^\d{4}-\d\d-\d\d$/).parse(v.due) : null;
    await withUser(ctx.userId, (tx) => tx`select hq_assign(${ctx.organization.id}, ${v.everywhere ? null : ctx.location.id}, ${uuid.parse(v.item)}, ${person}, ${role}::app_role, ${due}::date)`);
    return done("Assigned");
  } catch (e) { return fail(e); }
}
export async function unassign(id: string): Promise<Result> {
  try {
    const ctx = await requireAction("hq.manage");
    await withUser(ctx.userId, (tx) => tx`select hq_unassign(${uuid.parse(id)})`);
    return done("Removed");
  } catch (e) { return fail(e); }
}

// ---------------------------------------------------------------- internal work
const workSchema = z.object({
  id: uuid.optional(), kind: z.enum(["task", "project", "idea", "decision", "question", "note", "step"]), title: short(400).min(2, "Say what it is in a few words"), detail: short(20_000).default(""),
  status: z.enum(["open", "doing", "blocked", "done", "dropped"]).default("open"), level: z.enum(["managers", "founder"]).default("managers"), owner_id: uuid.nullable().default(null), due_on: z.string().regex(/^\d{4}-\d\d-\d\d$/).nullable().default(null),
  department: z.enum(DEPT_IDS as [string, ...string[]]).nullable().default(null), parent_id: uuid.nullable().default(null), section: short(120).default(""), critical: z.boolean().default(false), needs_approval: z.boolean().default(false),
  evidence: short(4000).default(""), blocker: short(2000).default(""), answer: short(8000).default(""), item_ids: z.array(uuid).max(50).default([]), depends_on: z.array(uuid).max(50).default([]), everywhere: z.boolean().default(false),
});
export type WorkInput = z.input<typeof workSchema>;
const tell = (tx: Tx, ctx: AppContext, to: string | null, title: string, link: string) => (to && to !== ctx.userId ? { to, title, link } : null);
async function notify(ctx: AppContext, n: ReturnType<typeof tell>) {
  if (n) await withSystem((tx) => tx`insert into notifications (profile_id, location_id, kind, title, link) values (${n.to}, ${ctx.location.id}, 'hq', ${n.title}, ${n.link})`);
}

export async function saveWork(input: WorkInput): Promise<Result> {
  try {
    const ctx = await requireAction("hq.view");
    const { id, everywhere, ...v } = workSchema.parse(input);
    const n = await withUser(ctx.userId, async (tx) => {
      const [old] = id ? await tx<{ owner_id: string | null }[]>`select owner_id from hq_work where id = ${id}` : [];
      if (id && !old) throw new AuthzError("That isn't available to you.");
      const row = { ...v, department: v.department };
      if (id) {
        const r = await tx`update hq_work set ${tx(row)} where id = ${id} returning id`;
        if (!r.length) throw new AuthzError();
      } else {
        // A sub-task belongs to the same place as its parent. Founder work belongs to the company.
        const [p] = v.parent_id ? await tx<{ location_id: string | null; level: string }[]>`select location_id, level from hq_work where id = ${v.parent_id}` : [];
        await tx`insert into hq_work ${tx({ ...row, level: (p?.level ?? v.level) as "managers", organization_id: ctx.organization.id, location_id: p ? p.location_id : v.level === "founder" || everywhere ? null : ctx.location.id, created_by: ctx.userId,
          position: v.parent_id ? 1000 : 0 })}`;
      }
      return v.owner_id !== old?.owner_id ? tell(tx, ctx, v.owner_id, `New task: ${v.title}`, "/work") : null;
    });
    await notify(ctx, n);
    return done(id ? "Saved" : v.kind === "question" ? "Sent to management. You'll hear back here." : "Added");
  } catch (e) { return fail(e); }
}
/** Moving a task along: all the person it was given to can change. */
export async function moveWork(id: string, v: { status?: string; evidence?: string; blocker?: string; approve?: boolean }): Promise<Result> {
  try {
    const ctx = await requireAction("hq.view");
    const status = v.status === undefined ? null : z.enum(["open", "doing", "blocked", "done", "dropped"]).parse(v.status);
    const r = await withUser(ctx.userId, (tx) => tx`update hq_work set status = coalesce(${status}, status), evidence = coalesce(${v.evidence === undefined ? null : short(4000).parse(v.evidence)}, evidence),
      blocker = coalesce(${status && status !== "blocked" ? "" : v.blocker === undefined ? null : short(2000).parse(v.blocker)}, blocker)
      ${v.approve ? tx`, approved_by = ${ctx.userId}, approved_at = now()` : tx``} where id = ${uuid.parse(id)} ${v.approve ? tx`and status = 'done'` : tx``} returning id`);
    if (!r.length) throw new AuthzError();
    return done(v.approve ? "Approved" : status === "done" ? "Done" : "Saved");
  } catch (e) { return fail(e); }
}
export async function removeWork(id: string): Promise<Result> {
  try {
    const ctx = await requireAction("hq.manage");
    const r = await withUser(ctx.userId, async (tx) => {
      const [w] = await tx<{ id: string; title: string; kind: string }[]>`delete from hq_work where id = ${uuid.parse(id)} returning id, title, kind`;
      if (w) await audit(tx, ctx, "hq.work_delete", "hq_work", w.id, w);
      return w;
    });
    if (!r) throw new AuthzError();
    return done("Deleted");
  } catch (e) { return fail(e); }
}
/** Answers an employee's question, tells them, and marks it closed. */
export async function answerQuestion(id: string, answer: string): Promise<Result> {
  try {
    const ctx = await requireAction("hq.manage");
    const text = short(8000).min(2, "Write the answer first").parse(answer);
    const [q] = await withUser(ctx.userId, (tx) => tx<{ created_by: string | null; title: string }[]>`update hq_work set answer = ${text}, status = 'done', owner_id = ${ctx.userId} where id = ${uuid.parse(id)} returning created_by, title`);
    if (!q) throw new AuthzError();
    await notify(ctx, q.created_by !== ctx.userId ? { to: q.created_by!, title: `Answered: ${q.title}`, link: "/work" } : null);
    return done("Answer sent");
  } catch (e) { return fail(e); }
}

/** Turns a captured idea into something else. The original stays, closed, and says what became of it. */
export async function convert(id: string, to: "task" | "project" | "decision" | "sop" | "lesson"): Promise<Result> {
  try {
    const ctx = await requireAction("hq.manage");
    return await withUser(ctx.userId, async (tx) => {
      const [w] = await tx<{ title: string; detail: string; level: string; department: string | null }[]>`select title, detail, level, department from hq_work where id = ${uuid.parse(id)}`;
      if (!w) throw new AuthzError();
      if (to === "sop" || to === "lesson") {
        const c: Content = { kind: to, title: w.title.slice(0, 200), body: w.detail, department: (w.department ?? "company") as never, level: w.level as never, data: {} as Data };
        const [r] = await tx<{ r: { id: string; slug: string } }[]>`select hq_save(${ctx.organization.id}, null, null, null, ${tx.json(c as never)}, 'draft') as r`;
        await tx`update hq_work set status = 'done', answer = ${`Became a draft ${to === "sop" ? "procedure" : "lesson"}`}, item_ids = item_ids || ${r.r.id}::uuid where id = ${id}`;
        return done("Draft created", `/item/${r.r.slug}/edit`);
      }
      await tx`update hq_work set kind = ${to} where id = ${id}`;
      return done(`Now a ${to}`);
    });
  } catch (e) { return fail(e); }
}

// ---------------------------------------------------------------- launches
export async function startLaunch(v: { template: string; name: string; where: string; start: string; timezone: string }): Promise<Result> {
  try {
    const ctx = await requireAction("hq.manage");
    const name = short(80).min(2, "Which town or market is it?").parse(v.name), start = z.string().regex(/^\d{4}-\d\d-\d\d$/, "Pick a start date").parse(v.start);
    if (v.where === "new" && !(ctx.permissions.has("hq.standards") && ctx.permissions.has("settings.manage"))) throw new AuthzError("Ask the owner to add the location first.");
    if (v.where !== "new" && !ctx.locations.some((l) => l.id === v.where && l.organizationId === ctx.organization.id)) throw new AuthzError();
    const place = v.where !== "new" ? v.where : await withSystem((tx) => addLocation(tx, { organizationId: ctx.organization.id, name, timezone: z.string().regex(/^[A-Za-z_]+\/[A-Za-z_/]+$/).parse(v.timezone), by: ctx.userId }));
    const id = await withUser(ctx.userId, async (tx) => {
      const [t] = await tx<{ data: Data; title: string }[]>`select data, title from hq_items where id = ${uuid.parse(v.template)} and kind = 'template' and status = 'approved'`;
      if (!t?.data.phases?.length) throw new FlowError("Approve the launch plan first, then start a launch from it.");
      const [w] = await tx<{ id: string }[]>`insert into hq_work ${tx({ organization_id: ctx.organization.id, location_id: place, kind: "launch", title: `Launch ${name}`, status: "doing", owner_id: ctx.userId, due_on: null, created_by: ctx.userId })} returning id`;
      const slugs = [...new Set(t.data.phases.flatMap((p) => p.steps.flatMap((s) => s.docs ?? [])))];
      const docs = new Map((await tx<{ id: string; slug: string }[]>`select id, slug from hq_items where organization_id = ${ctx.organization.id} and slug = any(${slugs})`).map((d) => [d.slug, d.id]));
      const ids = new Map(t.data.phases.flatMap((p) => p.steps.map((s) => [s.id, crypto.randomUUID() as string] as const)));
      const rows = t.data.phases.flatMap((p, pi) => p.steps.map((s, si) => ({
        id: ids.get(s.id)!, organization_id: ctx.organization.id, location_id: place, kind: "step", title: s.t, detail: s.how ?? "", parent_id: w.id, section: p.name, position: pi * 100 + si,
        critical: !!s.must, needs_approval: !!s.approve, depends_on: (s.after ?? []).flatMap((a) => ids.get(a) ?? []), item_ids: (s.docs ?? []).flatMap((d) => docs.get(d) ?? []), created_by: ctx.userId,
        due_on: s.day === undefined ? null : new Date(Date.parse(start) + s.day * 864e5).toISOString().slice(0, 10),
      })));
      for (const r of rows) await tx`insert into hq_work ${tx(r)}`;
      await audit(tx, ctx, "hq.launch", "hq_work", w.id, { name, place, steps: rows.length });
      return w.id;
    });
    return done(`${name} launch created`, `/launch/${id}`);
  } catch (e) { return fail(e); }
}

export async function loadStarter(): Promise<Result> {
  try {
    const ctx = await requireAction("hq.founder");
    const { STARTER } = await import("@/lib/hq/starter");
    const [{ n }] = await withUser(ctx.userId, (tx) => tx<{ n: number }[]>`select hq_import(${ctx.organization.id}, ${tx.json(STARTER as never)}) as n`);
    return done(n ? `${n} documents added. Only managers see them until you approve them.` : "Everything is already here. Nothing was changed.");
  } catch (e) { return fail(e); }
}
