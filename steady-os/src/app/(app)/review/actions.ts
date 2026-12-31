"use server";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { AuthzError, requireAction, type AppContext } from "@/lib/auth/context";
import { ROLES } from "@/lib/auth/permissions";
import { audit, type Result } from "@/lib/backoffice/action";
import { FlowError } from "@/lib/backoffice/flow";
import { encrypt } from "@/lib/crypto";
import { withSystem, withUser } from "@/lib/db";
import { fail } from "@/lib/hq/fail";
import { checkLinks, children, driveKey, driveState, FOLDER, metadata, parseKey, place, syncFolder, type Folder } from "@/lib/hq/drive";
import { fits, readFile } from "@/lib/hq/classify";
import { DEPT_IDS, driveRef, type Content, type Dept } from "@/lib/hq/types";

const done = (message: string, href?: string): Result => { revalidatePath("/", "layout"); return { ok: true, message, href }; };
const uuid = z.string().uuid(), ref = z.string().regex(/^[\w-]{10,120}$/, "That isn't a Drive folder or file");
const into = z.object({ auto: z.boolean().default(false), department: z.enum(DEPT_IDS as [string, ...string[]]).default("company"), audience: z.array(z.enum(ROLES)).default([]), level: z.enum(["team", "managers", "founder"]).default("managers") });
export type Into = z.input<typeof into>;
const target = (v: z.output<typeof into>) => ({ id: null, auto_publish: v.auto, department: v.department as Dept, audience: v.audience, level: v.level, location_id: null });

export async function connectDrive(raw: string): Promise<Result> {
  try {
    const ctx = await requireAction("settings.manage");
    if (!ctx.permissions.has("hq.standards")) throw new AuthzError();
    const key = parseKey(z.string().max(10_000).parse(raw));
    const shared = await children(key, null); // Proves the key works and Drive is switched on before anything is stored.
    await withSystem(async (tx) => {
      const [had] = await tx<{ id: string }[]>`select id from integration_connections where provider = 'google_drive' and organization_id = ${ctx.organization.id}`;
      const row = { status: "connected", external_account_id: key.client_email, connected_by: ctx.userId, connected_at: new Date(), last_error: null };
      const [c] = had ? await tx<{ id: string }[]>`update integration_connections set ${tx(row)} where id = ${had.id} returning id`
        : await tx<{ id: string }[]>`insert into integration_connections ${tx({ ...row, organization_id: ctx.organization.id, location_id: null, provider: "google_drive", auth_type: "api_key", scopes: ["drive.readonly"] })} returning id`;
      await tx`insert into integration_secrets (connection_id, access_token_enc) values (${c.id}, ${encrypt(JSON.stringify(key))}) on conflict (connection_id) do update set access_token_enc = excluded.access_token_enc, updated_at = now()`;
    });
    await withUser(ctx.userId, (tx) => audit(tx, ctx, "integration.connect", "integration", "google_drive", {}));
    return done(shared.length ? "Google Drive is connected. Choose a folder." : "Google Drive is connected. Now share a folder with the email shown here.");
  } catch (e) { return fail(e); }
}
export async function disconnectDrive(): Promise<Result> {
  try {
    const ctx = await requireAction("settings.manage");
    if (!ctx.permissions.has("hq.standards")) throw new AuthzError();
    await withSystem((tx) => tx`with c as (update integration_connections set status = 'disconnected' where provider = 'google_drive' and organization_id = ${ctx.organization.id} returning id) delete from integration_secrets where connection_id in (select id from c)`);
    await withUser(ctx.userId, (tx) => audit(tx, ctx, "integration.disconnect", "integration", "google_drive", {}));
    return done("Disconnected, and the key was deleted. Nothing in Drive or the library changed.");
  } catch (e) { return fail(e); }
}

