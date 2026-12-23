import Link from "next/link";
import { requireFeature, requirePage } from "@/lib/auth/context";
import { say } from "@/lib/company/profile";
import { withUser } from "@/lib/db";
import { Badge, Card, EmptyState, PageHeader, Table, Td, Th } from "@/components/ui/basic";
import { TOOL_LABELS } from "@/lib/ai/chat";

export const generateMetadata = async () => ({ title: say("Steady AI activity", (await requirePage()).company) });

type Row = {
  id: string; created_at: Date; tool_name: string; status: string; result_summary: string | null; record_count: number | null;
  duration_ms: number | null; thread_id: string | null; approval_id: string | null; user_name: string | null; own: boolean;
};

const TONE: Record<string, "success" | "danger" | "warning" | "info" | "neutral"> = {
  ok: "success", error: "danger", denied: "warning", invalid_input: "warning", approval_requested: "info",
};
const STATUS_LABEL: Record<string, string> = {
  ok: "Done", error: "Error", denied: "Not allowed", invalid_input: "Invalid request", approval_requested: "Sent for approval",
};

/** Every tool Steady AI ran, for review. Managers with audit access see the whole location; everyone else sees their own. */
export default async function AiActivityPage() {
  const ctx = await requirePage("ai.use");
  requireFeature(ctx, "ai");
  const rows = await withUser(ctx.userId, (tx) => tx<Row[]>`
    select c.id::text, c.created_at, c.tool_name, c.status, c.result_summary, c.record_count, c.duration_ms,
      c.thread_id, c.approval_id, coalesce(p.full_name, p.email) as user_name, c.profile_id = ${ctx.userId} as own
    from ai_tool_calls c left join profiles p on p.id = c.profile_id
    where c.location_id = ${ctx.location.id}
    order by c.created_at desc limit 200`);
  const seesAll = ctx.permissions.has("audit.view");

  return (
    <div>
      <PageHeader
        title={say("Steady AI activity", ctx.company)}
        description={seesAll
          ? say("Every lookup and proposal Steady AI made at this location, newest first. Proposals only take effect once someone approves them.", ctx.company)
          : say("Every lookup and proposal Steady AI made for you, newest first.", ctx.company)}
        actions={<Link href="/ai" className="text-[13px] text-primary hover:underline">Back to {ctx.company.ai}</Link>}
      />
      {rows.length === 0 ? (
        <EmptyState title="No activity yet" body={say("When you ask Steady AI a question, each record lookup it makes shows up here.", ctx.company)} />
      ) : (
        <Card className="overflow-x-auto">
          <Table>
            <thead>
              <tr><Th>When</Th>{seesAll && <Th>User</Th>}<Th>Action</Th><Th>Result</Th><Th>Status</Th><Th className="text-right">Time</Th></tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  <Td className="whitespace-nowrap text-muted">{r.created_at.toLocaleString("en-US", { timeZone: ctx.location.timezone ?? "America/New_York" })}</Td>
                  {seesAll && <Td>{r.user_name ?? "Unknown"}</Td>}
                  <Td>
                    {r.own && r.thread_id ? (
                      <Link href={`/ai?thread=${r.thread_id}`} className="hover:underline">{TOOL_LABELS[r.tool_name] ?? r.tool_name}</Link>
                    ) : (TOOL_LABELS[r.tool_name] ?? r.tool_name)}
                  </Td>
                  <Td className="max-w-md text-muted">
                    {r.result_summary ?? ""}
                    {r.record_count != null && <span> ({r.record_count} records)</span>}
                    {r.approval_id && <> · <Link href="/approvals?tab=history" className="text-primary hover:underline">Approval</Link></>}
                  </Td>
                  <Td><Badge tone={TONE[r.status] ?? "neutral"}>{STATUS_LABEL[r.status] ?? r.status}</Badge></Td>
                  <Td className="text-right text-muted">{r.duration_ms != null ? `${(r.duration_ms / 1000).toFixed(1)}s` : ""}</Td>
                </tr>
              ))}
            </tbody>
          </Table>
        </Card>
      )}
    </div>
  );
}
