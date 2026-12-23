import Link from "next/link";
import { requireFeature, requirePage } from "@/lib/auth/context";
import { withUser } from "@/lib/db";
import { Badge, Card, CardBody, CardHeader, CardTitle, PageHeader, Table, Td, Th } from "@/components/ui/basic";
import { ago } from "@/lib/server/format";
import { PLAYBOOKS as ALL, isPlaybookId, workflowUrl, type Playbook } from "@/lib/workflows/playbooks";
import { automationTemplate } from "@/lib/automations/templates";
import { say, sayAll } from "@/lib/company/profile";
import { PlaybookSelect, RefreshWorkflowsButton } from "./client";

export const metadata = { title: "Workflows" };

type W = { id: string; ghl_id: string; name: string; status: string; playbook: string | null; active: number; ghl_updated_at: Date | null };
type E = { id: string; created_at: Date; status: string; source: string; error: string | null; remove_reason: string | null; contact_id: string; full_name: string | null; workflow: string };

const STATUS: Record<string, { label: string; tone: "success" | "info" | "neutral" | "danger" | "warning" }> = {
  queued: { label: "Waiting to start", tone: "info" },
  enrolled: { label: "In workflow", tone: "success" },
  removing: { label: "Removing", tone: "neutral" },
  removed: { label: "Removed", tone: "neutral" },
  failed: { label: "Failed", tone: "danger" },
  demo: { label: "Demo, not sent", tone: "neutral" },
};
const SOURCE: Record<string, string> = { user: "Team member", steady_ai: "Steady AI (approved)", automation: "Automation (approved)" };
const STAGES: Playbook["stage"][] = ["Speed to lead", "Appointments", "Sales", "After the sale", "Nurture", "Service", "Compliance and data"];

