import Link from "next/link";
import { requirePage } from "@/lib/auth/context";
import { withUser } from "@/lib/db";
import { Badge, Card, EmptyState, PageHeader } from "@/components/ui/basic";
import { CallButton, CallOutcomes, LeadStatusButton, MessageButton } from "@/components/crm/contact-actions";
import { AutoRefresh } from "@/components/shell/auto-refresh";
import { displayName, money, relative, requestNow } from "@/lib/server/format";
import { TASK_GROUPS, TASK_KINDS, type TaskGroup, type TaskKind } from "@/lib/actions/scoring";
import { ActionFilters, RefreshActionsButton, TaskButtons } from "./client";

export const metadata = { title: "Today" };

type Row = {
  id: string; kind: string; title: string; recommended_action: string; priority_score: number; priority_reasons: string[];
  due_at: Date | null; potential_value: string | null; status: string; contact_id: string | null; created_at: Date;
  owner_id: string | null; owner_name: string | null; owner_email: string | null; ghl_owner_name: string | null;
  contact_name: string | null; contact_email: string | null; contact_phone: string | null; contact_source: string | null; contact_dnd: boolean | null;
};

const STATUSES = ["open", "snoozed", "done"] as const;

function tone(score: number) {
  return score >= 75 ? "danger" : score >= 55 ? "warning" : "neutral";
}

export default async function ActionsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const ctx = await requirePage("actions.view");
  const sp = await searchParams;
  const canTeam = ctx.permissions.has("actions.view_team");
  const canLog = ctx.permissions.has("leads.edit");
  const canMessage = ctx.permissions.has("conversations.reply");
  const view = canTeam && sp.view === "team" ? "team" : "mine";
  const status = (STATUSES as readonly string[]).includes(sp.status ?? "") ? sp.status! : "open";
  const group = sp.group && sp.group in TASK_GROUPS ? (sp.group as TaskGroup) : null;

  const all = await withUser(ctx.userId, (tx) => tx<Row[]>`
      select t.id, t.kind, t.title, t.recommended_action, t.priority_score, t.priority_reasons, t.due_at, t.potential_value::text,
        t.status, t.contact_id, t.created_at, t.owner_id, p.full_name as owner_name, p.email::text as owner_email, gu.name as ghl_owner_name,
        c.full_name as contact_name, c.email::text as contact_email, c.phone as contact_phone, c.source as contact_source, c.dnd as contact_dnd
      from tasks t
      left join profiles p on p.id = t.owner_id
      left join ghl_users gu on gu.location_id = t.location_id and gu.ghl_id = t.owner_ghl_user_id
      left join contacts c on c.id = t.contact_id
      where t.location_id = ${ctx.location.id}
        and (${view} = 'team' or t.owner_id = ${ctx.userId} or t.owner_id is null)
        and (case ${status}
              when 'open' then t.status = 'open' or (t.status = 'snoozed' and t.snoozed_until <= now())
              when 'snoozed' then t.status = 'snoozed' and t.snoozed_until > now()
              else t.status = 'done' and t.completed_at > now() - interval '7 days' end)
      order by ${status === "done" ? tx`t.completed_at desc` : tx`t.priority_score desc, t.due_at asc nulls last`}
      limit 300`);

  const groupOf = (r: Row) => TASK_KINDS[r.kind as TaskKind]?.group ?? "other";
  const rows = group ? all.filter((r) => groupOf(r) === group) : all;
  const now = requestNow();
  const urgent = all.filter((r) => r.priority_score >= 75).length;

  return (
    <div>
      <AutoRefresh seconds={60} />
      <PageHeader
        title="Today"
        description={
          status === "open"
            ? all.length === 0 ? "You are all caught up." : `${all.length} thing${all.length === 1 ? "" : "s"} to do${urgent ? `, ${urgent} urgent` : ""}. Start at the top.`
            : status === "snoozed" ? "Snoozed items come back automatically after 24 hours." : "Finished in the last 7 days."
        }
        actions={<RefreshActionsButton />}
      />
      <ActionFilters view={view} canTeam={canTeam} status={status} group={group ?? ""} total={all.length}
        groups={Object.entries(TASK_GROUPS).map(([id, label]) => ({ id, label, n: all.filter((r) => groupOf(r) === id).length }))} />
      {rows.length === 0 ? (
        <EmptyState
          title={status === "open" ? "Nothing needs you right now" : "Nothing here"}
          body={status === "open" ? "New leads, missed calls, unanswered messages, unconfirmed appointments, no-shows and quiet estimates show up here as they happen, and clear themselves once handled." : undefined}
        />
      ) : (
        <ol className="space-y-2.5">
          {rows.map((r) => {
            const kind = TASK_KINDS[r.kind as TaskKind];
            const overdue = r.due_at && r.due_at.getTime() < now;
            const owner = r.owner_name || r.owner_email || r.ghl_owner_name;
            const name = displayName({ full_name: r.contact_name, email: r.contact_email, phone: r.contact_phone });
            const isCall = kind?.group === "calls";
            const active = r.status === "open" || (r.status === "snoozed" && status === "open");
            return (
              <li key={r.id}>
                <Card className="p-4">
                  <div className="flex items-start gap-3">
                    <Badge tone={tone(r.priority_score)} className="mt-0.5 text-sm tabular-nums" title={["Priority, 0 to 100", ...r.priority_reasons].join("\n")}>{r.priority_score}</Badge>
                    <div className="min-w-0 flex-1">
                      <h2 className="text-[15px] font-semibold leading-snug tracking-[-0.01em]">
                        {r.contact_id ? <Link href={`/customers/${r.contact_id}`} className="hover:text-primary hover:underline">{r.title}</Link> : r.title}
                      </h2>
                      <p className="mt-0.5 text-[13.5px] text-foreground/80">{r.recommended_action}</p>
                      <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-0.5 text-[12.5px] text-muted">
                        <span>{kind?.label ?? r.kind}</span>
                        {r.due_at && <span className={overdue ? "font-medium text-danger" : ""}>Due {relative(r.due_at)}</span>}
                        {r.contact_source && <span>{r.contact_source}</span>}
                        {view === "team" && <span>{owner ?? "Unassigned"}</span>}
                        {Number(r.potential_value) > 0 && <span>About {money(Number(r.potential_value))}</span>}
                      </div>
                    </div>
                  </div>
                  <div className="mt-3 flex flex-wrap items-center gap-2 sm:pl-12">
                    {active && r.contact_id && (
                      <>
                        {r.contact_phone && <CallButton phone={r.contact_phone} name={name} variant={isCall ? "primary" : "secondary"} />}
                        {canMessage && !r.contact_dnd && <MessageButton contactId={r.contact_id} name={name} />}
                      </>
                    )}
                    {active && isCall && canLog && r.contact_id && <CallOutcomes contactId={r.contact_id} className="w-full sm:w-auto" />}
                    <div className="flex items-center gap-1 sm:ml-auto">
                      {active && canLog && r.contact_id && (r.kind === "new_lead" || r.kind === "unanswered_message") && <LeadStatusButton contactId={r.contact_id} isLead className="text-muted" />}
                      <TaskButtons id={r.id} status={active ? "open" : r.status} done={!isCall || !canLog || !r.contact_id} />
                    </div>
                  </div>
                </Card>
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
}
