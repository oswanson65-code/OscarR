"use client";
import { useCompany } from "@/components/company";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Play } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge, Card, Input, Label, Select, Textarea } from "@/components/ui/basic";
import { report } from "@/components/ui/toast";
import { previewAutomationAction, runAutomationsNow, updateAutomation } from "@/lib/server/ai-mutations";
import type { AutomationConfig } from "@/lib/automations/templates";
import type { Preview } from "@/lib/automations/run";

export function RunNowButton() {
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <Button variant="secondary" size="sm" disabled={pending} onClick={() => start(async () => { report(await runAutomationsNow()); router.refresh(); })}>
      <Play aria-hidden /> Run now
    </Button>
  );
}

type A = {
  id: string; name: string; trigger: string; action: string; enabled: boolean; mode: "test" | "live"; handledInGhl: boolean;
  lastRun: string | null; config: AutomationConfig; defaults: AutomationConfig; isSpeedToLead: boolean;
};
type H = { outcome: string; reason: string | null; mode: string; when: string; contactId: string | null; name: string | null; approvalId: string | null };

const OUTCOME: Record<string, { label: string; tone: "success" | "info" | "neutral" | "danger" }> = {
  approval_created: { label: "Sent to approvals", tone: "success" },
  would_create: { label: "Test: would propose", tone: "info" },
  skipped: { label: "Skipped", tone: "neutral" },
  failed: { label: "Failed", tone: "danger" },
};

export type WorkflowOption = { id: string; name: string; status: string; playbook: string | null };

