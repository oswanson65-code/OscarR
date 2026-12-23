"use server";
/**
 * Server actions for GoHighLevel workflows: refresh the list, map workflows to playbooks, and add contacts to
 * (or take them out of) a workflow. Permission is checked on the server, input is validated, and every change
 * is audited. Adding a contact runs the same consent and duplicate guardrails as Steady AI and automations.
 */
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireAction, AuthzError } from "@/lib/auth/context";
import { withSystem, withUser } from "@/lib/db";
import { NotConnectedError } from "@/lib/ghl/client";
import { applyCoverage, syncWorkflows } from "@/lib/workflows/sync";
import { checkEnrollment, createEnrollment, EnrollError, requestRemoval } from "@/lib/workflows/enroll";
import { isPlaybookId, PLAYBOOK_BY_ID } from "@/lib/workflows/playbooks";
import { say } from "@/lib/company/profile";

export type ActionResult = { ok: true; message?: string } | { ok: false; error: string };

function fail(e: unknown): ActionResult {
  if (e instanceof AuthzError || e instanceof EnrollError) return { ok: false, error: e.message };
  if (e instanceof NotConnectedError) return { ok: false, error: "GoHighLevel is not connected for this location. Connect it on the Integrations page." };
  if (e instanceof z.ZodError) return { ok: false, error: e.issues.map((i) => i.message).join(". ") };
  console.error(e);
  return { ok: false, error: "Something went wrong. Nothing was changed." };
}

export async function refreshWorkflows(): Promise<ActionResult> {
  try {
    const ctx = await requireAction("automations.manage");
    if (ctx.location.isDemo) return { ok: false, error: "This is the demo location. Switch to Charlotte to read your GoHighLevel workflows." };
    const r = await syncWorkflows(ctx.location.id);
    revalidatePath("/workflows");
    revalidatePath("/automation");
    if (!r.ok) return { ok: false, error: r.error ?? "GoHighLevel refused the request." };
    return { ok: true, message: `${r.total} workflows read from GoHighLevel${r.added ? `, ${r.added} new` : ""}.` };
  } catch (e) {
    return fail(e);
  }
}

export async function setWorkflowPlaybook(workflowId: string, playbook: string | null): Promise<ActionResult> {
  try {
    const ctx = await requireAction("automations.manage");
    const id = z.string().uuid().parse(workflowId);
    if (playbook !== null && !isPlaybookId(playbook)) throw new AuthzError("Unknown playbook.");
    await withUser(ctx.userId, async (tx) => {
      const [w] = await tx<{ location_id: string; name: string; playbook: string | null }[]>`
        select w.location_id, w.name, l.playbook from ghl_workflows w left join workflow_playbook_links l on l.workflow_id = w.id where w.id = ${id}`;
      if (!w || w.location_id !== ctx.location.id) throw new AuthzError("Workflow not found.");
      if (playbook === null) await tx`delete from workflow_playbook_links where workflow_id = ${id}`;
      else await tx`insert into workflow_playbook_links (location_id, workflow_id, playbook, linked_by) values (${w.location_id}, ${id}, ${playbook}, ${ctx.userId})
        on conflict (workflow_id) do update set playbook = excluded.playbook, linked_by = excluded.linked_by, created_at = now()`;
      await tx`select write_audit(${w.location_id}, 'workflow.map', 'workflow', ${id}, ${tx.json({ playbook: w.playbook })}, ${tx.json({ playbook, name: w.name })}, null)`;
    });
    await withSystem((tx) => applyCoverage(tx, ctx.location.id));
    revalidatePath("/workflows");
    revalidatePath("/automation");
    return { ok: true, message: playbook ? `Mapped to ${say(PLAYBOOK_BY_ID[playbook].name, ctx.company)}` : "Unmapped" };
  } catch (e) {
    return fail(e);
  }
}

export async function enrollContact(contactId: string, workflowId: string): Promise<ActionResult> {
  try {
    const ctx = await requireAction("conversations.reply");
    const cId = z.string().uuid().parse(contactId);
    const wId = z.string().uuid().parse(workflowId);
    // Checked as the person first, so they can only enroll contacts they can see.
    const check = await withUser(ctx.userId, (tx) => checkEnrollment(tx, cId, wId));
    if (!check.ok) throw new EnrollError(check.reason);
    if (check.locationId !== ctx.location.id) throw new AuthzError("Switch to this contact's location first.");
    const r = await createEnrollment({ contactId: cId, workflowId: wId, source: "user", requestedBy: ctx.userId });
    revalidatePath(`/customers/${cId}`);
    revalidatePath("/workflows");
    const later = r.runAfter.getTime() > Date.now() + 60_000;
    return {
      ok: true,
      message: r.demo ? "Demo location: recorded, nothing sent to GoHighLevel."
        : later ? `Quiet hours: they join "${check.workflowName}" in the morning.` : `Adding them to "${check.workflowName}" in GoHighLevel.`,
    };
  } catch (e) {
    return fail(e);
  }
}

export async function removeEnrollment(enrollmentId: string): Promise<ActionResult> {
  try {
    const ctx = await requireAction("conversations.reply");
    const id = z.string().uuid().parse(enrollmentId);
    const [e] = await withUser(ctx.userId, (tx) => tx<{ contact_id: string; location_id: string }[]>`
      select contact_id, location_id from workflow_enrollments where id = ${id}`);
    if (!e || e.location_id !== ctx.location.id) throw new AuthzError("Enrollment not found.");
    const done = await requestRemoval(id, "Removed by a team member", ctx.userId);
    revalidatePath(`/customers/${e.contact_id}`);
    revalidatePath("/workflows");
    return done ? { ok: true, message: "Taking them out of the workflow in GoHighLevel." } : { ok: false, error: "They are no longer in that workflow." };
  } catch (e) {
    return fail(e);
  }
}
