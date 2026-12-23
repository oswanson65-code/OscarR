import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { encrypt } from "@/lib/crypto";
import { withSystem, withUser } from "@/lib/db";
import { ROLE_PERMISSIONS, type Role } from "@/lib/auth/permissions";
import type { AppContext } from "@/lib/auth/context";
import { syncWorkflows, storeWorkflows } from "@/lib/workflows/sync";
import { checkEnrollment, createEnrollment, enforceEnrollmentStops, EnrollError } from "@/lib/workflows/enroll";
import { createSystemApproval, decideApproval } from "@/lib/ai/approvals";
import { ensureAutomations, runAutomations } from "@/lib/automations/run";
import { runWorker } from "@/lib/jobs/worker";
import { admin, makeLocation, makeUser, STEADY } from "../support/db";
import { MockGhl } from "../support/mock-ghl";

const ghl = new MockGhl();
const GHL_LOC = "ghlLocWf1";
let L: { orgId: string; locationId: string };
let manager: string, tech: string;

const WF = [
  { id: "wf-quote", name: "Sales | Quoted Tag Handoff", status: "published", version: 2 },
  { id: "wf-quote2", name: "Sales | Auto Tag Quoted from Stage", status: "published", version: 2 },
  { id: "wf-noshow", name: "3. Appt No Show", status: "draft", version: 2 },
  { id: "wf-missed", name: "Sales | Missed Inbound Call Alert", status: "published", version: 2 },
  { id: "wf-xmas", name: "Untitled workflow", status: "draft", version: 1 },
];

function ctxFor(userId: string, role: Role): AppContext {
  const location = { id: L.locationId, name: "Test", isDemo: false, timezone: "America/New_York", organizationId: L.orgId, company: "Test Org" };
  return {
    userId, email: `${userId}@test.local`, fullName: "Tester",
    organization: { id: L.orgId, name: "Test Org", brand: { displayName: "Steady", primaryColor: "#000", accentColor: "#000", logoUrl: null } },
    company: { ...STEADY, id: L.orgId }, platformAdmin: false,
    locations: [location], location, roles: [role], permissions: new Set(ROLE_PERMISSIONS[role]),
  };
}
async function contact(name: string, extra: { dnd?: boolean; ghl?: string | null } = {}) {
  const [c] = await admin<{ id: string }[]>`
    insert into contacts (organization_id, location_id, first_name, phone, lifecycle, ghl_id, dnd)
    values (${L.orgId}, ${L.locationId}, ${name}, '+17045550111', 'lead', ${extra.ghl === undefined ? `g-${name}` : extra.ghl}, ${extra.dnd ?? false}) returning id`;
  return c.id;
}
const wfId = async (ghlId: string) => (await admin<{ id: string }[]>`select id from ghl_workflows where location_id = ${L.locationId} and ghl_id = ${ghlId}`)[0].id;
/** Mock fallback: answers token refreshes and anything `h` does not handle, so the mock never crashes. */
const serve = (h: (r: { method: string; path: string }) => { status: number; body?: unknown } | undefined) => ghl.otherwise((r) =>
  h(r) ?? (r.path === "/oauth/token" ? { status: 200, body: { access_token: "acc2", refresh_token: "ref2", expires_in: 86399, token_type: "Bearer" } } : { status: 404, body: { message: "not mocked" } }));
const drain = async () => { await admin`update jobs set run_after = now() where status = 'queued'`; await runWorker({ budgetMs: 5000 }); };

beforeAll(async () => {
  await ghl.start();
  L = await makeLocation("Charlotte WF", GHL_LOC);
  // Quiet hours never apply in these tests.
  await admin`update locations set quiet_hours_start = '00:00', quiet_hours_end = '00:00' where id = ${L.locationId}`;
  const [c] = await admin<{ id: string }[]>`insert into integration_connections (organization_id, location_id, provider, status, auth_type, external_account_id)
    values (${L.orgId}, ${L.locationId}, 'gohighlevel', 'connected', 'oauth', ${GHL_LOC}) returning id`;
  await admin`insert into integration_secrets (connection_id, access_token_enc, refresh_token_enc, access_token_expires_at)
    values (${c.id}, ${encrypt("acc")}, ${encrypt("ref")}, ${new Date(Date.now() + 3600_000)})`;
  manager = await makeUser("mgr-wf@test.local", L.orgId, L.locationId, "location_manager");
  tech = await makeUser("tech-wf@test.local", L.orgId, L.locationId, "technician");
  await withSystem((tx) => ensureAutomations(tx, { id: L.locationId, organizationId: L.orgId }));
});
afterAll(async () => { await admin`delete from jobs where location_id = ${L.locationId}`; await ghl.stop(); await admin.end(); });
beforeEach(() => ghl.reset());

