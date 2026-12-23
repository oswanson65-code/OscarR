import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type Anthropic from "@anthropic-ai/sdk";
import { withUser } from "@/lib/db";
import { ROLE_PERMISSIONS, type Role } from "@/lib/auth/permissions";
import type { AppContext } from "@/lib/auth/context";
import { runChat, type ChatEvent } from "@/lib/ai/chat";
import type { AiProvider, TurnRequest } from "@/lib/ai/provider";
import { decideApproval } from "@/lib/ai/approvals";
import { recomputeLeadScores } from "@/lib/scoring/recompute";
import { ensureAutomations, runAutomations } from "@/lib/automations/run";
import { withSystem } from "@/lib/db";
import { admin, makeLocation, makeUser, STEADY } from "../support/db";

let A: { orgId: string; locationId: string }, B: { orgId: string; locationId: string };
let rep: string, tech: string, manager: string, repB: string, contactId: string;

function ctxFor(userId: string, role: Role, loc: { orgId: string; locationId: string }): AppContext {
  const location = { id: loc.locationId, name: "Test", isDemo: false, timezone: "America/New_York", organizationId: loc.orgId, company: "Test Org" };
  return {
    userId, email: `${userId}@test.local`, fullName: "Tester",
    organization: { id: loc.orgId, name: "Test Org", brand: { displayName: "Steady", primaryColor: "#000", accentColor: "#000", logoUrl: null } },
    company: { ...STEADY, id: loc.orgId }, platformAdmin: false,
    locations: [location], location, roles: [role], permissions: new Set(ROLE_PERMISSIONS[role]),
  };
}

/** Scripted model: each turn returns the next canned response, recording what it was sent. */
class FakeAi implements AiProvider {
  readonly id = "anthropic" as const;
  readonly model = "fake";
  requests: TurnRequest[] = [];
  constructor(private turns: Anthropic.Beta.BetaContentBlock[][]) {}
  async streamTurn(req: TurnRequest) {
    this.requests.push(structuredClone({ ...req, onText: undefined, signal: undefined }) as unknown as TurnRequest);
    const content = this.turns.shift() ?? [{ type: "text", text: "Done.", citations: null }];
    for (const b of content) if (b.type === "text") req.onText(b.text);
    return {
      id: "msg_fake", type: "message", role: "assistant", model: "fake", content,
      stop_reason: content.some((b) => b.type === "tool_use") ? "tool_use" : "end_turn",
      stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 },
    } as unknown as Anthropic.Beta.BetaMessage;
  }
}
const toolUse = (id: string, name: string, input: unknown) => ({ type: "tool_use", id, name, input } as Anthropic.Beta.BetaContentBlock);
const text = (t: string) => ({ type: "text", text: t, citations: null } as unknown as Anthropic.Beta.BetaContentBlock);

beforeAll(async () => {
  A = await makeLocation("Charlotte AI");
  B = await makeLocation("Raleigh AI");
  rep = await makeUser("rep-ai@test.local", A.orgId, A.locationId, "sales_rep");
  tech = await makeUser("tech-ai@test.local", A.orgId, A.locationId, "technician");
  manager = await makeUser("mgr-ai@test.local", A.orgId, A.locationId, "location_manager");
  repB = await makeUser("rep-ai-b@test.local", A.orgId, B.locationId, "sales_rep");
  [{ id: contactId }] = await admin<{ id: string }[]>`
    insert into contacts (organization_id, location_id, first_name, last_name, phone, lifecycle)
    values (${A.orgId}, ${A.locationId}, 'Sam', 'Rivers', '+17045550100', 'lead') returning id`;
  const [conv] = await admin<{ id: string }[]>`insert into conversations (location_id, contact_id) values (${A.locationId}, ${contactId}) returning id`;
  await admin`insert into messages (location_id, conversation_id, contact_id, channel, direction, body, sent_at)
    values (${A.locationId}, ${conv.id}, ${contactId}, 'sms', 'inbound', 'How much is a water softener installed?', now() - interval '1 hour')`;
});
afterAll(async () => { await admin.end(); });

