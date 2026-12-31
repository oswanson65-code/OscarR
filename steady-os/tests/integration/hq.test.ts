import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withUser } from "@/lib/db";
import { STARTER } from "@/lib/hq/starter";
import { admin, makeLocation, makeUser } from "../support/db";

/** What each role can really read and change, asked of the database directly, the way a curious employee could. */
let C: { orgId: string; locationId: string }, R: { orgId: string; locationId: string }, other: { org: string; user: string };
const u: Record<string, string> = {};
const id = async (slug: string, org = C.orgId) => (await admin<{ id: string }[]>`select id from hq_items where slug = ${slug} and organization_id = ${org}`)[0]?.id;
const sees = async (who: string, slug: string) => (await withUser(u[who], (tx) => tx`select 1 from hq_items where slug = ${slug}`)).length > 0;
const save = (who: string, c: object, mode = "publish", o: { id?: string; loc?: string; base?: string; ack?: boolean } = {}) =>
  withUser(u[who], (tx) => tx<{ r: { id: string; slug: string; state: string } }[]>`select hq_save(${C.orgId}, ${o.loc ?? null}, ${o.id ?? null}, ${o.base ?? null}, ${tx.json(c as never)}, ${mode}, '', ${o.ack ?? false}) as r`).then((x) => x[0].r);
const denied = /not allowed|isn''t|isn't|can't|don't|only|permission|row-level|Only/i;

beforeAll(async () => {
  C = await makeLocation("Charlotte HQ"); R = await makeLocation("Raleigh HQ");
  for (const [k, loc, role] of [["owner", null, "owner"], ["gmR", R.locationId, "general_manager"], ["ops", C.locationId, "location_manager"], ["rep", C.locationId, "sales_rep"], ["mkt", C.locationId, "marketing_manager"], ["tech", C.locationId, "technician"], ["sub", C.locationId, "subcontractor"], ["new", C.locationId, "trainee"], ["books", C.locationId, "accountant"]] as const) u[k] = await makeUser(`hq-${k}@test.local`, C.orgId, loc, role);
  const [o] = await admin<{ id: string }[]>`insert into organizations (name) values ('Other Co') returning id`;
  other = { org: o.id, user: await makeUser("hq-stranger@test.local", o.id, null, "owner") }; u.stranger = other.user;
  await withUser(u.owner, (tx) => tx`select hq_import(${C.orgId}, ${tx.json(STARTER as never)})`);
});
afterAll(async () => { await admin`delete from hq_items where organization_id = ${C.orgId}`; await admin.end(); });

describe("the starter library", () => {
  it("arrives complete, hidden from employees, and a second click adds nothing", async () => {
    const [{ n }] = await admin`select count(*)::int as n from hq_items where organization_id = ${C.orgId} and status = 'review'`;
    expect(n).toBe(STARTER.length);
    for (const w of ["rep", "tech", "sub", "new"]) expect(await withUser(u[w], (tx) => tx`select 1 from hq_items`)).toHaveLength(0);
    expect((await withUser(u.owner, (tx) => tx`select hq_import(${C.orgId}, ${tx.json(STARTER as never)}) as n`))[0].n).toBe(0);
    for (const w of ["rep", "ops", "gmR", "stranger"]) await expect(withUser(u[w], (tx) => tx`select hq_import(${C.orgId}, '[]'::jsonb)`)).rejects.toThrow(denied);
  });
  it("only the owner can approve company documents", async () => {
    const item = await id("run-a-sales-call");
    for (const w of ["rep", "ops", "gmR", "mkt"]) { await withUser(u[w], (tx) => tx`select hq_status(array[${item}]::uuid[], 'approved')`).catch(() => {}); expect((await admin`select status from hq_items where id = ${item}`)[0].status).toBe("review"); }
    const all = (await admin<{ id: string }[]>`select id from hq_items where organization_id = ${C.orgId}`).map((r) => r.id);
    await withUser(u.owner, (tx) => tx`select hq_status(${all}::uuid[], 'approved')`);
    expect(await sees("rep", "run-a-sales-call")).toBe(true);
  });
});

