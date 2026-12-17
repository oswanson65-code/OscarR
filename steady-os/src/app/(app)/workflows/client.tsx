"use client";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/basic";
import { report } from "@/components/ui/toast";
import { enrollContact, refreshWorkflows, removeEnrollment, setWorkflowPlaybook } from "@/lib/server/workflow-mutations";

export function RefreshWorkflowsButton() {
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <Button variant="secondary" size="sm" disabled={pending} onClick={() => start(async () => { report(await refreshWorkflows()); router.refresh(); })}>
      <RefreshCw aria-hidden /> {pending ? "Reading…" : "Refresh from GoHighLevel"}
    </Button>
  );
}

export function PlaybookSelect({ workflowId, value, options }: { workflowId: string; value: string | null; options: { id: string; name: string }[] }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <Select aria-label="Playbook" className="max-w-[220px] text-[12.5px]" disabled={pending} value={value ?? ""}
      onChange={(e) => start(async () => { report(await setWorkflowPlaybook(workflowId, e.target.value || null)); router.refresh(); })}>
      <option value="">Not mapped</option>
      {options.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
    </Select>
  );
}

export function EnrollForm({ contactId, workflows }: { contactId: string; workflows: { id: string; label: string }[] }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [wf, setWf] = useState("");
  if (workflows.length === 0) return <p className="text-[12.5px] text-muted">No published workflows can take contacts yet. Publish them in GoHighLevel, then refresh on the Workflows page.</p>;
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Select aria-label="Workflow" className="min-w-0 flex-1 text-[12.5px]" value={wf} onChange={(e) => setWf(e.target.value)}>
        <option value="">Add to a workflow…</option>
        {workflows.map((w) => <option key={w.id} value={w.id}>{w.label}</option>)}
      </Select>
      <Button size="sm" disabled={!wf || pending} onClick={() => start(async () => { report(await enrollContact(contactId, wf)); setWf(""); router.refresh(); })}>Add</Button>
    </div>
  );
}

export function RemoveEnrollmentButton({ enrollmentId }: { enrollmentId: string }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <button type="button" className="text-[12px] text-primary hover:underline disabled:opacity-50" disabled={pending}
      onClick={() => start(async () => { report(await removeEnrollment(enrollmentId)); router.refresh(); })}>
      {pending ? "Removing…" : "Remove"}
    </button>
  );
}