export default async function WorkflowsPage() {
  const ctx = await requirePage("automations.manage");
  requireFeature(ctx, "gohighlevel");
  const data = await withUser(ctx.userId, async (tx) => {
    const [loc] = await tx<{ ghl_location_id: string | null; synced: Date | null; error: string | null }[]>`
      select ghl_location_id, ghl_workflows_synced_at as synced, ghl_workflows_error as error from locations where id = ${ctx.location.id}`;
    const workflows = await tx<W[]>`
      select w.id, w.ghl_id, w.name, w.status, l.playbook, w.ghl_updated_at,
        (select count(*)::int from workflow_enrollments e where e.workflow_id = w.id and e.status in ('queued', 'enrolled')) as active
      from ghl_workflows w left join workflow_playbook_links l on l.workflow_id = w.id
      where w.location_id = ${ctx.location.id} and w.removed_at is null order by w.name`;
    const autos = await tx<{ template: string; enabled: boolean; mode: string; handled_in_ghl: boolean; action: string | null }[]>`
      select template, enabled, mode, handled_in_ghl, config->>'action' as action from automations where location_id = ${ctx.location.id}`;
    const enrollments = await tx<E[]>`
      select e.id, e.created_at, e.status, e.source, e.error, e.remove_reason, e.contact_id, c.full_name, w.name as workflow
      from workflow_enrollments e join contacts c on c.id = e.contact_id join ghl_workflows w on w.id = e.workflow_id
      where e.location_id = ${ctx.location.id} and e.created_at > now() - interval '30 days' order by e.created_at desc limit 100`;
    return { loc, workflows, autos, enrollments };
  });

  const { loc, workflows } = data;
  const byPlaybook = new Map<string, W[]>();
  for (const w of workflows) if (isPlaybookId(w.playbook)) byPlaybook.set(w.playbook, [...(byPlaybook.get(w.playbook) ?? []), w]);
  const unmapped = workflows.filter((w) => !isPlaybookId(w.playbook));
  const published = workflows.filter((w) => w.status === "published").length;
  const drafts = workflows.length - published;
  const PLAYBOOKS = sayAll(ALL, ctx.company);
  const covered = PLAYBOOKS.filter((p) => (byPlaybook.get(p.id) ?? []).some((w) => w.status === "published")).length;
  const inWorkflows = workflows.reduce((s, w) => s + w.active, 0);
  const autoBy = new Map(data.autos.map((a) => [a.template, a]));
  const options = PLAYBOOKS.map((p) => ({ id: p.id, name: p.name }));

  return (
    <div>
      <PageHeader
        title="Workflows"
        description={say("Your GoHighLevel workflows, organised by the follow-up journey each one handles. GoHighLevel sends the messages; Steady OS shows what is covered, adds contacts to workflows after consent and duplicate checks, and takes them out when they opt out or the deal closes.", ctx.company)}
        actions={<><Link href="/automation" className="text-[13px] text-primary hover:underline">{ctx.company.product} automations</Link>{!ctx.location.isDemo && <RefreshWorkflowsButton />}</>}
      />

      {ctx.location.isDemo && <Banner tone="info">This is the demo location. Switch to your real location to see your GoHighLevel workflows.</Banner>}
      {loc.error && (
        <Banner tone="danger">
          <strong>{ctx.company.product} cannot read your workflows yet.</strong> {loc.error}
        </Banner>
      )}
      {!loc.synced && !loc.error && !ctx.location.isDemo && <Banner tone="info">Workflows have not been read from GoHighLevel yet. Click Refresh from GoHighLevel.</Banner>}
      {workflows.length > 0 && drafts > 0 && (
        <Banner tone="warning">
          <strong>{drafts} of {workflows.length} workflows are drafts in GoHighLevel, so they are not running.</strong> Publish each one in GoHighLevel when its wording and triggers are ready, then refresh here.
          Until then, {ctx.company.product} keeps its own follow-up rules available for those journeys and will not add contacts to draft workflows.
        </Banner>
      )}

      <div className="mb-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label="Workflows" value={workflows.length} note={loc.synced ? `Read ${ago(loc.synced)}` : "Not read yet"} />
        <Stat label="Published (running)" value={published} note={`${drafts} drafts`} />
        <Stat label="Journeys covered" value={`${covered} of ${PLAYBOOKS.length}`} note="by a published workflow" />
        <Stat label={say("Contacts Steady OS added", ctx.company)} value={inWorkflows} note="in a workflow now" />
      </div>

      <div className="space-y-6">
        {STAGES.map((stage) => (
          <section key={stage}>
            <h2 className="mb-2 text-[13px] font-semibold uppercase tracking-wide text-muted">{stage}</h2>
            <div className="space-y-2">
              {PLAYBOOKS.filter((p) => p.stage === stage).map((p) => {
                const ws = byPlaybook.get(p.id) ?? [];
                const live = ws.some((w) => w.status === "published");
                const cover = live ? { label: "Running", tone: "success" as const } : ws.length ? { label: "Drafts only", tone: "warning" as const } : { label: "No workflow", tone: "neutral" as const };
                const auto = p.overlaps ? autoBy.get(p.overlaps) : undefined;
                return (
                  <Card key={p.id} className="p-4">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2"><h3 className="font-medium">{p.name}</h3><Badge tone={cover.tone}>{cover.label}</Badge></div>
                        <p className="mt-1 text-[13px]">{p.goal}</p>
                        <p className="text-[12.5px] text-muted">Starts in GoHighLevel when: {p.ghlTrigger}{p.stopOnClose ? say(" Steady OS takes contacts out when the deal is won or lost.", ctx.company) : ""}</p>
                        {p.overlaps && (
                          <p className="text-[12.5px] text-muted">
                            {ctx.company.product} rule &ldquo;{automationTemplate(p.overlaps, ctx.company)!.name}&rdquo;:{" "}
                            {!auto ? "not set up yet" : auto.action === "ghl_workflow" ? (auto.enabled ? `on (${auto.mode}), adds contacts to a workflow` : "off, set to add contacts to a workflow")
                              : auto.handled_in_ghl ? "off, handled in GoHighLevel (no duplicate messages)" : auto.enabled ? `on (${auto.mode})${live ? ". Turn it off or switch it to the workflow to avoid duplicates" : ""}` : "off"}
                          </p>
                        )}
                      </div>
                      {!p.enrollable && <Badge tone="neutral">Starts from its own trigger</Badge>}
                    </div>
                    {ws.length > 0 && (
                      <ul className="mt-3 divide-y rounded-md border text-[13px]">
                        {ws.map((w) => <WorkflowRow key={w.id} w={w} ghlLoc={loc.ghl_location_id} options={options} product={ctx.company.product} />)}
                      </ul>
                    )}
                  </Card>
                );
              })}
            </div>
          </section>
        ))}

        {unmapped.length > 0 && (
          <Card>
            <CardHeader><CardTitle>Not mapped to a journey</CardTitle><span className="text-[12px] text-muted">{unmapped.length}</span></CardHeader>
            <ul className="divide-y text-[13px]">
              {unmapped.map((w) => <WorkflowRow key={w.id} w={w} ghlLoc={loc.ghl_location_id} options={options} product={ctx.company.product} />)}
            </ul>
          </Card>
        )}

        <Card>
          <CardHeader><CardTitle>Recent enrollments (30 days)</CardTitle></CardHeader>
          {data.enrollments.length === 0 ? <CardBody className="text-[13px] text-muted">Nobody has been added to a workflow from {ctx.company.product} yet. Add contacts from their customer page, ask {ctx.company.ai}, or set an automation to add contacts to a workflow.</CardBody> : (
            <Table>
              <thead><tr><Th>Customer</Th><Th>Workflow</Th><Th>Status</Th><Th>Requested by</Th><Th>When</Th></tr></thead>
              <tbody>
                {data.enrollments.map((e) => (
                  <tr key={e.id}>
                    <Td><Link href={`/customers/${e.contact_id}`} className="text-primary hover:underline">{e.full_name ?? "Contact"}</Link></Td>
                    <Td>{e.workflow}</Td>
                    <Td><Badge tone={STATUS[e.status]?.tone ?? "neutral"}>{STATUS[e.status]?.label ?? e.status}</Badge>
                      {(e.error || e.remove_reason) && <div className="text-[12px] text-muted">{e.error ?? e.remove_reason}</div>}</Td>
                    <Td>{say(SOURCE[e.source] ?? e.source, ctx.company)}</Td>
                    <Td className="text-muted">{ago(e.created_at)}</Td>
                  </tr>
                ))}
              </tbody>
            </Table>
          )}
        </Card>
      </div>
    </div>
  );
}

