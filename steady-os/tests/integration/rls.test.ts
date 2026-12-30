import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withUser } from "@/lib/db";
import { admin, makeLocation, makeUser } from "../support/db";

let A: { orgId: string; locationId: string }, B: { orgId: string; locationId: string };
let repA: string, managerA: string, techA: string, repB: string, owner: string, otherRepA: string;

beforeAll(async () => {
  A = await makeLocation("Charlotte RLS");
  B = await makeLocation("Raleigh RLS");
  owner = await makeUser("owner-rls@test.local", A.orgId, null, "owner");
  repA = await makeUser("rep-a@test.local", A.orgId, A.locationId, "sales_rep");
  otherRepA = await makeUser("rep-a2@test.local", A.orgId, A.locationId, "sales_rep");
  managerA = await makeUser("mgr-a@test.local", A.orgId, A.locationId, "location_manager");
  techA = await makeUser("tech-a@test.local", A.orgId, A.locationId, "technician");
  repB = await makeUser("rep-b@test.local", A.orgId, B.locationId, "sales_rep");
  for (const l of [A, B]) {
    await admin`insert into contacts (organization_id, location_id, first_name) values (${l.orgId}, ${l.locationId}, ${"Lead in " + l.locationId})`;
  }
  await admin`insert into tasks (location_id, kind, title, recommended_action, priority_score, dedupe_key, owner_id) values
    (${A.locationId}, 'new_lead', 'mine', 'x', 50, 'k1', ${repA}),
    (${A.locationId}, 'new_lead', 'theirs', 'x', 50, 'k2', ${otherRepA}),
    (${A.locationId}, 'new_lead', 'unassigned', 'x', 50, 'k3', null)`;
  const [conn] = await admin<{ id: string }[]>`insert into integration_connections (organization_id, location_id, provider, status)
    values (${A.orgId}, ${A.locationId}, 'gohighlevel', 'connected') returning id`;
  await admin`insert into integration_secrets (connection_id, access_token_enc) values (${conn.id}, 'v1.x.y.z')`;
});
afterAll(async () => { await admin.end(); });

