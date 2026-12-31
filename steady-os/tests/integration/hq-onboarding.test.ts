import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withSystem, withUser } from "@/lib/db";
import { encrypt } from "@/lib/crypto";
import { hashLink, newLink } from "@/lib/hq/invite";
import { adoptDrive, children, metadata, parseKey, place, streamDrive, syncFolder, type Folder } from "@/lib/hq/drive";
import type { DriveInfo } from "@/lib/hq/types";
import { startDrive } from "../support/drive.mjs";
import { admin, makeLocation, makeUser } from "../support/db";

let C: { orgId: string; locationId: string }, R: { orgId: string; locationId: string }, drive: Awaited<ReturnType<typeof startDrive>>;
const u: Record<string, string> = {}, no = /can't|only|don't|not allowed|permission|someone else/i;
const invite = (who: string, v: object, loc: string | null = C.locationId, hash = newLink().hash) => withUser(u[who], (tx) => tx<{ r: { state: string; id: string } }[]>`select hq_invite(${C.orgId}, ${loc}, ${tx.json({ first: "", ...v } as never)}, ${hash}) as r`).then((x) => x[0].r);
const signUp = async (email: string) => { const id = crypto.randomUUID(); await admin`insert into auth.users (id, email) values (${id}, ${email})`; return id; };
const make = (o: { title: string; kind?: string; audience?: string[]; level?: string; loc?: string | null; data?: object; url?: string }) => withUser(u.owner, (tx) => tx<{ r: { id: string; slug: string } }[]>`select hq_save(${C.orgId}, ${o.loc ?? null}, null, null, ${tx.json({ kind: o.kind ?? "sop", title: o.title, audience: o.audience ?? [], level: o.level ?? "team", data: o.data ?? {}, source_url: o.url ?? null } as never)}, 'publish') as r`).then((x) => x[0].r);
const can = async (who: string, id: string) => (await withUser(who, (tx) => tx`select 1 from hq_items where id = ${id}`)).length > 0;

beforeAll(async () => {
  C = await makeLocation("Onboard Charlotte"); R = await makeLocation("Onboard Raleigh");
  for (const [k, loc, role] of [["owner", null, "owner"], ["admin", null, "executive_admin"], ["gm", R.locationId, "general_manager"], ["ops", C.locationId, "location_manager"], ["rep", C.locationId, "sales_rep"], ["sub", C.locationId, "subcontractor"]] as const) u[k] = await makeUser(`ob-${k}@test.local`, C.orgId, loc, role);
  drive = await startDrive(); process.env.HQ_DRIVE_BASE = drive.url;
});
afterAll(async () => { await drive.close(); await admin`delete from hq_drive_folders where organization_id = ${C.orgId}`; await admin`delete from integration_connections where provider = 'google_drive'`; await admin`delete from hq_items where organization_id = ${C.orgId}`; await admin`update organizations set features = coalesce(features, '{}') || '{"staffCrm": true}' where id = ${C.orgId}`; await admin.end(); });

