import "server-only";
import { loadCompany } from "@/lib/company/load";
import { type Company } from "@/lib/company/profile";
import { withSystem, type Tx } from "@/lib/db";
import { fillTemplate, pickChannel, canMessage, type Channel } from "@/lib/followup/compliance";
import { followUpRecommendations, loadReach, type Recommendation } from "@/lib/followup/recommend";
import { createSystemApproval } from "@/lib/ai/approvals";
import { automationTemplate, automationTemplates, mergeConfig, type AutomationConfig } from "@/lib/automations/templates";
import type { FollowUpKind } from "@/lib/followup/kinds";
import { activeSchedules, loadChannels } from "@/lib/own/settings";
import type { ScheduleId } from "@/lib/own/schedules";
import { checkEnrollment } from "@/lib/workflows/enroll";

/** Automations that a Steady CRM follow-up schedule replaces while it is on. */
const COVERED: Partial<Record<FollowUpKind, ScheduleId>> = { speed_to_lead: "new_lead", no_reply: "new_lead", appointment_confirmation: "water_test", estimate: "quote" };

type AutomationRow = {
  id: string; location_id: string; organization_id: string; template: FollowUpKind; enabled: boolean; mode: "test" | "live";
  config: unknown; handled_in_ghl: boolean; last_run_at: Date | null;
};

export type Preview = { contactId: string; name: string; channel: Channel; body: string; outcome: "would_create" | "skipped"; reason: string; workflow?: boolean };

/** Builds the proposal for one recommendation under an automation's settings, applying every guardrail. */
export function proposalFor(rec: Recommendation, cfg: AutomationConfig, reach: Parameters<typeof canMessage>[0], tz: string, company: string, now = new Date()) {
  const picked = cfg.channel === "auto" ? pickChannel(reach, now) : { channel: cfg.channel, check: canMessage(reach, cfg.channel, now) };
  const appointment = rec.appointmentAt
    ? new Intl.DateTimeFormat("en-US", { timeZone: tz, weekday: "long", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }).format(rec.appointmentAt)
    : "your scheduled time";
  const body = fillTemplate(cfg.template, { first_name: rec.firstName ?? "there", name: rec.name, company, appointment_time: appointment });
  return { channel: picked.channel, check: picked.check, body };
}

/**
 * Evaluates one location's enabled automations. In test mode it records what it would have proposed; in live
 * mode it creates approval requests. Each condition is handled once (deduplicated), and nothing is ever sent
 * without a person approving it. Runs at most every 5 minutes per location unless forced.
 */
export async function runAutomations(locationId: string, opts: { force?: boolean; now?: Date } = {}) {
  const now = opts.now ?? new Date();
  return withSystem(async (tx) => {
    const autos = await tx<AutomationRow[]>`
      select id, location_id, organization_id, template, enabled, mode, config, handled_in_ghl, last_run_at from automations
      where location_id = ${locationId} and enabled and (not handled_in_ghl or config->>'action' = 'ghl_workflow')
        and (${!!opts.force} or last_run_at is null or last_run_at < ${now}::timestamptz - interval '5 minutes')
      for update skip locked`;
    if (autos.length === 0) return { ran: 0, created: 0 };
    const [loc] = await tx<{ timezone: string; is_demo: boolean }[]>`select timezone, is_demo from locations where id = ${locationId}`;
    const running = activeSchedules(await loadChannels(tx, locationId));
    const c = await loadCompany(tx, locationId);
    if (!c.features.automations) return { ran: 0, created: 0 };
    let created = 0;
    for (const a of autos) {
      const covered = COVERED[a.template];
      if (covered && running.has(covered)) continue;
      if (!automationTemplate(a.template, c)) continue;
      created += await runOne(tx, a, loc.timezone, c, now);
      await tx`update automations set last_run_at = ${now} where id = ${a.id}`;
    }
    return { ran: autos.length, created };
  });
}

async function runOne(tx: Tx, a: AutomationRow, tz: string, c: Company, now: Date) {
  const cfg = mergeConfig(a.template, a.config, c);
  const title = automationTemplate(a.template, c)!.name;
  let recs = await followUpRecommendations(tx, a.location_id, { kinds: [a.template], now, limit: 200 });
  if (a.template === "speed_to_lead" && cfg.delayMinutes > 0) {
    const ids = recs.map((r) => r.contactId);
    const fresh = new Set((await tx<{ id: string }[]>`
      select id from contacts where id = any(${ids}) and coalesce(ghl_created_at, created_at) > ${now}::timestamptz - make_interval(mins => ${cfg.delayMinutes})`).map((r) => r.id));
    recs = recs.filter((r) => !fresh.has(r.contactId));
  }
  const done = new Set((await tx<{ dedupe_key: string }[]>`
    select dedupe_key from automation_runs where automation_id = ${a.id} and mode = ${a.mode} and dedupe_key = any(${recs.map((r) => r.dedupe)})`).map((r) => r.dedupe_key));
  recs = recs.filter((r) => !done.has(r.dedupe)).slice(0, cfg.maxPerRun);
  if (cfg.action === "ghl_workflow") return runEnrollments(tx, a, title, cfg, recs);
  const reach = await loadReach(tx, recs.map((r) => r.contactId));

  let created = 0;
  for (const rec of recs) {
    const p = proposalFor(rec, cfg, reach.get(rec.contactId)!, tz, c.name, now);
    if (!p.check.ok) {
      await logRun(tx, a, rec, "skipped", p.check.reason, null);
      continue;
    }
    if (a.mode === "test") {
      await logRun(tx, a, rec, "would_create", `Would propose (${p.channel}): ${p.body}`.slice(0, 1000), null);
      continue;
    }
    const approvalId = await createSystemApproval(tx, { id: a.location_id, organizationId: a.organization_id }, {
      kind: "send_message", source: "automation", automationId: a.id, contactId: rec.contactId,
      title: `${title}: ${p.channel === "sms" ? "text" : "email"} ${rec.name}`,
      summary: rec.reason,
      payload: { contactId: rec.contactId, channel: p.channel, body: p.body, subject: p.channel === "email" ? cfg.subject : undefined },
    });
    await logRun(tx, a, rec, "approval_created", rec.reason, approvalId);
    created++;
  }
  if (created > 0) await notifyApprovers(tx, a, title, created);
  return created;
}