describe("who can read what", () => {
  it.each([
    ["rep", "too-expensive", true], ["rep", "run-a-sales-call", true], ["rep", "how-to-hire-a-plumber", false], ["rep", "how-to-hire-a-sales-rep", false], ["rep", "what-only-oscar-knows", false], ["rep", "steady-business-model", false],
    ["sub", "install-a-system", true], ["sub", "complete-home-system", true], ["sub", "installer-academy", true], ["sub", "too-expensive", false], ["sub", "who-decides-what", false], ["sub", "verify-a-plumbers-paperwork", false], ["sub", "financial-accountability", false], ["sub", "role-bookkeeper", false],
    ["tech", "install-a-system", true], ["tech", "how-to-hire-an-internal-installer", false], ["tech", "financial-accountability", false], ["new", "start-here", true], ["new", "location-launch-plan", false],
    ["books", "role-bookkeeper", true], ["books", "how-to-hire-a-plumber", false], ["mkt", "how-to-hire-marketing", false], ["mkt", "steady-business-model", false],
    ["gmR", "location-launch-plan", true], ["gmR", "how-to-hire-a-plumber", true], ["gmR", "what-only-oscar-knows", false], ["ops", "what-only-oscar-knows", false], ["owner", "what-only-oscar-knows", true], ["stranger", "too-expensive", false],
  ])("%s and %s: %s", async (who, slug, ok) => expect(await sees(who, slug)).toBe(ok));
  it("doesn’t leak titles through links, versions or quiz answers", async () => {
    const secret = (await id("how-to-hire-a-plumber"))!, hidden = await withUser(u.sub, (tx) => tx`select 1 from hq_links where to_id = ${secret} or from_id = ${secret}`);
    expect(hidden).toHaveLength(0);
    expect(await withUser(u.rep, (tx) => tx`select 1 from hq_versions`)).toHaveLength(0);
    await expect(withUser(u.rep, (tx) => tx`select * from hq_answers`)).rejects.toThrow(/permission denied/);
    const [{ data }] = await withUser(u.rep, (tx) => tx`select data from hq_items where slug = 'city-water'`);
    expect(data.quiz.length).toBeGreaterThan(0); expect(JSON.stringify(data.quiz)).not.toContain('"a"');
    const c = await withUser(u.rep, async (tx) => tx`select hq_content(${await id("city-water")}) as c`).catch(() => [{ c: null }]);
    expect(c[0]?.c ?? null).toBeNull();
  });
  it("refuses direct writes and the inside functions", async () => {
    await expect(withUser(u.rep, (tx) => tx`update hq_items set title = 'x'`)).rejects.toThrow(/permission denied/);
    await expect(withUser(u.rep, (tx) => tx`insert into hq_progress (profile_id, item_id, passed_at) select ${u.rep}, id, now() from hq_items limit 1`)).rejects.toThrow(/permission denied/);
    await expect(withUser(u.owner, async (tx) => tx`select hq_apply(${await id("city-water")}, '{}'::jsonb)`)).rejects.toThrow(/permission denied/);
    await expect(save("rep", { kind: "sop", title: "Mine now" })).rejects.toThrow();
  });
});

describe("changing documents", () => {
  it("keeps the approved version live until a change is approved, then asks people to read it again", async () => {
    const item = (await id("what-we-never-say"))!;
    await withUser(u.rep, (tx) => tx`select hq_ack(${item})`);
    const [{ c }] = await withUser(u.mkt, (tx) => tx`select hq_content(${item}) as c`);
    expect((await save("mkt", { ...c, title: "What we never, ever say" }, "submit", { id: item })).state).toBe("proposed");
    expect((await admin`select title from hq_items where id = ${item}`)[0].title).toBe("What we never say");
    const [v] = await admin`select id from hq_versions where item_id = ${item} and state = 'proposed'`;
    await withUser(u.mkt, (tx) => tx`select hq_decide(${v.id}, true)`).catch(() => {});
    expect((await admin`select title from hq_items where id = ${item}`)[0].title).toBe("What we never say");
    await withUser(u.owner, (tx) => tx`select hq_decide(${v.id}, true)`);
    await save("owner", { ...c, title: "What we never say", body: "New rule" }, "publish", { id: item, ack: true });
    const [now] = await admin`select version, ack_version, body from hq_items where id = ${item}`;
    expect(now).toMatchObject({ body: "New rule" }); expect(now.ack_version).toBe(now.version);
    const readers = await withUser(u.owner, (tx) => tx`select id, version from hq_readers(${item})`);
    expect(readers.find((r) => r.id === u.rep)!.version).toBeLessThan(now.ack_version);
    expect(readers.length).toBeGreaterThan(5);
  });
  it("keeps a local version in its own location", async () => {
    const base = (await id("check-if-a-permit-is-needed"))!, before = (await admin`select body, version, data from hq_items where id = ${base}`)[0];
    const [{ c }] = await withUser(u.gmR, (tx) => tx`select hq_content(${base}) as c`);
    const local = await save("gmR", { ...c, slug: undefined, title: "Raleigh permits", body: "Raleigh only" }, "publish", { loc: R.locationId, base });
    expect(local.state).toBe("approved");
    expect((await admin`select body, version, data from hq_items where id = ${base}`)[0]).toEqual(before);
    expect(await sees("ops", local.slug)).toBe(false); expect(await sees("gmR", local.slug)).toBe(true);
    await expect(save("gmR", c, "publish", { loc: C.locationId, base })).rejects.toThrow();
  });
});

