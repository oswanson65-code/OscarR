import Link from "next/link";
import { requirePage } from "@/lib/auth/context";
import { withUser } from "@/lib/db";
import { ensureAutomations } from "@/lib/automations/run";
import { automationTemplates, mergeConfig } from "@/lib/automations/templates";
import type { FollowUpKind } from "@/lib/followup/kinds";
import { PageHeader } from "@/components/ui/basic";
import { ago } from "@/lib/server/format";
import { AutomationCard, RunNowButton } from "./client";

export const metadata = { title: "Marketing automation" };

type Row = { id: string; template: FollowUpKind; enabled: boolean; mode: "test" | "live"; config: unknown; handled_in_ghl: boolean; last_run_at: Date | null };
type RunRow = { automation_id: string; outcome: string; reason: string | null; mode: string; created_at: Date; contact_id: string | null; full_name: string | null; approval_id: string | null };

export default async function AutomationPage() {
  const ctx = await requirePage("automations.manage");
  const { autos, runs, workflows } = await withUser(ctx.userId, async (tx) => {
    await ensureAutomations(tx, { id: ctx.location.id, organizationId: ctx.location.organizationId });
    const autos = await tx<Row[]>`select id, template, enabled, mode, config, handled_in_ghl, last_run_at from automations where location_id = ${ctx.location.id}`;
    const runs = await tx<RunRow[]>`
      select r.automation_id, r.outcome, r.reason, r.mode, r.created_at, r.contact_id, c.full_name, r.approval_id
      from automation_runs r left join contacts c on c.id = r.contact_id
      where r.location_id = ${ctx.location.id} and r.created_at > now() - interval '30 days'
      order by r.created_at desc limit 500`;
    const workflows = await tx<{ id: string; name: string; status: string; playbook: string | null }[]>`
      select w.id, w.name, w.status, l.playbook from ghl_workflows w left join workflow_playbook_links l on l.workflow_id = w.id
      where w.location_id = ${ctx.location.id} and w.removed_at is null order by (w.status = 'published') desc, w.name`;
    return { autos, runs, workflows };
  });
  const byTemplate = new Map(autos.map((a) => [a.template, a]));

  return (
    <div>
      <PageHeader
        title="Marketing automation"
        description={`Follow-up rules that watch your data and propose messages. They never send on their own: in live mode each message waits in Approvals; in test mode they only record what they would have proposed.${ctx.company.features.gohighlevel ? " Prefer GoHighLevel workflows where you already have them, and mark those here so customers never get the same message twice." : ""}`}
        actions={<>{ctx.company.features.gohighlevel && <Link href="/workflows" className="text-[13px] text-primary hover:underline">GoHighLevel workflows</Link>}<RunNowButton /></>}
      />
      <div className="space-y-3">
        {automationTemplates(ctx.company).map((t) => {
          const a = byTemplate.get(t.id);
          if (!a) return null;
          const history = runs.filter((r) => r.automation_id === a.id).slice(0, 25).map((r) => ({
            outcome: r.outcome, reason: r.reason, mode: r.mode, when: ago(r.created_at), contactId: r.contact_id, name: r.full_name, approvalId: r.approval_id,
          }));
          return (
            <AutomationCard key={a.id}
              a={{ id: a.id, name: t.name, trigger: t.trigger, action: t.action, enabled: a.enabled, mode: a.mode, handledInGhl: a.handled_in_ghl,
                lastRun: a.last_run_at ? ago(a.last_run_at) : null, config: mergeConfig(t.id, a.config, ctx.company), defaults: t.defaults, isSpeedToLead: t.id === "speed_to_lead" }}
              history={history}
              workflows={workflows}
            />
          );
        })}
      </div>
    </div>
  );
}