const need = async (ctx: AppContext) => { const k = await driveKey(ctx.organization.id); if (!k) throw new FlowError("Connect Google Drive first."); return k; };
export type Entry = { id: string; name: string; folder: boolean; mime: string; size: number | null; have: boolean };
export async function browse(folder: string | null): Promise<{ ok: true; entries: Entry[] } | { ok: false; error: string }> {
  try {
    const ctx = await requireAction("hq.standards"), files = await children(await need(ctx), folder && ref.parse(folder));
    const have = new Set((await withUser(ctx.userId, (tx) => tx<{ id: string }[]>`select drive_id as id from hq_items where organization_id = ${ctx.organization.id} and drive_id is not null and status <> 'archived' union select folder_id from hq_drive_folders where organization_id = ${ctx.organization.id}`)).map((r) => r.id));
    return { ok: true, entries: files.map((f) => { const id = f.shortcutDetails?.targetId ?? f.id, mime = f.shortcutDetails?.targetMimeType ?? f.mimeType; return { id, name: f.name, folder: mime === FOLDER, mime, size: f.size ? Number(f.size) : null, have: have.has(id) }; }) };
  } catch (e) { return fail(e) as { ok: false; error: string }; }
}

const report = (r: Awaited<ReturnType<typeof syncFolder>>) => [`${r.found} ${r.found === 1 ? "file" : "files"} found`, r.added && `${r.added} added`, r.matched && `${r.matched} matched to documents that were waiting for them`, r.changed && `${r.changed} changed`, r.missing && `${r.missing} no longer there`, r.twins.length && `${r.twins.length} skipped as exact copies`].filter(Boolean).join(", ") + ".";
export async function addFolder(where: string, v: Into): Promise<Result> {
  try {
    const ctx = await requireAction("hq.standards"), t = into.parse(v);
    const link = where.trim(), id = ref.parse(driveRef(link)?.id ?? link), m = await metadata(await need(ctx), id);
    if (m.mimeType !== FOLDER) throw new FlowError("That's a file, not a folder. Add it as a file instead.");
    const [f] = await withSystem((tx) => tx<Folder[]>`insert into hq_drive_folders ${tx({ organization_id: ctx.organization.id, folder_id: id, name: m.name, auto_publish: t.auto, department: t.department, audience: t.audience as never, level: t.level, added_by: ctx.userId })} on conflict (organization_id, folder_id) do nothing returning *`);
    if (!f) throw new FlowError("That folder is already connected.");
    return done(report(await syncFolder(f, ctx.userId)), "/review/drive");
  } catch (e) { return fail(e); }
}
export async function refreshFolder(id: string): Promise<Result> {
  try {
    const ctx = await requireAction("hq.standards");
    const [f] = await withUser(ctx.userId, (tx) => tx<Folder[]>`select * from hq_drive_folders where id = ${uuid.parse(id)}`);
    if (!f) throw new AuthzError();
    return done(report(await syncFolder(f, ctx.userId)));
  } catch (e) { revalidatePath("/review/drive"); return fail(e); }
}
export async function editFolder(id: string, v: Into): Promise<Result> {
  try {
    const ctx = await requireAction("hq.standards"), t = into.parse(v);
    await withSystem((tx) => tx`update hq_drive_folders set ${tx({ auto_publish: t.auto, department: t.department, audience: t.audience as never, level: t.level })} where id = ${uuid.parse(id)} and organization_id = ${ctx.organization.id}`);
    return done("Saved. This applies to files added from now on.");
  } catch (e) { return fail(e); }
}
export async function dropFolder(id: string): Promise<Result> {
  try {
    const ctx = await requireAction("hq.standards");
    await withSystem((tx) => tx`delete from hq_drive_folders where id = ${uuid.parse(id)} and organization_id = ${ctx.organization.id}`);
    return done("Stopped watching that folder. What was already added stays in the library.");
  } catch (e) { return fail(e); }
}

/** Files picked one at a time from Drive. */
export async function addDriveFiles(ids: string[], v: Into): Promise<Result> {
  try {
    const ctx = await requireAction("hq.standards"), t = into.parse(v), list = z.array(ref).min(1, "Choose a file").max(50).parse(ids), key = await need(ctx);
    let n = 0, last: string | null = null;
    for (const id of list) {
      const m = await metadata(key, id);
      if (m.mimeType === FOLDER) throw new FlowError("Connect a folder instead of adding it as a file.");
      const r = await withSystem((tx) => place(tx, ctx.organization.id, { id: m.id, name: m.name, mime: m.mimeType, size: m.size ? Number(m.size) : null, modified: m.modifiedTime ?? null, md5: m.md5Checksum ?? null, url: m.webViewLink ?? null, path: [] }, target(t), ctx.userId));
      if (r === "added" || r === "matched") { n++; last = id; }
    }
    if (!n) throw new FlowError("Already in the library.");
    const [one] = n === 1 ? await withUser(ctx.userId, (tx) => tx<{ slug: string; kind: string }[]>`select slug, kind from hq_items where organization_id = ${ctx.organization.id} and drive_id = ${last}`) : [];
    return done(`${n} added${t.auto ? "" : ". Approve them when they're ready"}`, one ? `/item/${one.slug}/edit` : "/review");
  } catch (e) { return fail(e); }
}

