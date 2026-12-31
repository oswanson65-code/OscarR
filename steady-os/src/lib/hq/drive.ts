import "server-only";
import { createSign } from "node:crypto";
import { decrypt } from "@/lib/crypto";
import { withSystem, type Tx } from "@/lib/db";
import { FlowError } from "@/lib/backoffice/flow";
import { devAuthAllowed } from "@/lib/env";
import { fits, readFile, type Found } from "@/lib/hq/classify";
import { PROXY_MAX, type Content, type Data, type Dept, type DriveInfo, type Level } from "@/lib/hq/types";
import type { Role } from "@/lib/auth/permissions";

/**
 * Google Drive, read only. Steady HQ signs in as its own robot account and sees nothing except the folders someone
 * shared with that account's email. Files stay in Drive: employees get them through /api/hq/file after the database has
 * agreed they may, so nobody needs their own access in Drive and nothing has to be public.
 */
const REAL = { api: "https://www.googleapis.com/drive/v3", token: "https://oauth2.googleapis.com/token" };
const at = () => (process.env.HQ_DRIVE_BASE && (devAuthAllowed() || process.env.NODE_ENV === "test") ? { api: `${process.env.HQ_DRIVE_BASE}/drive/v3`, token: `${process.env.HQ_DRIVE_BASE}/token` } : REAL);
export type DriveKey = { client_email: string; private_key: string };
export class DriveError extends FlowError { constructor(message: string, readonly status = 0) { super(message); } }

export function parseKey(raw: string): DriveKey {
  let k: Partial<DriveKey> & { type?: string };
  try { k = JSON.parse(raw); } catch { throw new DriveError("That isn't a key file. Open the .json file Google gave you, copy all of it and paste it here."); }
  if (k.type !== "service_account" || !k.client_email?.endsWith(".gserviceaccount.com") || !k.private_key?.includes("PRIVATE KEY")) throw new DriveError("That isn't a service account key. In Google Cloud, open the service account, then Keys, Add key, JSON.");
  return { client_email: k.client_email, private_key: k.private_key };
}

const tokens = new Map<string, { t: string; until: number }>();
export async function tokenFor(k: DriveKey): Promise<string> {
  const had = tokens.get(k.client_email);
  if (had && had.until > Date.now()) return had.t;
  const enc = (o: object) => Buffer.from(JSON.stringify(o)).toString("base64url"), now = Math.floor(Date.now() / 1000);
  const claim = `${enc({ alg: "RS256", typ: "JWT" })}.${enc({ iss: k.client_email, scope: "https://www.googleapis.com/auth/drive.readonly", aud: REAL.token, iat: now, exp: now + 3600 })}`;
  let sig: string;
  try { sig = createSign("RSA-SHA256").update(claim).sign(k.private_key, "base64url"); } catch { throw new DriveError("The key file is damaged. Make a new key in Google Cloud and paste that one."); }
  const r = await fetch(at().token, { method: "POST", signal: AbortSignal.timeout(15_000), headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: `${claim}.${sig}` }) }).catch(() => null);
  const b = (await r?.json().catch(() => null)) as { access_token?: string } | null;
  if (!r?.ok || !b?.access_token) throw new DriveError(r ? "Google didn't accept this key. It may have been deleted. Make a new one and paste it." : "Google didn't answer. Try again in a minute.", r?.status);
  tokens.set(k.client_email, { t: b.access_token, until: Date.now() + 50 * 60_000 });
  return b.access_token;
}

async function call(k: DriveKey, path: string, params: Record<string, string>, init: RequestInit = {}) {
  const r = await fetch(`${at().api}${path}?${new URLSearchParams({ supportsAllDrives: "true", ...params })}`, { ...init, headers: { ...init.headers, authorization: `Bearer ${await tokenFor(k)}` } }).catch(() => null);
  if (!r) throw new DriveError("Google Drive didn't answer. Try again in a minute.");
  if (r.ok) return r;
  const why = await r.text().catch(() => "");
  if (/accessNotConfigured|has not been used/.test(why)) throw new DriveError("The Google Drive API isn't switched on for this Google Cloud project. Open APIs & Services, find Google Drive API and press Enable.", 403);
  throw new DriveError(r.status === 404 || r.status === 403 ? "Steady HQ can't open that in Drive. Share it with the connection's email as Viewer." : r.status === 401 ? "Google stopped accepting the key. Paste a new one." : `Google Drive had a problem (${r.status}). Try again.`, r.status);
}