function WorkflowRow({ w, ghlLoc, options, product }: { product: string; w: W; ghlLoc: string | null; options: { id: string; name: string }[] }) {
  const url = workflowUrl(ghlLoc, w.ghl_id);
  return (
    <li className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
      <div className="min-w-0">
        {url ? <a href={url} target="_blank" rel="noreferrer" className="font-medium text-primary hover:underline">{w.name}</a> : <span className="font-medium">{w.name}</span>}{" "}
        <Badge tone={w.status === "published" ? "success" : "warning"}>{w.status === "published" ? "Published" : w.status === "draft" ? "Draft" : w.status}</Badge>
        {w.active > 0 && <span className="ml-2 text-[12px] text-muted">{w.active} added from {product}</span>}
      </div>
      <PlaybookSelect workflowId={w.id} value={w.playbook} options={options} />
    </li>
  );
}

function Stat({ label, value, note }: { label: string; value: number | string; note: string }) {
  return (
    <Card className="p-3">
      <div className="text-[12px] text-muted">{label}</div>
      <div className="tabular text-xl font-semibold">{value}</div>
      <div className="text-[12px] text-muted">{note}</div>
    </Card>
  );
}

function Banner({ tone, children }: { tone: "info" | "warning" | "danger"; children: React.ReactNode }) {
  const cls = tone === "danger" ? "border-danger/40 bg-danger/5" : tone === "warning" ? "border-warning/40 bg-warning/5" : "border-primary/30 bg-primary/5";
  return <div className={`mb-4 rounded-md border px-3 py-2 text-[13px] ${cls}`}>{children}</div>;
}