/** Many links at once, one per line: "Title | https://…". A line goes to the lesson or document waiting for it when the names match. */
export async function addLinks(text: string, v: Into): Promise<Result> {
  try {
    const ctx = await requireAction("hq.standards"), t = into.parse(v);
    const rows = z.string().max(60_000).parse(text).split("\n").map((l) => l.trim()).filter(Boolean).map((l, i) => {
      const at = l.lastIndexOf("http"), url = at >= 0 ? l.slice(at).trim() : "", title = (at > 0 ? l.slice(0, at) : "").replace(/[\s|,:\t-]+$/, "").trim();
      if (!/^https:\/\/\S+$/.test(url) || title.length < 2) throw new FlowError(`Line ${i + 1} needs a title, then a link that starts with https://`);
      return { title: title.slice(0, 200), url: url.slice(0, 1000) };
    });
    if (!rows.length || rows.length > 200) throw new FlowError("Paste between 1 and 200 lines.");
    const [made, filled, had] = await withSystem(async (tx) => {
      const open = await tx<{ id: string; slot: string }[]>`select id, data->>'slot' as slot from hq_items where organization_id = ${ctx.organization.id} and status <> 'archived' and data ? 'slot' and source_url is null and file_path is null`;
      let made = 0, filled = 0, had = 0;
      for (const r of rows) {
        const id = driveRef(r.url)?.id;
        const [same] = await tx`select 1 from hq_items where organization_id = ${ctx.organization.id} and status <> 'archived' and (source_url = ${r.url} ${id ? tx`or position(${id} in coalesce(source_url, '')) > 0` : tx``}) limit 1`;
        if (same) { had++; continue; }
        const k = open.findIndex((o) => fits(o.slot, r.title));
        if (k >= 0) { const [o] = open.splice(k, 1); await tx`update hq_items set source_url = ${r.url}, tags = array_remove(tags, 'needs-details'), updated_at = now() where id = ${o.id}`; filled++; continue; }
        const video = /youtu|loom\.com|vimeo/.test(r.url) || /video|walkthrough/i.test(r.title), g = readFile({ name: r.title, mime: video ? "video/link" : "text/html", path: [] }, t.department as Dept);
        const c: Content = { kind: video ? "video" : id ? "file" : "link", title: g.title, data: { ...(g.category && { category: g.category }), ...(g.product && { products: [g.product] }) }, department: g.department, tags: g.tags, audience: t.audience, level: t.level, source_kind: g.source, source_url: r.url, links: [] };
        const slug = `${g.title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60) || "link"}-${crypto.randomUUID().slice(0, 5)}`;
        const [i] = await tx<{ id: string }[]>`insert into hq_items (organization_id, slug, kind, title, status, created_by, reviewed_at, reviewed_by) values (${ctx.organization.id}, ${slug}, ${c.kind}, ${c.title}, ${t.auto ? "approved" : "review"}, ${ctx.userId}, ${t.auto ? new Date() : null}, ${t.auto ? ctx.userId : null}) returning id`;
        await tx`select hq_apply(${i.id}, ${tx.json(c as never)})`;
        made++;
      }
      return [made, filled, had];
    });
    return done([made && `${made} added`, filled && `${filled} put where they were missing`, had && `${had} were already here`].filter(Boolean).join(", ") + ".", "/review");
  } catch (e) { return fail(e); }
}