const FIELDS = "id,name,mimeType,size,modifiedTime,md5Checksum,webViewLink,trashed,shortcutDetails(targetId,targetMimeType)";
export type DriveFile = { id: string; name: string; mimeType: string; size?: string; modifiedTime?: string; md5Checksum?: string; webViewLink?: string; trashed?: boolean; shortcutDetails?: { targetId: string; targetMimeType: string } };
export const FOLDER = "application/vnd.google-apps.folder";
export const metadata = async (k: DriveKey, id: string) => (await call(k, `/files/${encodeURIComponent(id)}`, { fields: FIELDS }, { signal: AbortSignal.timeout(15_000) })).json() as Promise<DriveFile>;
async function query(k: DriveKey, q: string): Promise<DriveFile[]> {
  const out: DriveFile[] = [];
  for (let page = ""; ; ) {
    const r = (await (await call(k, "/files", { q, pageSize: "1000", orderBy: "folder,name_natural", includeItemsFromAllDrives: "true", fields: `nextPageToken,files(${FIELDS})`, ...(page && { pageToken: page }) }, { signal: AbortSignal.timeout(20_000) })).json()) as { files?: DriveFile[]; nextPageToken?: string };
    out.push(...(r.files ?? []));
    if (!r.nextPageToken || out.length >= 3000) return out;
    page = r.nextPageToken;
  }
}
/** What is directly in a folder, or everything shared with the connection. */
export const children = (k: DriveKey, id: string | null) => query(k, id ? `'${id.replace(/[^\w-]/g, "")}' in parents and trashed = false` : "sharedWithMe = true and trashed = false");

/** Every file below a folder, with the folder names above each one. Stops at 6 levels or 2,000 files and says so. */
export async function walk(k: DriveKey, id: string): Promise<{ files: Found[]; whole: boolean }> {
  const files: Found[] = [], seen = new Set([id]);
  let level: { id: string; path: string[] }[] = [{ id, path: [] }], whole = true;
  for (let depth = 0; level.length; depth++) {
    if (depth > 6 || files.length > 2000) { whole = false; break; }
    const next: typeof level = [];
    for (let i = 0; i < level.length; i += 6) await Promise.all(level.slice(i, i + 6).map(async (f) => {
      for (const c of await children(k, f.id)) {
        const real = c.shortcutDetails ? { id: c.shortcutDetails.targetId, mimeType: c.shortcutDetails.targetMimeType } : c;
        if (seen.has(real.id)) continue;
        seen.add(real.id);
        if (real.mimeType === FOLDER) { if (!c.shortcutDetails) next.push({ id: c.id, path: [...f.path, c.name] }); continue; }
        const m = c.shortcutDetails ? await metadata(k, real.id).catch(() => null) : c;
        if (m) files.push({ id: m.id, name: c.name, mime: m.mimeType, size: m.size ? Number(m.size) : null, modified: m.modifiedTime ?? null, md5: m.md5Checksum ?? null, url: m.webViewLink ?? null, path: f.path });
      }
    }));
    level = next;
  }
  return { files, whole };
}

// ---------------------------------------------------------------- the connection
export async function driveKey(org: string): Promise<DriveKey | null> {
  const [c] = await withSystem((tx) => tx<{ enc: string }[]>`select s.access_token_enc as enc from integration_connections c join integration_secrets s on s.connection_id = c.id where c.provider = 'google_drive' and c.organization_id = ${org} and c.status = 'connected'`);
  return c?.enc ? (JSON.parse(decrypt(c.enc)) as DriveKey) : null;
}
export async function driveState(org: string): Promise<{ on: boolean; email: string | null }> {
  const [c] = await withSystem((tx) => tx<{ email: string | null; status: string }[]>`select external_account_id as email, status from integration_connections where provider = 'google_drive' and organization_id = ${org}`);
  return { on: c?.status === "connected", email: c?.email ?? null };
}

