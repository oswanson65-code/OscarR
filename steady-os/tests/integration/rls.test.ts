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

  it("lets technicians read customer records but not change them", async () => {
    expect(await withUser(techA, (tx) => tx`select id from contacts`)).toHaveLength(1);
    expect(await withUser(techA, (tx) => tx`update contacts set first_name = 'x' returning id`)).toHaveLength(0);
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
