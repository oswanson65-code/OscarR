import Link from "next/link";
import { requirePage } from "@/lib/auth/context";
import { withUser } from "@/lib/db";
import { Badge, Card, EmptyState, PageHeader } from "@/components/ui/basic";
import { ago, displayName, money, relative, requestNow } from "@/lib/server/format";
import { TASK_KINDS, type TaskKind } from "@/lib/actions/scoring";
import { ActionFilters, RefreshActionsButton, TaskButtons } from "./client";

export const metadata = { title: "Daily action center" };

type Row = {
  id: string; kind: string; title: string; recommended_action: string; priority_score: number; priority_reasons: string[];
  due_at: Date | null; potential_value: string | null; status: string; contact_id: string | null; created_at: Date;
  owner_id: string | null; owner_name: string | null; owner_email: string | null; ghl_owner_name: string | null;
  contact_name: string | null; contact_email: string | null; contact_phone: string | null;
};

const STATUSES = ["open", "snoozed", "done"] as const;

function tone(score: number) {
  return score >= 75 ? "danger" : score >= 55 ? "warning" : "neutral";
}

export default async function ActionsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const ctx = await requirePage("actions.view");
  const sp = await searchParams;
  const canTeam = ctx.permissions.has("actions.view_team");
  const view = canTeam && sp.view === "team" ? "team" : "mine";
  const status = (STATUSES as readonly string[]).includes(sp.status ?? "") ? sp.status! : "open";
  const kind = sp.kind && sp.kind in TASK_KINDS ? sp.kind : "";

  const { rows, lastRun } = await withUser(ctx.userId, async (tx) => {
    const rows = await tx<Row[]>`
      select t.id, t.kind, t.title, t.recommended_action, t.priority_score, t.priority_reasons, t.due_at, t.potential_value::text,
        t.status, t.contact_id, t.created_at, t.owner_id, p.full_name as owner_name, p.email::text as owner_email, gu.name as ghl_owner_name,
        c.full_name as contact_name, c.email::text as contact_email, c.phone as contact_phone
      from tasks t
      left join profiles p on p.id = t.owner_id
      left join ghl_users gu on gu.location_id = t.location_id and gu.ghl_id = t.owner_ghl_user_id
      left join contacts c on c.id = t.contact_id
      where t.location_id = ${ctx.location.id}
        and (${view} = 'team' or t.owner_id = ${ctx.userId} or t.owner_id is null)
        and (${kind} = '' or t.kind = ${kind})
        and (case ${status}
              when 'open' then t.status = 'open' or (t.status = 'snoozed' and t.snoozed_until <= now())
              when 'snoozed' then t.status = 'snoozed' and t.snoozed_until > now()
              else t.status = 'done' and t.completed_at > now() - interval '7 days' end)
      order by ${status === "done" ? tx`t.completed_at desc` : tx`t.priority_score desc, t.due_at asc nulls last`}
      limit 200`;
    const [last] = await tx<{ at: Date | null }[]>`select max(updated_at) as at from tasks where location_id = ${ctx.location.id}`;
    return { rows, lastRun: last?.at ?? null };
  });

  const now = requestNow();
  const totalValue = rows.reduce((s, r) => s + Number(r.potential_value ?? 0), 0);
  const urgent = rows.filter((r) => r.priority_score >= 75).length;

  return (
    <div>
      <PageHeader
        title="Daily action center"
        description={
          status === "open"
            ? `${rows.length} open action${rows.length === 1 ? "" : "s"}${urgent ? `, ${urgent} urgent` : ""}${totalValue ? `, ${money(totalValue)} in play` : ""}. Ranked by priority score.`
            : status === "snoozed" ? "Snoozed actions come back automatically after 24 hours." : "Completed in the last 7 days."
        }
        actions={<RefreshActionsButton lastRun={lastRun ? ago(lastRun) : null} />}
      />
      <ActionFilters view={view} canTeam={canTeam} status={status} kind={kind}
        kinds={Object.entries(TASK_KINDS).map(([k, v]) => ({ id: k, label: v.label }))} />
      {rows.length === 0 ? (
        <EmptyState
          title={status === "open" ? "Nothing needs you right now" : "Nothing here"}
          body={status === "open" ? "New leads, missed calls, unanswered messages, unconfirmed appointments, no-shows and stale estimates show up here as they happen. Actions clear themselves once the underlying condition is resolved." : undefined}
        />
      ) : (
        <ol className="space-y-2">
          {rows.map((r) => {
            const k = TASK_KINDS[r.kind as TaskKind];
            const overdue = r.due_at && r.due_at.getTime() < now;
            const owner = r.owner_name || r.owner_email || r.ghl_owner_name;
            return (
              <li key={r.id}>
                <Card className="flex flex-col gap-3 p-4 sm:flex-row sm:items-start">
                  <div className="flex shrink-0 items-center gap-2 sm:w-16 sm:flex-col sm:items-center" title="Priority score (0 to 100)">
                    <Badge tone={tone(r.priority_score)} className="text-sm tabular-nums">{r.priority_score}</Badge>
                    <span className="text-xs text-muted">{k?.label ?? r.kind}</span>
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-baseline gap-x-2">
                      <h2 className="font-medium">{r.title}</h2>
                      {r.contact_id && (
                        <Link href={`/customers/${r.contact_id}`} className="text-sm text-primary hover:underline">
                          {displayName({ full_name: r.contact_name, email: r.contact_email, phone: r.contact_phone })}
                        </Link>
                      )}
                    </div>
                    <p className="mt-1 text-sm"><span className="text-muted">Do this: </span>{r.recommended_action}</p>
                    <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">
                      <span>Owner: {owner ?? "Unassigned"}</span>
                      {r.due_at && <span className={overdue ? "font-medium text-danger" : ""}>Due {relative(r.due_at)}</span>}
                      {r.potential_value && Number(r.potential_value) > 0 && <span>Value {money(Number(r.potential_value))}</span>}
                    </div>
                    {r.priority_reasons.length > 0 && (
                      <details className="mt-2 text-xs text-muted">
                        <summary className="cursor-pointer select-none">Why this priority</summary>
                        <ul className="mt-1 list-disc pl-5">{r.priority_reasons.map((x) => <li key={x}>{x}</li>)}</ul>
                      </details>
                    )}
                  </div>
                  <TaskButtons id={r.id} status={r.status === "snoozed" && status === "open" ? "open" : r.status} />
                </Card>
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
}
