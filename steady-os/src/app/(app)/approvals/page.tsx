import Link from "next/link";
import { requirePage } from "@/lib/auth/context";
import { say } from "@/lib/company/profile";
import { withUser } from "@/lib/db";
import { Badge, Card, EmptyState, PageHeader, Table, Td, Th } from "@/components/ui/basic";
import { ago, displayName } from "@/lib/server/format";
import { APPROVAL_KINDS, type ApprovalKind } from "@/lib/ai/approvals";
import { automationTemplate } from "@/lib/automations/templates";
import type { FollowUpKind } from "@/lib/followup/kinds";
import { ApprovalCard, ApprovalTabs } from "./client";

export const metadata = { title: "Approvals" };

type Row = {
  id: string; kind: ApprovalKind; title: string; summary: string | null; payload: Record<string, unknown>; status: string; source: string;
  created_at: Date; decided_at: Date | null; decision_note: string | null; error: string | null; expires_at: Date; thread_id: string | null;
  contact_id: string | null; full_name: string | null; email: string | null; phone: string | null; dnd: boolean | null;
  requester: string | null; decider: string | null; automation: string | null;
};

const STATUS_TONE: Record<string, "success" | "danger" | "warning" | "neutral" | "info"> = {
  executed: "success", scheduled: "info", rejected: "neutral", failed: "danger", expired: "neutral", pending: "warning",
};

export default async function ApprovalsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const ctx = await requirePage("ai.use");
  const sp = await searchParams;
  const tab = sp.tab === "history" ? "history" : "pending";
  const canDecide = ctx.permissions.has("ai.approve");

  const rows = await withUser(ctx.userId, async (tx) => {
    await tx`update approvals set status = 'expired' where location_id = ${ctx.location.id} and status = 'pending' and expires_at < now()`;
    return tx<Row[]>`
      select a.id, a.kind, a.title, a.summary, a.payload, a.status, a.source, a.created_at, a.decided_at, a.decision_note, a.error, a.expires_at, a.thread_id,
        a.contact_id, c.full_name, c.email::text, c.phone, c.dnd, pr.full_name as requester, pd.full_name as decider, au.template as automation
      from approvals a left join contacts c on c.id = a.contact_id
      left join profiles pr on pr.id = a.requested_by left join profiles pd on pd.id = a.decided_by
      left join automations au on au.id = a.automation_id
      where a.location_id = ${ctx.location.id} and ${tab === "pending" ? tx`a.status = 'pending'` : tx`a.status <> 'pending'`}
      order by ${tab === "pending" ? tx`a.created_at asc` : tx`coalesce(a.decided_at, a.updated_at) desc`} limit 200`;
  });

  return (
    <div>
      <PageHeader
        title="Approvals"
        description={say("Messages and changes proposed by Steady AI or an automation. Nothing happens until someone approves it, and every guardrail (opt-out, consent, quiet hours, frequency) is checked again at that moment.", ctx.company)}
      />
      <ApprovalTabs tab={tab} />
      {rows.length === 0 ? (
        <EmptyState title={tab === "pending" ? "Nothing waiting for approval" : "No decisions yet"}
          body={tab === "pending" ? say("Ask Steady AI to draft follow-ups, or turn on an automation, and proposals will appear here.", ctx.company) : undefined} />
      ) : tab === "pending" ? (
        <ul className="space-y-3">
          {rows.map((r) => (
            <li key={r.id}>
              <ApprovalCard
                canDecide={canDecide}
                a={{
                  id: r.id, kind: r.kind, kindLabel: APPROVAL_KINDS[r.kind].label, title: r.title, summary: r.summary, payload: r.payload,
                  contact: r.contact_id ? { id: r.contact_id, name: displayName(r), optedOut: !!r.dnd } : null,
                  source: r.source === "automation" ? `Automation: ${(r.automation && automationTemplate(r.automation as FollowUpKind, ctx.company)?.name) || "follow-up"}` : `${ctx.company.ai}${r.requester ? `, asked by ${r.requester}` : ""}`,
                  threadId: r.thread_id, created: ago(r.created_at),
                }}
              />
            </li>
          ))}
        </ul>
      ) : (
        <Card>
          <Table>
            <thead><tr><Th>Request</Th><Th>From</Th><Th>Status</Th><Th>Decided by</Th><Th>When</Th></tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  <Td>
                    <div className="font-medium">{r.title}</div>
                    {r.contact_id && <Link href={`/customers/${r.contact_id}`} className="text-[12px] text-primary hover:underline">{displayName(r)}</Link>}
                    {r.decision_note && <div className="text-[12px] text-muted">Note: {r.decision_note}</div>}
                    {r.error && <div className="text-[12px] text-danger">{r.error}</div>}
                  </Td>
                  <Td className="text-[13px] text-muted">{r.source === "automation" ? "Automation" : ctx.company.ai}</Td>
                  <Td><Badge tone={STATUS_TONE[r.status] ?? "neutral"}>{r.status === "executed" ? "Approved" : r.status[0].toUpperCase() + r.status.slice(1)}</Badge></Td>
                  <Td className="text-[13px]">{r.decider ?? "—"}</Td>
                  <Td className="text-[13px] text-muted">{ago(r.decided_at ?? r.created_at)}</Td>
                </tr>
              ))}
            </tbody>
          </Table>
        </Card>
      )}
    </div>
  );
}