describe("Steady AI chat loop", () => {
  it("runs allowed tools, turns write requests into approvals, and stores the whole exchange", async () => {
    const ai = new FakeAi([
      [text("Let me look."), toolUse("t1", "search_contacts", { query: "Sam" })],
      [toolUse("t2", "propose_message", { contact_id: contactId, channel: "sms", body: "Hi Sam, happy to help with a softener quote.", reason: "Asked about price" })],
      [text("I drafted a text for approval.")],
    ]);
    const events: ChatEvent[] = [];
    await runChat(ctxFor(rep, "sales_rep", A), { message: "Follow up with Sam" }, (e) => events.push(e), { ai });

    expect(events.find((e) => e.type === "thread")).toBeTruthy();
    expect(events.filter((e) => e.type === "tool").map((e) => (e as { status: string }).status)).toContain("approval");
    expect(events.at(-1)?.type).toBe("done");

    const [appr] = await admin<{ status: string; kind: string; requested_by: string }[]>`select status, kind, requested_by from approvals where contact_id = ${contactId}`;
    expect(appr).toMatchObject({ status: "pending", kind: "send_message", requested_by: rep });
    const calls = await admin<{ tool_name: string; status: string }[]>`select tool_name, status from ai_tool_calls where profile_id = ${rep} order by id`;
    expect(calls.map((c) => [c.tool_name, c.status])).toEqual([["search_contacts", "ok"], ["propose_message", "approval_requested"]]);
    // No message was sent.
    expect(await admin`select 1 from messages where contact_id = ${contactId} and direction = 'outbound'`).toHaveLength(0);
    // The tool result went back to the model on the next turn.
    expect(JSON.stringify(ai.requests[1].messages)).toContain("tool_result");
  });

  it("refuses tools outside the user's permissions and rejects bad input", async () => {
    const ai = new FakeAi([
      [toolUse("t1", "propose_stage_change", { opportunity_id: contactId, stage: "Won" }), toolUse("t2", "search_contacts", { query: 42 })],
      [text("Sorry.")],
    ]);
    await runChat(ctxFor(tech, "technician", A), { message: "Mark Sam as won" }, () => {}, { ai });
    const calls = await admin<{ tool_name: string; status: string }[]>`select tool_name, status from ai_tool_calls where profile_id = ${tech} order by id`;
    expect(calls.map((c) => c.status)).toEqual(["denied", "invalid_input"]);
    // Technicians never even see write tools.
    expect(ai.requests[0].tools.some((t) => t.name === "propose_stage_change")).toBe(false);
  });

  it("keeps AI threads private to their owner and location", async () => {
    expect(await withUser(repB, (tx) => tx`select id from ai_threads`)).toHaveLength(0);
    expect(await withUser(manager, (tx) => tx`select id from ai_threads where profile_id <> ${manager}`)).toHaveLength(0);
    expect((await withUser(rep, (tx) => tx`select id from ai_threads`)).length).toBeGreaterThan(0);
    expect(await withUser(repB, (tx) => tx`select id from approvals`)).toHaveLength(0);
  });
});

describe("approvals", () => {
  it("rejects without side effects, and executes an approved message under quiet-hour and consent checks", async () => {
    const [p] = await admin<{ id: string }[]>`select id from approvals where contact_id = ${contactId} and status = 'pending'`;
    await expect(decideApproval(ctxFor(repB, "sales_rep", B), p.id, { decision: "approve" })).rejects.toThrow();
    await expect(decideApproval(ctxFor(tech, "technician", A), p.id, { decision: "approve" })).rejects.toThrow();

    const r = await decideApproval(ctxFor(manager, "location_manager", A), p.id, { decision: "approve", editedBody: "Hi Sam, edited by a manager." });
    expect(["executed", "scheduled"]).toContain(r.status);
    const [m] = await admin<{ body: string; status: string }[]>`select body, status from messages where contact_id = ${contactId} and direction = 'outbound'`;
    expect(m.body).toBe("Hi Sam, edited by a manager.");
    await expect(decideApproval(ctxFor(manager, "location_manager", A), p.id, { decision: "approve" })).rejects.toThrow();

    const [{ id: noteId }] = await admin<{ id: string }[]>`
      insert into approvals (organization_id, location_id, kind, title, payload, contact_id, source, requested_by)
      values (${A.orgId}, ${A.locationId}, 'add_note', 'Note', ${admin.json({ contactId, body: "x" })}, ${contactId}, 'steady_ai', ${rep}) returning id`;
    const rej = await decideApproval(ctxFor(manager, "location_manager", A), noteId, { decision: "reject", note: "Not needed" });
    expect(rej.status).toBe("rejected");
    expect(await admin`select 1 from internal_notes where contact_id = ${contactId}`).toHaveLength(0);
  });
});

describe("lead scores and automations", () => {
  it("scores leads with explained factors and keeps manual overrides", async () => {
    await recomputeLeadScores(A.locationId);
    const [s] = await admin<{ score: number; factors: { id: string }[] }[]>`select score, factors from lead_scores where contact_id = ${contactId}`;
    expect(s.factors.map((f) => f.id)).toEqual(expect.arrayContaining(["base", "intent", "service"]));
    await admin`update lead_scores set override_score = 95, override_reason = 'test' where contact_id = ${contactId}`;
    await recomputeLeadScores(A.locationId);
    const [s2] = await admin<{ override_score: number }[]>`select override_score from lead_scores where contact_id = ${contactId}`;
    expect(s2.override_score).toBe(95);
  });

  it("records would-be proposals in test mode, creates approvals in live mode, and never duplicates", async () => {
    const [{ id: fresh }] = await admin<{ id: string }[]>`
      insert into contacts (organization_id, location_id, first_name, last_name, phone, lifecycle, created_at)
      values (${A.orgId}, ${A.locationId}, 'Lee', 'New', '+17045550111', 'lead', '2026-12-17T15:00:00Z') returning id`;
    await withSystem((tx) => ensureAutomations(tx, { id: A.locationId, organizationId: A.orgId }));
    await admin`update automations set enabled = true, mode = 'test' where location_id = ${A.locationId} and template = 'speed_to_lead'`;
    const noon = new Date("2026-12-17T17:00:00Z");
    await runAutomations(A.locationId, { force: true, now: noon });
    const runs = await admin<{ outcome: string }[]>`select r.outcome from automation_runs r join automations a on a.id = r.automation_id where a.location_id = ${A.locationId}`;
    expect(runs.some((r) => r.outcome === "would_create")).toBe(true);
    expect(await admin`select 1 from approvals where contact_id = ${fresh}`).toHaveLength(0);

    await admin`update automations set mode = 'live' where location_id = ${A.locationId} and template = 'speed_to_lead'`;
    await runAutomations(A.locationId, { force: true, now: noon });
    await runAutomations(A.locationId, { force: true, now: noon });
    const appr = await admin<{ source: string; status: string }[]>`select source, status from approvals where contact_id = ${fresh}`;
    expect(appr).toEqual([{ source: "automation", status: "pending" }]);
  });
});