describe("workflow sync", () => {
  it("records a missing permission instead of failing", async () => {
    serve((r) => (r.path.startsWith("/workflows/") ? { status: 401, body: { message: "The token is not authorized for this scope." } } : undefined));
    const r = await syncWorkflows(L.locationId);
    expect(r.ok).toBe(false);
    const [l] = await admin<{ ghl_workflows_error: string }[]>`select ghl_workflows_error from locations where id = ${L.locationId}`;
    expect(l.ghl_workflows_error).toMatch(/workflows.readonly/);
  });

  it("reads the list, suggests playbooks once, and switches off the overlapping Steady OS rule", async () => {
    serve((r) => (r.path === `/workflows/?locationId=${GHL_LOC}` ? { status: 200, body: { workflows: WF } } : undefined));
    const r = await syncWorkflows(L.locationId);
    expect(r).toMatchObject({ ok: true, total: 5, added: 5 });
    const links = await admin<{ ghl_id: string; playbook: string | null }[]>`
      select w.ghl_id, l.playbook from ghl_workflows w left join workflow_playbook_links l on l.workflow_id = w.id where w.location_id = ${L.locationId} order by w.ghl_id`;
    expect(Object.fromEntries(links.map((x) => [x.ghl_id, x.playbook]))).toEqual({
      "wf-missed": "missed_call", "wf-noshow": "no_show", "wf-quote": "estimate_follow_up", "wf-quote2": "estimate_follow_up", "wf-xmas": null,
    });
    const autos = await admin<{ template: string; handled_in_ghl: boolean; handled_source: string | null }[]>`
      select template, handled_in_ghl, handled_source from automations where location_id = ${L.locationId} and template in ('estimate', 'no_show') order by template`;
    // Estimate follow-up has a published workflow; no-show only has a draft, so the Steady OS rule stays available.
    expect(autos).toEqual([
      { template: "estimate", handled_in_ghl: true, handled_source: "workflow_map" },
      { template: "no_show", handled_in_ghl: false, handled_source: null },
    ]);
    const [l] = await admin<{ ghl_workflows_error: string | null }[]>`select ghl_workflows_error from locations where id = ${L.locationId}`;
    expect(l.ghl_workflows_error).toBeNull();
  });

  it("keeps a person's mapping, marks deleted workflows, and releases the rule when coverage goes away", async () => {
    await admin`insert into workflow_playbook_links (location_id, workflow_id, playbook) values (${L.locationId}, ${await wfId("wf-xmas")}, 'seasonal')`;
    await withSystem((tx) => storeWorkflows(tx, L.locationId, WF.filter((w) => !w.id.startsWith("wf-quote"))));
    expect((await admin`select removed_at from ghl_workflows where ghl_id in ('wf-quote', 'wf-quote2') and removed_at is not null`).length).toBe(2);
    const [a] = await admin<{ handled_in_ghl: boolean }[]>`select handled_in_ghl from automations where location_id = ${L.locationId} and template = 'estimate'`;
    expect(a.handled_in_ghl).toBe(false);
    await withSystem((tx) => storeWorkflows(tx, L.locationId, WF));
    const [x] = await admin<{ playbook: string }[]>`select playbook from workflow_playbook_links where workflow_id = ${await wfId("wf-xmas")}`;
    expect(x.playbook).toBe("seasonal");
  });
});