export function AutomationCard({ a, history, workflows }: { a: A; history: H[]; workflows: WorkflowOption[] }) {
  const { company } = useCompany();
  const router = useRouter();
  const [pending, start] = useTransition();
  const [cfg, setCfg] = useState(a.config);
  const [open, setOpen] = useState(false);
  const [preview, setPreview] = useState<Preview[] | null>(null);
  const save = (patch: Parameters<typeof updateAutomation>[1]) => start(async () => { report(await updateAutomation(a.id, patch)); router.refresh(); });

  const viaWorkflow = a.config.action === "ghl_workflow";
  const blocked = a.handledInGhl && !viaWorkflow;
  const wfName = workflows.find((w) => w.id === a.config.workflowId)?.name;
  const status = blocked ? { label: "Handled in GoHighLevel", tone: "neutral" as const }
    : !a.enabled ? { label: "Off", tone: "neutral" as const }
    : a.mode === "test" ? { label: "On, test mode", tone: "info" as const } : { label: "On, live", tone: "success" as const };

  return (
    <Card className="p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2"><h2 className="font-medium">{a.name}</h2><Badge tone={status.tone}>{status.label}</Badge></div>
          <p className="mt-1 text-[13px]"><span className="text-muted">When: </span>{a.trigger}</p>
          <p className="text-[13px]"><span className="text-muted">Then: </span>{viaWorkflow
            ? <>Propose adding the contact to the GoHighLevel workflow &ldquo;{wfName ?? "not chosen"}&rdquo;. A person approves each one.</>
            : <>{a.action} A person approves each message.</>}</p>
          {a.lastRun && <p className="mt-1 text-[12px] text-muted">Last checked {a.lastRun}</p>}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {!blocked && (
            <>
              <Select value={a.mode} disabled={pending} onChange={(e) => save({ mode: e.target.value as "test" | "live" })} aria-label="Mode">
                <option value="test">Test mode</option><option value="live">Live (to approvals)</option>
              </Select>
              <Button size="sm" variant={a.enabled ? "secondary" : "primary"} disabled={pending} onClick={() => save({ enabled: !a.enabled })}>
                {a.enabled ? "Pause" : "Turn on"}
              </Button>
            </>
          )}
          <Button size="sm" variant="ghost" onClick={() => setOpen((o) => !o)}>{open ? "Close" : "Settings and history"}</Button>
        </div>
      </div>

      {open && (
        <div className="mt-4 grid gap-4 border-t pt-4 lg:grid-cols-2">
          <div className="space-y-2">
            {company.features.gohighlevel && <label className="flex items-center gap-2 text-[13px]">
              <input type="checkbox" checked={a.handledInGhl} disabled={pending} onChange={(e) => save({ handledInGhl: e.target.checked })} />
              A GoHighLevel workflow already does this (stops {company.product} messages for it, to avoid duplicates; adding contacts to a workflow still works)
            </label>}
            <div>
              <Label htmlFor={`a-${a.id}`}>Then</Label>
              <Select id={`a-${a.id}`} className="w-full" value={cfg.action} onChange={(e) => setCfg({ ...cfg, action: e.target.value as AutomationConfig["action"] })}>
                <option value="message">Propose a message from {company.product}</option>
                {company.features.gohighlevel && <option value="ghl_workflow">Add the contact to a GoHighLevel workflow</option>}
              </Select>
            </div>
            {cfg.action === "ghl_workflow" ? (
              <div>
                <Label htmlFor={`w-${a.id}`}>Workflow</Label>
                <Select id={`w-${a.id}`} className="w-full" value={cfg.workflowId ?? ""} onChange={(e) => setCfg({ ...cfg, workflowId: e.target.value || null })}>
                  <option value="">Choose a workflow</option>
                  {workflows.map((w) => <option key={w.id} value={w.id}>{w.name}{w.status !== "published" ? ` (${w.status}, will not run until published)` : ""}</option>)}
                </Select>
                <p className="text-[11.5px] text-muted">GoHighLevel sends that workflow&apos;s messages. {company.product} skips anyone who opted out, revoked consent, is already in a workflow for the same playbook, or was added in the last 30 days.{workflows.length === 0 ? " No workflows synced yet: open Workflows and refresh." : ""}</p>
              </div>
            ) : <>
            <div>
              <Label htmlFor={`t-${a.id}`}>Message</Label>
              <Textarea id={`t-${a.id}`} rows={4} value={cfg.template} maxLength={1000} onChange={(e) => setCfg({ ...cfg, template: e.target.value })} />
              <p className="text-[11.5px] text-muted">Placeholders: {"{first_name}"}, {"{name}"}, {"{appointment_time}"}. Each message is still reviewed before it goes out.</p>
            </div>
            </>}
            <div className="grid gap-2 sm:grid-cols-3">
              {cfg.action === "message" && <div>
                <Label htmlFor={`c-${a.id}`}>Channel</Label>
                <Select id={`c-${a.id}`} className="w-full" value={cfg.channel} onChange={(e) => setCfg({ ...cfg, channel: e.target.value as AutomationConfig["channel"] })}>
                  <option value="auto">Text if allowed, else email</option><option value="sms">Text only</option><option value="email">Email only</option>
                </Select>
              </div>}
              {a.isSpeedToLead && (
                <div>
                  <Label htmlFor={`d-${a.id}`}>Wait (minutes)</Label>
                  <Input id={`d-${a.id}`} type="number" min={0} max={1440} value={cfg.delayMinutes} onChange={(e) => setCfg({ ...cfg, delayMinutes: Number(e.target.value) })} />
                </div>
              )}
              <div>
                <Label htmlFor={`m-${a.id}`}>Max per run</Label>
                <Input id={`m-${a.id}`} type="number" min={1} max={100} value={cfg.maxPerRun} onChange={(e) => setCfg({ ...cfg, maxPerRun: Number(e.target.value) })} />
              </div>
            </div>
            {cfg.action === "message" && cfg.channel !== "sms" && (
              <div>
                <Label htmlFor={`s-${a.id}`}>Email subject</Label>
                <Input id={`s-${a.id}`} value={cfg.subject} maxLength={200} onChange={(e) => setCfg({ ...cfg, subject: e.target.value })} />
              </div>
            )}
            <div className="flex flex-wrap gap-2">
              <Button size="sm" disabled={pending} onClick={() => save({ config: cfg })}>Save</Button>
              <Button size="sm" variant="secondary" disabled={pending} onClick={() => setCfg(a.defaults)}>Reset to default</Button>
              <Button size="sm" variant="secondary" disabled={pending} onClick={() => start(async () => {
                const r = await previewAutomationAction(a.id);
                if (r.ok) setPreview(r.items); else report(r);
              })}>Preview who it would message now</Button>
            </div>
            {preview && (
              <div className="rounded-md border p-2 text-[13px]">
                {preview.length === 0 ? <p className="text-muted">Nobody matches right now. (Saved settings are used for the preview.)</p> : (
                  <ul className="space-y-2">
                    {preview.map((p) => (
                      <li key={p.contactId}>
                        <Link href={`/customers/${p.contactId}`} className="font-medium text-primary hover:underline">{p.name}</Link>{" "}
                        <Badge tone={p.outcome === "would_create" ? "info" : "neutral"}>{p.outcome === "would_create" ? (p.workflow ? "Workflow" : p.channel === "sms" ? "Text" : "Email") : "Skipped"}</Badge>
                        <div className="text-muted">{p.outcome === "would_create" ? p.body : p.reason}</div>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </div>
          <div>
            <h3 className="mb-2 text-[13px] font-semibold">History (30 days)</h3>
            {history.length === 0 ? <p className="text-[13px] text-muted">No runs yet.</p> : (
              <ul className="space-y-1.5 text-[13px]">
                {history.map((h, i) => (
                  <li key={i} className="border-b pb-1.5 last:border-0">
                    <Badge tone={OUTCOME[h.outcome]?.tone ?? "neutral"}>{OUTCOME[h.outcome]?.label ?? h.outcome}</Badge>{" "}
                    {h.contactId ? <Link href={`/customers/${h.contactId}`} className="text-primary hover:underline">{h.name ?? "Contact"}</Link> : null}
                    <span className="text-muted"> · {h.when}</span>
                    {h.reason && <div className="line-clamp-2 text-[12px] text-muted">{h.reason}</div>}
                    {h.approvalId && <Link href="/approvals" className="text-[12px] text-primary hover:underline">Open approvals</Link>}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}
    </Card>
  );
}