describe("row-level security", () => {
  it("keeps each location's contacts to its own staff", async () => {
    const a = await withUser(repA, (tx) => tx`select location_id from contacts`);
    expect(a.map((r) => r.location_id)).toEqual([A.locationId]);
    const b = await withUser(repB, (tx) => tx`select location_id from contacts`);
    expect(b.map((r) => r.location_id)).toEqual([B.locationId]);
  });

  it("gives org-wide owners every location", async () => {
    const rows = await withUser(owner, (tx) => tx`select distinct location_id from contacts where location_id in (${A.locationId}, ${B.locationId})`);
    expect(rows).toHaveLength(2);
  });

  it("shows technicians only their own jobs and those customers, and never lets them change a customer", async () => {
    const [mine, crew, other] = await admin<{ id: string }[]>`insert into contacts (organization_id, location_id, first_name) values (${A.orgId}, ${A.locationId}, 'Mine'), (${A.orgId}, ${A.locationId}, 'Crew'), (${A.orgId}, ${A.locationId}, 'Other') returning id`;
    // On the team list by email only, as Flyra and GoHighLevel send it.
    await admin`insert into ghl_users (location_id, ghl_id, name, email) values (${A.locationId}, 'tA', 'Tech A', 'tech-a@test.local'), (${A.locationId}, 'tB', 'Tech B', 'tech-b@test.local')`;
    const jobs = await admin<{ id: string }[]>`insert into work_orders (location_id, number, kind, title, contact_id, assigned_ghl_user_id, crew) values
      (${A.locationId}, 9001, 'service', 'mine', ${mine.id}, 'tA', '{}'), (${A.locationId}, 9002, 'service', 'crew', ${crew.id}, 'tB', '{tB,tA}'), (${A.locationId}, 9003, 'service', 'other', ${other.id}, 'tB', '{}') returning id`;
    await admin`insert into internal_notes (location_id, contact_id, body) values (${A.locationId}, ${mine.id}, 'see'), (${A.locationId}, ${other.id}, 'hidden')`;
    expect((await withUser(techA, (tx) => tx`select title from work_orders order by title`)).map((r) => r.title)).toEqual(["crew", "mine"]);
    expect((await withUser(techA, (tx) => tx`select first_name from contacts order by 1`)).map((r) => r.first_name)).toEqual(["Crew", "Mine"]);
    expect((await withUser(techA, (tx) => tx`select body from internal_notes`)).map((r) => r.body)).toEqual(["see"]);
    expect(await withUser(techA, (tx) => tx`select id from tasks`)).toHaveLength(0);
    expect(await withUser(techA, (tx) => tx`update work_orders set notes = 'x' where id = ${jobs[2].id} returning id`)).toHaveLength(0);
    await expect(withUser(techA, (tx) => tx`insert into work_orders (location_id, number, kind, title) values (${A.locationId}, 9004, 'service', 'new')`)).rejects.toThrow(/row-level security/);
    // Nobody can become someone else on the team list.
    await expect(withUser(techA, (tx) => tx`update profiles set email = 'tech-b@test.local' where id = ${techA}`)).rejects.toThrow(/permission denied/);
    expect(await withUser(managerA, (tx) => tx`select id from work_orders`)).toHaveLength(3);
    // Taken off the team list, they see nothing.
    await admin`update ghl_users set active = false where ghl_id = 'tA' and location_id = ${A.locationId}`;
    expect(await withUser(techA, (tx) => tx`select id from work_orders`)).toHaveLength(0);
    await admin`delete from work_orders where location_id = ${A.locationId}`;
    await admin`delete from contacts where id in (${mine.id}, ${crew.id}, ${other.id})`;
    expect(await withUser(techA, (tx) => tx`update contacts set first_name = 'x' returning id`)).toHaveLength(0);
  });

  it("counts booked visits for marketing, who can't open them, and never for another location", async () => {
    const marketing = await makeUser("mkt-a@test.local", A.orgId, A.locationId, "marketing_manager");
    const [c] = await admin<{ id: string }[]>`select id from contacts where location_id = ${A.locationId}`;
    await admin`insert into appointments (location_id, contact_id, kind, starts_at) values (${A.locationId}, ${c.id}, 'water_test', now())`;
    const booked = (u: string) => withUser(u, (tx) => tx`select booked_contact_ids(${A.locationId}) as id`);
    expect(await withUser(marketing, (tx) => tx`select id from appointments`)).toHaveLength(0);
    expect(await booked(marketing)).toHaveLength(1);
    expect(await booked(repB)).toHaveLength(0);
    await admin`delete from appointments where contact_id = ${c.id}`;
  });

  it("never exposes integration secrets, jobs or webhook payloads to any user", async () => {
    for (const u of [owner, managerA, repA]) {
      await expect(withUser(u, (tx) => tx`select * from integration_secrets`)).rejects.toThrow(/permission denied/);
      await expect(withUser(u, (tx) => tx`select * from jobs`)).rejects.toThrow(/permission denied/);
      await expect(withUser(u, (tx) => tx`select * from webhook_events`)).rejects.toThrow(/permission denied/);
    }
  });

  it("shows sales reps only their own and unassigned actions; managers see the team", async () => {
    const mine = await withUser(repA, (tx) => tx<{ title: string }[]>`select title from tasks order by title`);
    expect(mine.map((t) => t.title)).toEqual(["mine", "unassigned"]);
    const team = await withUser(managerA, (tx) => tx`select title from tasks`);
    expect(team).toHaveLength(3);
    const changed = await withUser(repA, (tx) => tx`update tasks set status = 'done' where dedupe_key = 'k2' returning id`);
    expect(changed).toHaveLength(0);
  });

  it("only lets settings managers change targets and stage mapping", async () => {
    await expect(withUser(repA, (tx) => tx`insert into metric_targets (location_id, metric_id, period, target) values (${A.locationId}, 'close_rate', 'month', 0.4)`))
      .rejects.toThrow(/row-level security/);
    const ok = await withUser(owner, (tx) => tx`insert into metric_targets (location_id, metric_id, period, target) values (${A.locationId}, 'close_rate', 'month', 0.4) returning id`);
    expect(ok).toHaveLength(1);
  });

  it("does not let a user grant themselves a role", async () => {
    await expect(withUser(repA, (tx) => tx`insert into memberships (organization_id, location_id, profile_id, role) values (${A.orgId}, null, ${repA}, 'owner')`))
      .rejects.toThrow(/row-level security/);
  });

  it("gives the anonymous role nothing", async () => {
    await expect(admin.begin(async (tx) => { await tx`set local role anon`; return tx`select * from contacts`; })).rejects.toThrow(/permission denied/);
  });
});