/** The "add to a GoHighLevel workflow" form of an automation: same conditions, dedupe and test mode, but each match becomes an enrollment request. */
async function runEnrollments(tx: Tx, a: AutomationRow, title: string, cfg: AutomationConfig, recs: Recommendation[]) {
  const [w] = cfg.workflowId ? await tx<{ id: string; name: string }[]>`select id, name from ghl_workflows where id = ${cfg.workflowId}` : [];
  if (!w) return 0;
  let created = 0;
  for (const rec of recs) {
    const check = await checkEnrollment(tx, rec.contactId, w.id);
    if (!check.ok) {
      await logRun(tx, a, rec, "skipped", check.reason, null);
      continue;
    }
    if (a.mode === "test") {
      await logRun(tx, a, rec, "would_create", `Would propose adding to "${w.name}"`, null);
      continue;
    }
    const approvalId = await createSystemApproval(tx, { id: a.location_id, organizationId: a.organization_id }, {
      kind: "enroll_workflow", source: "automation", automationId: a.id, contactId: rec.contactId,
      title: `${title}: add ${rec.name} to "${w.name}"`,
      summary: rec.reason,
      payload: { contactId: rec.contactId, workflowId: w.id, workflowName: w.name },
    });
    await logRun(tx, a, rec, "approval_created", rec.reason, approvalId);
    created++;
  }
  if (created > 0) await notifyApprovers(tx, a, title, created);
  return created;
}

async function notifyApprovers(tx: Tx, a: AutomationRow, title: string, created: number) {
  // Let the people who can approve know there is something waiting.
  await tx`
      insert into notifications (profile_id, location_id, kind, title, body, link)
      select distinct m.profile_id, ${a.location_id}::uuid, 'approval', ${`${created} follow-up${created === 1 ? "" : "s"} waiting for approval`},
        ${title}, '/approvals'
      from memberships m join locations l on l.organization_id = m.organization_id
      join role_permissions rp on rp.role = m.role and rp.permission = 'automations.manage'
      where l.id = ${a.location_id} and m.active and (m.location_id is null or m.location_id = l.id)`;
}

async function logRun(tx: Tx, a: AutomationRow, rec: Recommendation, outcome: string, reason: string, approvalId: string | null) {
  await tx`insert into automation_runs (automation_id, location_id, contact_id, mode, outcome, reason, approval_id, dedupe_key)
    values (${a.id}, ${a.location_id}, ${rec.contactId}, ${a.mode}, ${outcome}, ${reason}, ${approvalId}, ${rec.dedupe})
    on conflict (automation_id, mode, dedupe_key) do nothing`;
}

/** Dry run for the "Preview" button: shows what an automation would propose right now, without saving anything. */
export async function previewAutomation(tx: Tx, locationId: string, template: FollowUpKind, rawConfig: unknown, tz: string): Promise<Preview[]> {
  const c = await loadCompany(tx, locationId);
  const cfg = mergeConfig(template, rawConfig, c);
  const recs = (await followUpRecommendations(tx, locationId, { kinds: [template], limit: cfg.maxPerRun }));
  if (cfg.action === "ghl_workflow") {
    const [w] = cfg.workflowId ? await tx<{ id: string; name: string }[]>`select id, name from ghl_workflows where id = ${cfg.workflowId}` : [];
    const out: Preview[] = [];
    for (const rec of recs) {
      const check = w ? await checkEnrollment(tx, rec.contactId, w.id) : { ok: false as const, reason: "No workflow chosen." };
      out.push({ contactId: rec.contactId, name: rec.name, channel: "sms", body: `Add to "${w?.name}"`, workflow: true, outcome: check.ok ? "would_create" : "skipped", reason: check.ok ? rec.reason : check.reason });
    }
    return out;
  }
  const reach = await loadReach(tx, recs.map((r) => r.contactId));
  return recs.map((rec) => {
    const p = proposalFor(rec, cfg, reach.get(rec.contactId)!, tz, c.name);
    return { contactId: rec.contactId, name: rec.name, channel: p.channel, body: p.body, outcome: p.check.ok ? "would_create" : "skipped", reason: p.check.ok ? rec.reason : p.check.reason };
  });
}

/** Makes sure every built-in automation has a row (off, in test mode) for a location. */
export async function ensureAutomations(tx: Tx, loc: { id: string; organizationId: string }) {
  for (const t of automationTemplates(await loadCompany(tx, loc.id))) {
    await tx`insert into automations (organization_id, location_id, template, config) values (${loc.organizationId}, ${loc.id}, ${t.id}, ${tx.json({})})
      on conflict (location_id, template) do nothing`;
  }
}