describe("inviting people", () => {
  it("turns an invitation into the right role, details and training", async () => {
    const course = await make({ title: "Install course", kind: "course", audience: ["subcontractor"], data: { required_for: [] } });
    expect((await invite("owner", { email: "Pat@Plumb.test", role: "subcontractor", full_name: "Pat Lee", phone: "7045550100", course_id: course.id, access_until: "2099-01-01", manager_id: u.ops })).state).toBe("invited");
    const pat = await signUp("pat@plumb.test");
    const [m] = await admin`select role, location_id, phone, manager_id, access_until::text from memberships where profile_id = ${pat}`;
    expect(m).toMatchObject({ role: "subcontractor", location_id: C.locationId, phone: "7045550100", manager_id: u.ops, access_until: "2099-01-01" });
    expect((await admin`select full_name from profiles where id = ${pat}`)[0].full_name).toBe("Pat Lee");
    expect(await admin`select 1 from hq_assignments where profile_id = ${pat} and item_id = ${course.id}`).toHaveLength(1);
    const once = (id: string) => withUser(id, (tx) => tx`select hq_welcome(${C.orgId}) as w`).then((r) => r[0].w);
    expect([await once(pat), await once(pat)]).toEqual([true, false]);
  });
  it("ignores an expired invitation, and keeps only a scrambled copy of the link", async () => {
    const { url, hash: h } = newLink(), link = url.split("/").pop()!; expect(hashLink(link)).toBe(h);
    await invite("owner", { email: "late@test.local", role: "sales_rep" }, C.locationId, h);
    const [row] = await admin`select * from invitations where email = 'late@test.local'`;
    expect(row.token_hash).toBe(h); expect(JSON.stringify(row)).not.toContain(link);
    await admin`update invitations set expires_at = now() - interval '1 minute' where email = 'late@test.local'`;
    expect(await admin`select 1 from memberships where profile_id = ${await signUp("late@test.local")}`).toHaveLength(0);
  });
  it("stops anyone handing out more than they may", async () => {
    for (const w of ["rep", "sub", "ops"]) await expect(invite(w, { email: "x1@test.local", role: "sales_rep" })).rejects.toThrow(no);
    await expect(invite("gm", { email: "x2@test.local", role: "sales_rep" }, C.locationId)).rejects.toThrow(no); // another location
    await expect(invite("gm", { email: "x3@test.local", role: "executive_admin" }, R.locationId)).rejects.toThrow(no);
    await expect(invite("admin", { email: "x4@test.local", role: "owner" }, null)).rejects.toThrow(no);
    expect((await invite("gm", { email: "x5@test.local", role: "sales_rep" }, R.locationId)).state).toBe("invited");
    await expect(withUser(u.rep, (tx) => tx`select hq_person(${C.orgId}, ${u.rep}, '{"role": "owner"}')`)).rejects.toThrow(no);
    await expect(withUser(u.rep, (tx) => tx`update memberships set role = 'owner' where profile_id = ${u.rep}`).then((r) => { if (!r.count) throw new Error("not allowed"); })).rejects.toThrow(no);
    await expect(withUser(u.rep, (tx) => tx`select token_hash from invitations`).then((r) => { if (!r.length) throw new Error("not allowed"); })).rejects.toThrow(no);
  });
  it("cuts access off when it ends, by hand or by date, and gives it back", async () => {
    const doc = await make({ title: "Any employee page" }), away = await makeUser("ob-away@test.local", C.orgId, C.locationId, "sales_rep");
    const set = (v: object) => withUser(u.owner, (tx) => tx`select hq_person(${C.orgId}, ${away}, ${tx.json(v as never)})`);
    expect(await can(away, doc.id)).toBe(true);
    await set({ active: false }); expect(await can(away, doc.id)).toBe(false);
    await set({ active: true }); expect(await can(away, doc.id)).toBe(true);
    await set({ role: "sales_rep", location_id: C.locationId, access_until: "2020-01-01" }); expect(await can(away, doc.id)).toBe(false);
    expect((await admin`select count(*)::int as n from audit_log where entity_id = ${away} and action = 'hq.person_change'`)[0].n).toBe(3);
  });
  it("gives one person extra reach without changing their role", async () => {
    const helper = await makeUser("ob-helper@test.local", C.orgId, C.locationId, "sales_rep"), c = { kind: "sop", title: "Written by a rep", data: {} };
    const write = () => withUser(helper, (tx) => tx`select hq_save(${C.orgId}, null, null, null, ${tx.json(c)}, 'submit')`);
    await expect(write()).rejects.toThrow(no);
    await withUser(u.owner, (tx) => tx`select hq_person(${C.orgId}, ${helper}, ${tx.json({ role: "sales_rep", location_id: C.locationId, extra: ["hq.edit"] })})`);
    await write();
    await expect(withUser(u.owner, (tx) => tx`select hq_person(${C.orgId}, ${helper}, ${tx.json({ role: "sales_rep", location_id: C.locationId, extra: ["settings.manage"] })})`)).rejects.toThrow();
  });
});

describe("the older CRM", () => {
  it("is closed to staff once the company runs on Flyra, and stays open to owner and administrator", async () => {
    const may = (w: string, p: string) => withUser(u[w], (tx) => tx`select has_permission(${C.locationId}, ${p}) as ok`).then((r) => r[0].ok);
    await admin`update organizations set features = coalesce(features, '{}') || '{"staffCrm": true}' where id = ${C.orgId}`;
    expect(await may("rep", "customers.view")).toBe(true);
    await admin`update organizations set features = coalesce(features, '{}') - 'staffCrm' where id = ${C.orgId}`;
    expect([await may("rep", "customers.view"), await may("ops", "customers.view"), await may("rep", "hq.view"), await may("owner", "customers.view"), await may("admin", "customers.view")]).toEqual([false, false, true, true, true]);
  });
});