// ---------------------------------------------------------------- bringing files in
export type Folder = { id: string; organization_id: string; folder_id: string; name: string; auto_publish: boolean; department: Dept; audience: Role[]; level: Level; location_id: string | null; checked_at: Date | null; last_error: string | null };
type Into = Pick<Folder, "auto_publish" | "department" | "audience" | "level" | "location_id"> & { id: string | null };

/** Google's own player works for anyone only when the file is shared by link. Checked without signing in. */
export async function byLink(id: string): Promise<boolean> {
  const r = await fetch(`https://drive.google.com/file/d/${id}/preview`, { redirect: "manual", signal: AbortSignal.timeout(8000) }).catch(() => null);
  return r?.status === 200;
}

/** Puts one file where it belongs: the document already waiting for it, or a new one. */
export async function place(tx: Tx, org: string, f: Found, into: Into, by: string): Promise<"added" | "matched" | "changed" | "same"> {
  const [old] = await tx<{ id: string; drive: DriveInfo | null; status: string }[]>`select id, drive, status from hq_items where organization_id = ${org} and drive_id = ${f.id} order by status = 'archived' limit 1`;
  const g = readFile(f, into.department), link = f.mime.startsWith("video/") && (f.size ?? 0) > PROXY_MAX ? await byLink(f.id) : undefined;
  const info: DriveInfo = { mime: f.mime, size: f.size, modified: f.modified, md5: f.md5, path: f.path, name: f.name, folder: into.id, state: "ok", ...(link !== undefined && { link }) };
  if (old) {
    const moved = !!old.drive?.modified && !!f.modified && old.drive.modified !== f.modified;
    await tx`update hq_items set drive = ${tx.json({ ...old.drive, ...info, state: moved || old.drive?.state === "changed" ? "changed" : "ok" } as never)} where id = ${old.id}`;
    return moved ? "changed" : "same";
  }
  const url = f.url ?? `https://drive.google.com/file/d/${f.id}/view`;
  // A document that was already pointing at this file, or a lesson written ahead of its video.
  const open = await tx<{ id: string; slot: string | null; hit: boolean }[]>`select id, data->>'slot' as slot, position(${f.id} in coalesce(source_url, '')) > 0 as hit from hq_items where organization_id = ${org} and drive_id is null and status <> 'archived' and ((position(${f.id} in coalesce(source_url, '')) > 0 and (status = 'approved' or created_by = ${by})) or (data ? 'slot' and source_url is null and file_path is null))`;
  const slot = open.find((o) => o.hit) ?? open.find((o) => o.slot && fits(o.slot, f.name));
  if (slot) {
    await tx`update hq_items set source_url = ${url}, drive_id = ${f.id}, drive = ${tx.json(info as never)}, tags = array_remove(tags, 'needs-details'), updated_at = now() where id = ${slot.id}`;
    return "matched";
  }
  const c: Content = { kind: g.kind, title: g.title, summary: "", body: "", data: { ...(g.category && { category: g.category }), ...(g.product && { products: [g.product] }), ...(g.order !== null && { order: g.order }) } as Data, department: g.department, tags: g.tags, audience: into.audience, level: into.level, source_kind: g.source, source_url: url, links: [] };
  const slug = `${g.title.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60) || "file"}-${f.id.slice(-5).toLowerCase().replace(/[^a-z0-9]/g, "0")}`;
  const [i] = await tx<{ id: string }[]>`insert into hq_items (organization_id, location_id, slug, kind, title, status, created_by, drive_id, drive, reviewed_at, reviewed_by)
    values (${org}, ${into.location_id}, ${slug}, ${c.kind}, ${c.title}, ${into.auto_publish ? "approved" : "review"}, ${by}, ${f.id}, ${tx.json(info as never)}, ${into.auto_publish ? new Date() : null}, ${into.auto_publish ? by : null}) on conflict do nothing returning id`;
  if (!i) return "same";
  await tx`select hq_apply(${i.id}, ${tx.json(c as never)})`;
  return "added";
}
/** Lets a document whose link points at a Drive file open it through the connection. Quietly does nothing when it can't. */
export async function adoptDrive(org: string, item: string, file: string): Promise<void> {
  try {
    const key = await driveKey(org);
    if (!key) return;
    const m = await metadata(key, file), n = m.size ? Number(m.size) : null, link = m.mimeType.startsWith("video/") && (n ?? 0) > PROXY_MAX ? await byLink(m.id) : undefined;
    const info: DriveInfo = { mime: m.mimeType, name: m.name, size: n, modified: m.modifiedTime ?? null, md5: m.md5Checksum ?? null, path: [], folder: null, state: "ok", ...(link !== undefined && { link }) };
    await withSystem((tx) => tx`update hq_items set drive_id = ${m.id}, drive = ${tx.json(info as never)} where id = ${item} and drive_id is distinct from ${m.id} and not exists (select 1 from hq_items o where o.organization_id = ${org} and o.drive_id = ${m.id} and o.status <> 'archived')`);
  } catch (e) { console.error("drive link not adopted", e instanceof Error ? e.message : e); }
}