export async function checkAll(): Promise<Result> {
  try {
    const ctx = await requireAction("hq.standards"), r = await checkLinks(ctx.organization.id);
    return done(r.checked ? `${r.checked} links checked. ${r.broken ? `${r.broken} don't open.` : "They all open."}` : (await driveState(ctx.organization.id)).on ? "There are no single files or video links to check." : "No video links could be checked. Drive files are checked once Google Drive is connected.");
  } catch (e) { return fail(e); }
}
/** Someone has looked at the new version of a Drive file. */
export async function seenChange(id: string): Promise<Result> {
  try {
    const ctx = await requireAction("hq.standards");
    await withUser(ctx.userId, (tx) => tx`select hq_status(array[${uuid.parse(id)}]::uuid[], 'checked')`);
    await withSystem((tx) => tx`update hq_items set drive = drive || '{"state": "ok"}' where id = ${id} and organization_id = ${ctx.organization.id}`);
    return done("Marked as checked");
  } catch (e) { return fail(e); }
}

/** Approves a course, its lessons and what they point to. Anything with a gap in it is left out and named. */
export async function publishCourse(id: string): Promise<Result> {
  try {
    const ctx = await requireAction("hq.standards");
    const r = await withUser(ctx.userId, async (tx) => {
      const rows = await tx<{ id: string; title: string; slug: string; gap: boolean; course: boolean }[]>`
        with l as (select to_id as id from hq_links where from_id = ${uuid.parse(id)} and rel = 'lesson'), d as (select to_id as id from hq_links where from_id in (select id from l) and rel = 'related')
        select i.id, i.title, i.slug, 'needs-details' = any(i.tags) as gap, i.kind = 'course' as course from hq_items i where i.id in (select ${id}::uuid union select id from l union select id from d) and i.status in ('draft', 'review')`;
      const go = rows.filter((x) => x.course || !x.gap);
      if (go.length) await tx`select hq_status(${go.map((x) => x.id)}::uuid[], 'approved')`;
      return { n: go.length, left: rows.filter((x) => !x.course && x.gap).map((x) => x.title) };
    });
    return done(`${r.n ? `Published. ${r.n} documents are live for the people they're for.` : "Everything ready was already published."}${r.left.length ? ` Left out because something is missing: ${r.left.join(", ")}.` : ""}`);
  } catch (e) { return fail(e); }
}

/** One change to many documents. Publishing and archiving go through the same checks as doing it one at a time. */
export async function bulk(ids: string[], v: { department?: string; audience?: string[]; level?: string; course?: string }): Promise<Result> {
  try {
    const ctx = await requireAction("hq.standards"), list = z.array(uuid).min(1, "Choose at least one").max(200).parse(ids);
    const set = z.object({ department: z.enum(DEPT_IDS as [string, ...string[]]).optional(), audience: z.array(z.enum(ROLES)).optional(), level: z.enum(["team", "managers"]).optional(), course: uuid.optional() }).parse(v);
    await withUser(ctx.userId, async (tx) => {
      const rows = await tx<{ id: string; status: string; c: Content | null }[]>`select id, status, hq_content(id) as c from hq_items where id = any(${list}::uuid[]) and organization_id = ${ctx.organization.id}`;
      if (rows.length !== list.length || rows.some((r) => !r.c)) throw new AuthzError();
      if (set.department || set.audience || set.level) for (const r of rows) await tx`select hq_save(${ctx.organization.id}, null, ${r.id}, null, ${tx.json({ ...r.c, ...(set.department && { department: set.department }), ...(set.audience && { audience: set.audience }), ...(set.level && { level: set.level }) } as never)}, ${r.status === "approved" ? "publish" : r.status === "review" ? "submit" : "draft"}, 'Changed with others')`;
      if (set.course) {
        const [k] = await tx<{ c: Content | null; status: string }[]>`select hq_content(id) as c, status from hq_items where id = ${set.course} and kind = 'course'`;
        if (!k?.c) throw new AuthzError();
        const links = k.c.links ?? [], add = list.filter((i) => i !== set.course && !links.some((l) => l.to === i));
        await tx`select hq_save(${ctx.organization.id}, null, ${set.course}, null, ${tx.json({ ...k.c, links: [...links, ...add.map((to) => ({ to, rel: "lesson", section: links.at(-1)?.section ?? "" }))] } as never)}, ${k.status === "approved" ? "publish" : "submit"}, 'Added lessons')`;
      }
    });
    return done(`${list.length} updated`);
  } catch (e) { return fail(e); }
}