describe("adding contacts to workflows", () => {
  it("enrolls through GoHighLevel once, and refuses a duplicate or a second workflow for the same job", async () => {
    const c = await contact("Ava");
    const quote = await wfId("wf-quote");
    serve((r) => (r.method === "POST" && r.path === `/contacts/g-Ava/workflow/wf-quote` ? { status: 200, body: { succeded: true } } : undefined));
    await createEnrollment({ contactId: c, workflowId: quote, source: "user", requestedBy: manager });
    await drain();
    expect(ghl.requests.filter((r) => r.path === "/contacts/g-Ava/workflow/wf-quote")).toHaveLength(1);
    const [e] = await admin<{ status: string }[]>`select status from workflow_enrollments where contact_id = ${c}`;
    expect(e.status).toBe("enrolled");

    await expect(createEnrollment({ contactId: c, workflowId: quote, source: "user" })).rejects.toThrow(EnrollError);
    const second = await withSystem((tx) => checkEnrollment(tx, c, quote));
    expect(second.ok).toBe(false);
    const sibling = await (async () => { const id = await wfId("wf-quote2"); return withSystem((tx) => checkEnrollment(tx, c, id)); })();
    expect(sibling).toMatchObject({ ok: false });
    expect((sibling as { reason: string }).reason).toMatch(/same job/);
  });

  it("refuses drafts, trigger-only workflows, opted-out contacts and contacts not in GoHighLevel", async () => {
    const c = await contact("Ben");
    const reason = async (contactId: string, ghlId: string) => {
      const r = await withSystem(async (tx) => checkEnrollment(tx, contactId, await wfId(ghlId)));
      return r.ok ? "ok" : r.reason;
    };
    expect(await reason(c, "wf-noshow")).toMatch(/draft/);
    expect(await reason(c, "wf-missed")).toMatch(/own GoHighLevel trigger/);
    expect(await reason(await contact("Cy", { dnd: true }), "wf-quote")).toMatch(/opted out/);
    expect(await reason(await contact("Dee", { ghl: null }), "wf-quote")).toMatch(/not in GoHighLevel/);
  });

  it("only lets people see and enroll contacts their permissions allow", async () => {
    const c = await contact("Eve");
    const quote = await wfId("wf-quote");
    const asTech = await withUser(tech, (tx) => checkEnrollment(tx, c, quote));
    expect(asTech.ok).toBe(false); // technicians cannot see the workflow list
    expect(await withUser(tech, (tx) => tx`select playbook from workflow_playbook_links`)).toHaveLength(0);
    const asMgr = await withUser(manager, (tx) => checkEnrollment(tx, c, quote));
    expect(asMgr.ok).toBe(true);
  });

  it("takes contacts out when they opt out or the deal closes", async () => {
    const c = await contact("Finn");
    const quote = await wfId("wf-quote");
    serve(() => ({ status: 200, body: { succeded: true } }));
    await createEnrollment({ contactId: c, workflowId: quote, source: "user" });
    await drain();
    await admin`insert into opportunities (organization_id, location_id, contact_id, name, status, monetary_value, won_at)
      values (${L.orgId}, ${L.locationId}, ${c}, 'Softener', 'won', 3500, now() + interval '1 second')`;
    expect(await enforceEnrollmentStops(L.locationId)).toBe(1);
    await drain();
    expect(ghl.requests.filter((r) => r.method === "DELETE" && r.path === "/contacts/g-Finn/workflow/wf-quote")).toHaveLength(1);
    const [e] = await admin<{ status: string; remove_reason: string }[]>`select status, remove_reason from workflow_enrollments where contact_id = ${c}`;
    expect(e).toMatchObject({ status: "removed", remove_reason: "Deal won or lost" });

    const d = await contact("Gus");
    await createEnrollment({ contactId: d, workflowId: quote, source: "user" });
    await drain();
    await admin`update contacts set dnd = true where id = ${d}`;
    await enforceEnrollmentStops(L.locationId);
    await drain();
    const [g] = await admin<{ status: string; remove_reason: string }[]>`select status, remove_reason from workflow_enrollments where contact_id = ${d}`;
    expect(g).toMatchObject({ status: "removed", remove_reason: "Customer opted out (Do Not Disturb)" });
  });

  it("does not call GoHighLevel if the customer opts out before the queued enrollment runs", async () => {
    const c = await contact("Hal");
    await createEnrollment({ contactId: c, workflowId: await wfId("wf-quote"), source: "user" });
    await admin`update contacts set dnd = true where id = ${c}`;
    await drain();
    expect(ghl.requests.filter((r) => r.path.startsWith("/contacts/g-Hal"))).toHaveLength(0);
    const [e] = await admin<{ status: string }[]>`select status from workflow_enrollments where contact_id = ${c}`;
    expect(["failed", "removed"]).toContain(e.status);
  });
});