export type Run = { found: number; added: number; matched: number; changed: number; missing: number; twins: { name: string; same: string }[] };
/** Looks through a connected folder and brings the library up to date. Nothing in Drive is ever changed. */
export async function syncFolder(f: Folder, by: string): Promise<Run> {
  const run: Run = { found: 0, added: 0, matched: 0, changed: 0, missing: 0, twins: [] };
  try {
    const key = await driveKey(f.organization_id);
    if (!key) throw new DriveError("Google Drive isn't connected.");
    const { files, whole } = await walk(key, f.folder_id);
    run.found = files.length;
    const copies = new Map<string, { id: string; name: string }>();
    await withSystem(async (tx) => { for (const o of await tx<{ id: string; md5: string; name: string }[]>`select drive_id as id, drive->>'md5' as md5, title as name from hq_items where organization_id = ${f.organization_id} and drive->>'md5' is not null and status <> 'archived'`) copies.set(o.md5, o); });
    for (const x of files) {
      const twin = x.md5 ? copies.get(x.md5) : undefined;
      if (twin && twin.id !== x.id) { run.twins.push({ name: [...x.path, x.name].join(" / "), same: twin.name }); continue; }
      if (x.md5) copies.set(x.md5, { id: x.id, name: x.name });
      const r = await withSystem((tx) => place(tx, f.organization_id, x, f, by));
      if (r !== "same") run[r]++;
    }
    const ids = files.map((x) => x.id);
    if (whole) run.missing = (await withSystem((tx) => tx`update hq_items set drive = drive || '{"state": "missing"}' where organization_id = ${f.organization_id} and drive->>'folder' = ${f.id} and drive_id <> all(${ids}::text[]) and status <> 'archived' and drive->>'state' <> 'missing' returning id`)).length;
    await withSystem(async (tx) => { await tx`update hq_drive_folders set checked_at = now(), last_error = null where id = ${f.id}`; await tx`insert into hq_drive_runs ${tx({ folder: f.id, by, ...run, twins: run.twins as never })}`; });
    return run;
  } catch (e) {
    const m = e instanceof DriveError ? e.message : "The check didn't finish. Try again.";
    await withSystem(async (tx) => { await tx`update hq_drive_folders set checked_at = now(), last_error = ${m} where id = ${f.id}`; await tx`insert into hq_drive_runs ${tx({ folder: f.id, by, ...run, twins: run.twins as never, error: m })}`; });
    if (e instanceof DriveError) throw e;
    throw e;
  }
}