describe("a new location", () => {
  it("has company training at once, copies only local pages, and never copies twice", async () => {
    const all = await make({ title: "Company wide page" }), local = await make({ title: "Charlotte permit note", loc: C.locationId });
    await withUser(u.owner, (tx) => tx`select hq_assign(${C.orgId}, ${C.locationId}, ${all.id}, null, 'sales_rep'::app_role, null)`);
    expect([await can(u.gm, all.id), await can(u.gm, local.id)]).toEqual([true, false]);
    const copy = () => withUser(u.owner, (tx) => tx`select hq_copy_place(${C.locationId}, ${R.locationId}) as r`).then((r) => r[0].r);
    expect(await copy()).toMatchObject({ documents: 1, assignments: 1 }); expect(await copy()).toMatchObject({ documents: 0, assignments: 0 });
    expect((await admin`select status from hq_items where location_id = ${R.locationId}`).map((r) => r.status)).toEqual(["draft"]);
    expect(await admin`select 1 from hq_items where organization_id = ${C.orgId} and title = 'Company wide page'`).toHaveLength(1);
    await expect(withUser(u.gm, (tx) => tx`select hq_copy_place(${C.locationId}, ${R.locationId})`)).rejects.toThrow(no);
  });
});

describe("Google Drive", () => {
  const F = "application/vnd.google-apps.folder", FILES = [
    { id: "folderInstaller01", name: "Installer Training", mimeType: F, shared: true }, { id: "folderVideos00001", name: "01 Installation videos", mimeType: F, parents: ["folderInstaller01"] }, { id: "folderEmpty000001", name: "02 Manufacturer manuals", mimeType: F, parents: ["folderInstaller01"] }, { id: "folderBrochures01", name: "03 Brochures", mimeType: F, parents: ["folderInstaller01"] },
    { id: "videoWalkthrough1", name: "01 Installation walkthrough.mp4", mimeType: "video/mp4", parents: ["folderVideos00001"], md5Checksum: "aaa", size: "30", body: "0123456789".repeat(3) }, { id: "videoCopy00000001", name: "Installation Video.mp4", mimeType: "video/mp4", parents: ["folderInstaller01"], md5Checksum: "aaa", size: "30" },
    { id: "brochurePro000001", name: "01 FilterSoft Pro.pdf", mimeType: "application/pdf", parents: ["folderBrochures01"], md5Checksum: "bbb", size: "500" }, { id: "docGuide000000001", name: "START HERE", mimeType: "application/vnd.google-apps.document", parents: ["folderInstaller01"] },
    { id: "privateMargins001", name: "Margins.pdf", mimeType: "application/pdf" }, // never shared with the connection
  ];
  let f: Folder, slot: string;
  const item = async (id: string) => (await admin<{ id: string; status: string; title: string; kind: string; data: Record<string, unknown>; drive: DriveInfo; level: string; tags: string[] }[]>`select * from hq_items where drive_id = ${id} and organization_id = ${C.orgId} and status <> 'archived'`)[0];
  it("connects with a robot key and sees only what was shared with it", async () => {
    const key = parseKey(drive.key); drive.set(FILES);
    expect(() => parseKey("{}")).toThrow(/service account/); expect(() => parseKey("nope")).toThrow(/key file/);
    expect((await children(key, null)).map((x) => x.name)).toEqual(["Installer Training"]);
    await expect(metadata(key, "privateMargins001")).rejects.toThrow(/Share it/);
    const [c] = await admin`insert into integration_connections (organization_id, provider, status, external_account_id) values (${C.orgId}, 'google_drive', 'connected', ${key.client_email}) returning id`;
    await admin`insert into integration_secrets (connection_id, access_token_enc) values (${c.id}, ${encrypt(JSON.stringify(key))})`;
    for (const w of ["owner", "sub"]) expect(await withUser(u[w], (tx) => tx`select * from integration_secrets`).catch(() => [])).toHaveLength(0);
  });
  it("finds nested files, fills the lesson that was waiting, skips an exact copy and leaves the rest to review", async () => {
    slot = (await make({ title: "Watch: a full install", kind: "lesson", audience: ["subcontractor"], data: { slot: "installation walkthrough|installation video" } })).id;
    [f] = await admin<Folder[]>`insert into hq_drive_folders (organization_id, folder_id, name, audience, level) values (${C.orgId}, 'folderInstaller01', 'Installer Training', '{subcontractor}', 'team') returning *`;
    const r = await syncFolder(f, u.owner);
    // Which of the two identical videos comes first depends on the folder walk; exactly one is used.
    expect(r).toMatchObject({ found: 4, added: 2, matched: 1, missing: 0 }); expect(r.twins).toHaveLength(1);
    expect((await admin`select drive_id from hq_items where id = ${slot}`)[0].drive_id).toMatch(/^video/);
    const b = await item("brochurePro000001");
    expect(b).toMatchObject({ status: "review", title: "FilterSoft Pro", kind: "file" }); expect(b.data).toMatchObject({ category: "Brochures", products: ["combo"], order: 1 });
    expect(await can(u.sub, b.id)).toBe(false);
    await withUser(u.owner, (tx) => tx`select hq_status(array[${b.id}]::uuid[], 'approved')`);
    expect([await can(u.sub, b.id), await can(u.rep, b.id)]).toEqual([true, false]);
  });
  it("notices a changed file without making a second one, and a missing file without deleting anything", async () => {
    const count = async () => (await admin`select count(*)::int as n from hq_items where organization_id = ${C.orgId} and drive_id is not null`)[0].n, before = await count();
    drive.set(FILES.map((x) => (x.id === "brochurePro000001" ? { ...x, modifiedTime: "2027-01-05T00:00:00.000Z", md5Checksum: "ccc" } : x)));
    expect(await syncFolder(f, u.owner)).toMatchObject({ added: 0, changed: 1 }); expect((await item("brochurePro000001")).drive.state).toBe("changed"); expect(await count()).toBe(before);
    drive.set(FILES.filter((x) => x.id !== "docGuide000000001"));
    expect((await syncFolder(f, u.owner)).missing).toBe(1); expect((await item("docGuide000000001")).drive.state).toBe("missing");
    drive.set([]); await expect(syncFolder(f, u.owner)).resolves.toMatchObject({ found: 0 });
    drive.set(FILES); await syncFolder(f, u.owner); expect((await item("docGuide000000001")).drive.state).toBe("ok");
    expect(await admin`select 1 from hq_drive_runs where folder = ${f.id}`).toHaveLength(5);
    expect(drive.calls.filter((c: string) => !/^(GET|PUT \/control|POST \/token)/.test(c))).toEqual([]); // nothing in Drive is ever written
  });
  it("publishes by itself only when the folder says so", async () => {
    const auto = { ...f, auto_publish: true };
    await withSystem((tx) => place(tx, C.orgId, { id: "autoFile000000001", name: "Auto.pdf", mime: "application/pdf", size: 10, modified: null, md5: null, url: null, path: [] }, auto, u.owner));
    expect((await item("autoFile000000001")).status).toBe("approved");
  });
  it("sends a file in pieces, turns a Google Doc into a PDF and never runs an unknown type", async () => {
    const v: DriveInfo = { mime: "video/mp4", name: "v.mp4", size: 30, modified: null, md5: null, path: [], folder: null, state: "ok" };
    const part = await streamDrive(C.orgId, "videoWalkthrough1", v, "bytes=10-14", false);
    expect([part.status, part.headers.get("content-range"), await part.text()]).toEqual([206, "bytes 10-14/30", "01234"]);
    const doc = await streamDrive(C.orgId, "docGuide000000001", { ...v, mime: "application/vnd.google-apps.document", name: "Guide" }, null, false);
    expect([doc.headers.get("content-type"), (await doc.text()).slice(0, 5)]).toEqual(["application/pdf", "%PDF-"]);
    const odd = await streamDrive(C.orgId, "brochurePro000001", { ...v, mime: "text/html" }, null, false);
    expect([odd.headers.get("content-type"), odd.headers.get("content-disposition")?.slice(0, 10)]).toEqual(["application/octet-stream", "attachment"]); await odd.text();
    await expect(streamDrive(C.orgId, "videoWalkthrough1", { ...v, size: 40e9 }, null, false)).rejects.toThrow(/too large/);
  });
  it("forgets the file when an editor points the document somewhere else, and only hands files over on purpose", async () => {
    const b = await item("brochurePro000001");
    const c = (await withUser(u.owner, (tx) => tx`select hq_content(${b.id}) as c`))[0].c;
    await withUser(u.owner, (tx) => tx`select hq_save(${C.orgId}, null, ${b.id}, null, ${tx.json({ ...c, source_url: "https://example.com/new.pdf" })}, 'publish')`);
    expect((await admin`select drive_id from hq_items where id = ${b.id}`)[0].drive_id).toBeNull();
    const plain = await make({ title: "Points at a private file", url: "https://drive.google.com/file/d/privateMargins001/view" });
    await adoptDrive(C.orgId, plain.id, "privateMargins001");
    expect((await admin`select drive_id from hq_items where id = ${plain.id}`)[0].drive_id).toBeNull();
    for (const w of ["rep", "sub", "ops"]) expect(await withUser(u[w], (tx) => tx`select * from hq_drive_folders`)).toHaveLength(0);
    await expect(withUser(u.sub, (tx) => tx`update hq_items set drive_id = 'privateMargins001' where id = ${slot}`).then((r) => { if (!r.count) throw new Error("not allowed"); })).rejects.toThrow(no);
  });
});