describe("approvals and automations", () => {
  it("runs an approved enrollment request, re-checking the guardrails at approval time", async () => {
    const c = await contact("Ivy");
    const quote = await wfId("wf-quote");
    const id = await withSystem((tx) => createSystemApproval(tx, { id: L.locationId, organizationId: L.orgId }, {
      kind: "enroll_workflow", source: "automation", contactId: c, title: "Add Ivy", payload: { contactId: c, workflowId: quote, workflowName: "Sales | Quoted Tag Handoff" },
    }));
    const r = await decideApproval(ctxFor(manager, "location_manager"), id, { decision: "approve" });
    expect(r.status).toBe("executed");
    const [e] = await admin<{ status: string; approval_id: string; source: string }[]>`select status, approval_id, source from workflow_enrollments where contact_id = ${c}`;
    expect(e).toMatchObject({ status: "queued", approval_id: id, source: "automation" });

    // A second request for the same contact fails at approval time instead of enrolling twice.
    const id2 = await withSystem((tx) => createSystemApproval(tx, { id: L.locationId, organizationId: L.orgId }, {
      kind: "enroll_workflow", source: "automation", contactId: c, title: "Add Ivy again", payload: { contactId: c, workflowId: quote, workflowName: "Sales | Quoted Tag Handoff" },
    }));
    await expect(decideApproval(ctxFor(manager, "location_manager"), id2, { decision: "approve" })).rejects.toThrow(/Already in/);
  });

  it("an automation set to a workflow proposes enrollments, test mode first, even when handled in GoHighLevel", async () => {
    const quote = await wfId("wf-quote");
    const c = await contact("Jo");
    await admin`update contacts set first_contacted_at = now() - interval '20 days', ghl_created_at = now() - interval '20 days' where id = ${c}`;
    const [pl] = await admin<{ id: string }[]>`insert into pipelines (location_id, name) values (${L.locationId}, 'Sales') returning id`;
    const [st] = await admin<{ id: string }[]>`insert into pipeline_stages (pipeline_id, location_id, name, position, steady_stage) values (${pl.id}, ${L.locationId}, 'Estimate sent', 1, 'estimate_sent') returning id`;
    await admin`insert into opportunities (organization_id, location_id, contact_id, pipeline_id, stage_id, name, status, monetary_value, stage_entered_at)
      values (${L.orgId}, ${L.locationId}, ${c}, ${pl.id}, ${st.id}, 'RO system', 'open', 1800, now() - interval '5 days')`;
    await admin`update automations set enabled = true, mode = 'test', handled_in_ghl = true,
      config = ${admin.json({ action: "ghl_workflow", workflowId: quote })} where location_id = ${L.locationId} and template = 'estimate'`;

    await runAutomations(L.locationId, { force: true });
    const [run] = await admin<{ outcome: string; reason: string }[]>`select outcome, reason from automation_runs where contact_id = ${c}`;
    expect(run).toMatchObject({ outcome: "would_create", reason: 'Would propose adding to "Sales | Quoted Tag Handoff"' });
    expect(await admin`select 1 from approvals where contact_id = ${c}`).toHaveLength(0);

    await admin`update automations set mode = 'live' where location_id = ${L.locationId} and template = 'estimate'`;
    await runAutomations(L.locationId, { force: true });
    const [appr] = await admin<{ id: string; kind: string; status: string }[]>`select id, kind, status from approvals where contact_id = ${c}`;
    expect(appr).toMatchObject({ kind: "enroll_workflow", status: "pending" });
    expect(await admin`select 1 from workflow_enrollments where contact_id = ${c}`).toHaveLength(0);
    await decideApproval(ctxFor(manager, "location_manager"), appr.id, { decision: "approve" });
    expect(await admin`select 1 from workflow_enrollments where contact_id = ${c} and status = 'queued'`).toHaveLength(1);
  });
});