describe("training", () => {
  it("scores quizzes on the server and needs someone else’s sign-off for practical work", async () => {
    const lesson = (await id("sales-final-check"))!, [{ answers }] = await admin`select answers from hq_answers where item_id = ${lesson}`;
    const wrong = await withUser(u.rep, (tx) => tx`select hq_complete(${lesson}, ${answers.map(() => 9)}) as r`);
    expect(wrong[0].r).toMatchObject({ passed: false, score: 0 });
    expect((await withUser(u.rep, (tx) => tx`select hq_complete(${lesson}, ${answers}) as r`))[0].r).toMatchObject({ passed: true, score: 100 });
    await expect(withUser(u.rep, (tx) => tx`select hq_signoff(${lesson}, ${u.rep}, true)`)).rejects.toThrow(denied);
    await expect(withUser(u.gmR, (tx) => tx`select hq_signoff(${lesson}, ${u.rep}, true)`)).rejects.toThrow(denied);
    await withUser(u.ops, (tx) => tx`select hq_signoff(${lesson}, ${u.rep}, true)`);
    expect((await withUser(u.rep, (tx) => tx`select signoff_at from hq_progress where item_id = ${lesson}`))[0].signoff_at).not.toBeNull();
    expect(await withUser(u.tech, (tx) => tx`select 1 from hq_progress where profile_id = ${u.rep}`)).toHaveLength(0);
    await expect(withUser(u.sub, (tx) => tx`select hq_complete(${lesson}, ${answers})`)).rejects.toThrow(denied);
  });
});

describe("work", () => {
  const add = (who: string, w: object) => withUser(u[who], (tx) => tx<{ id: string }[]>`insert into hq_work ${tx({ organization_id: C.orgId, location_id: C.locationId, created_by: u[who], ...w } as never)} returning id`).then((r) => r[0].id);
  it("keeps the founder’s ideas private and shows a delegate only their item", async () => {
    const idea = await add("owner", { kind: "idea", title: "Buy a competitor", level: "founder", location_id: null });
    const task = await add("owner", { kind: "task", title: "Call the bank", level: "founder", location_id: null, owner_id: u.ops });
    for (const w of ["ops", "gmR", "rep", "stranger"]) expect(await withUser(u[w], (tx) => tx`select 1 from hq_work where id = ${idea}`)).toHaveLength(0);
    expect(await withUser(u.ops, (tx) => tx`select 1 from hq_work where id = ${task}`)).toHaveLength(1);
    await withUser(u.ops, (tx) => tx`update hq_work set status = 'done' where id = ${task}`);
    await expect(withUser(u.ops, (tx) => tx`update hq_work set title = 'x' where id = ${task}`)).rejects.toThrow(denied);
  });
  it("tells teammates each other’s names, and tells another company nothing", async () => {
    const name = (w: string) => withUser(u[w], (tx) => tx`select hq_name(${u.rep}) as n`).then((r) => r[0].n);
    for (const w of ["ops", "tech", "owner"]) { expect(await name(w)).toBeTruthy(); expect(await name(w)).not.toContain("@"); }
    expect(await name("stranger")).toBeNull();
  });
  it("lets anyone ask a question but not hand out work", async () => {
    const q = await add("sub", { kind: "question", title: "Which valve grease?" });
    expect(await withUser(u.ops, (tx) => tx`select 1 from hq_work where id = ${q}`)).toHaveLength(1);
    expect(await withUser(u.rep, (tx) => tx`select 1 from hq_work where id = ${q}`)).toHaveLength(0);
    await expect(add("rep", { kind: "task", title: "Do this", owner_id: u.tech })).rejects.toThrow(/row-level/);
  });
  it("won’t finish a step before what it waits on is finished and approved", async () => {
    const a = await add("gmR", { kind: "step", title: "License", needs_approval: true, location_id: R.locationId }), b = await add("gmR", { kind: "step", title: "Hire", depends_on: [a], location_id: R.locationId });
    const done = (who: string, x: string) => withUser(u[who], (tx) => tx`update hq_work set status = 'done' where id = ${x}`);
    await expect(done("gmR", b)).rejects.toThrow(/Finish this first: License/);
    await done("gmR", a); await expect(done("gmR", b)).rejects.toThrow(/Finish this first/);
    await expect(withUser(u.gmR, (tx) => tx`update hq_work set approved_at = now(), approved_by = ${u.owner} where id = ${a}`)).rejects.toThrow(denied);
    await withUser(u.owner, (tx) => tx`update hq_work set approved_at = now(), approved_by = ${u.owner} where id = ${a}`);
    await done("gmR", b);
    expect(await withUser(u.ops, (tx) => tx`select 1 from hq_work where location_id = ${R.locationId}`)).toHaveLength(0);
  });
});