/** Checks files added one at a time, and YouTube, Loom and Vimeo links, for ones that no longer open. */
export async function checkLinks(org: string): Promise<{ checked: number; broken: number }> {
  const key = await driveKey(org);
  const rows = await withSystem((tx) => tx<{ id: string; drive_id: string | null; source_url: string; drive: DriveInfo | null }[]>`select id, drive_id, source_url, drive from hq_items where organization_id = ${org} and status <> 'archived' and source_url is not null and (drive->>'folder' is null) and (drive_id is not null or source_url ~ '^https://([a-z]+\\.)?(youtube\\.com|youtu\\.be|loom\\.com|vimeo\\.com)/') limit 300`);
  let checked = 0, broken = 0;
  for (let i = 0; i < rows.length; i += 8) await Promise.all(rows.slice(i, i + 8).map(async (r) => {
    let ok: boolean | null = null;
    if (r.drive_id) { if (key) ok = await metadata(key, r.drive_id).then((m) => !m.trashed, (e) => (e.status === 404 || e.status === 403 ? false : null)); }
    else {
      const h = new URL(r.source_url).hostname, base = /loom/.test(h) ? "https://www.loom.com/v1/oembed" : /vimeo/.test(h) ? "https://vimeo.com/api/oembed.json" : "https://www.youtube.com/oembed";
      const a = await fetch(`${base}?format=json&url=${encodeURIComponent(r.source_url)}`, { signal: AbortSignal.timeout(8000) }).catch(() => null);
      ok = !a || a.status >= 500 || a.status === 429 ? null : a.ok;
    }
    if (ok === null) return;
    checked++; if (!ok) broken++;
    await withSystem((tx) => tx`update hq_items set drive = coalesce(drive, '{}') || ${tx.json({ state: ok ? "ok" : "missing" })} where id = ${r.id}`);
  }));
  return { checked, broken };
}

// ---------------------------------------------------------------- opening files
const CHUNK = 8 * 1024 * 1024;
/** Shown in the page as they are. Everything else is only ever a download, so a file can't run code as Steady HQ. */
const SHOW = /^(application\/pdf|image\/(png|jpe?g|gif|webp|avif)|video\/|audio\/|text\/plain)/;

export async function streamDrive(org: string, id: string, info: DriveInfo, range: string | null, download: boolean): Promise<Response> {
  const key = await driveKey(org);
  if (!key) throw new DriveError("Google Drive isn't connected.");
  const native = info.mime.startsWith("application/vnd.google-apps."), media = /^(video|audio)\//.test(info.mime);
  if (media && (info.size ?? 0) > PROXY_MAX) throw new DriveError("This video is too large to play here.");
  const type = native ? "application/pdf" : SHOW.test(info.mime) ? info.mime : "application/octet-stream", name = native ? `${info.name}.pdf` : info.name;
  let want: string | null = null;
  const m = range?.match(/^bytes=(\d+)-(\d*)$/);
  // Media goes out a piece at a time, so skipping ahead is quick and nobody streams a whole file by opening a page.
  if (m && !native) { const from = Number(m[1]), to = m[2] ? Number(m[2]) : Infinity; want = `bytes=${from}-${media ? Math.min(to, from + CHUNK - 1) : m[2]}`; }
  const r = native ? await call(key, `/files/${encodeURIComponent(id)}/export`, { mimeType: "application/pdf" })
    : await call(key, `/files/${encodeURIComponent(id)}`, { alt: "media" }, want ? { headers: { range: want } } : {});
  const h = new Headers({ "content-type": type, "cache-control": "private, no-store", "x-content-type-options": "nosniff", "content-disposition": `${download || type === "application/octet-stream" ? "attachment" : "inline"}; filename*=UTF-8''${encodeURIComponent(name)}` });
  for (const k of ["content-length", "content-range"]) { const v = r.headers.get(k); if (v) h.set(k, v); }
  if (!native) h.set("accept-ranges", "bytes");
  return new Response(r.body, { status: r.status, headers: h });
}
