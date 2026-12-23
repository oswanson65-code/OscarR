import Link from "next/link";
import { requirePage } from "@/lib/auth/context";
import { withUser } from "@/lib/db";
import { Badge, Card, EmptyState, PageHeader, Table, Td, Th } from "@/components/ui/basic";
import { ago, displayName } from "@/lib/server/format";
import { CallButton, LeadStatusButton, MessageButton } from "@/components/crm/contact-actions";
import { LeadFilters, NewLeadButton, LeadRowActions } from "./client";
import { ScoreBadge } from "@/components/scoring/score-badge";
import { RefreshScoresButton } from "@/components/scoring/client";

export const metadata = { title: "Leads" };

type Row = {
  id: string; full_name: string | null; email: string | null; phone: string | null; source: string | null; created: Date;
  first_contacted_at: Date | null; assigned_ghl_user_id: string | null; owner_name: string | null; dnd: boolean;
  first_campaign: string | null; booked: boolean; stage: string | null; sync_state: string;
  score: number | null; overridden: boolean; lifecycle_reason: string | null;
};

const STATUS = ["all", "uncontacted", "contacted", "booked", "not_leads"] as const;

export default async function LeadsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const ctx = await requirePage("leads.view");
  const sp = await searchParams;
  const status = (STATUS as readonly string[]).includes(sp.status ?? "") ? sp.status! : "all";
  const days = [7, 30, 90, 365].includes(Number(sp.days)) ? Number(sp.days) : 30;
  const q = (sp.q ?? "").trim().slice(0, 80);
  const source = (sp.source ?? "").slice(0, 80);
  const sort = sp.sort === "score" ? "score" : "newest";
  const like = `%${q.replace(/[%_\\]/g, (m) => "\\" + m)}%`;

  const { rows, sources, users } = await withUser(ctx.userId, async (tx) => {
    const rows = await tx<Row[]>`
      select c.id, c.full_name, c.email::text, c.phone, c.source, coalesce(c.ghl_created_at, c.created_at) as created,
        c.first_contacted_at, c.lifecycle_reason, c.assigned_ghl_user_id, u.name as owner_name, c.dnd, a.first_campaign, c.sync_state,
        coalesce(ls.override_score, ls.score) as score, ls.override_score is not null as overridden,
        exists (select 1 from appointments ap where ap.contact_id = c.id and ap.status <> 'invalid') as booked,
        (select s.name from opportunities o join pipeline_stages s on s.id = o.stage_id where o.contact_id = c.id order by o.updated_at desc limit 1) as stage
      from contacts c
      left join ghl_users u on u.location_id = c.location_id and u.ghl_id = c.assigned_ghl_user_id
      left join lead_attribution a on a.contact_id = c.id
      left join lead_scores ls on ls.contact_id = c.id
      where c.location_id = ${ctx.location.id} and c.lifecycle = ${status === "not_leads" ? "not_lead" : "lead"}
        and coalesce(c.ghl_created_at, c.created_at) > now() - make_interval(days => ${days})
        and (${q} = '' or c.full_name ilike ${like} or c.email::text ilike ${like} or c.phone ilike ${like})
        and (${source} = '' or c.source = ${source})
        and (${status} in ('all', 'not_leads')
          or (${status} = 'uncontacted' and c.first_contacted_at is null)
          or (${status} = 'contacted' and c.first_contacted_at is not null)
          or (${status} = 'booked' and exists (select 1 from appointments ap where ap.contact_id = c.id and ap.status <> 'invalid')))
      order by ${sort === "score" ? tx`coalesce(ls.override_score, ls.score, -1) desc, created desc` : tx`created desc`} limit 300`;
    const sources = await tx<{ source: string }[]>`
      select distinct source from contacts where location_id = ${ctx.location.id} and source is not null order by source limit 50`;
    const users = await tx<{ ghl_id: string; name: string | null }[]>`select ghl_id, name from ghl_users where location_id = ${ctx.location.id} and active order by name`;
    return { rows, sources: sources.map((s) => s.source), users };
  });

  const canEdit = ctx.permissions.has("leads.edit");
  return (
    <div>
      <PageHeader
        title="Leads"
        description={status === "not_leads" ? `Contacts set aside: automated emails, teammates and anyone you marked.${ctx.company.features.gohighlevel ? " They stay in GoHighLevel." : ""}` : `${rows.length} lead${rows.length === 1 ? "" : "s"} in the last ${days} days`}
        actions={<div className="flex items-center gap-2"><RefreshScoresButton />{canEdit && <NewLeadButton key={sp.new ?? ""} startOpen={!!sp.new} />}</div>}
      />
      <LeadFilters status={status} days={days} q={q} source={source} sources={sources} />
      {rows.length === 0 ? (
        <EmptyState title="No leads match these filters" body={ctx.company.features.gohighlevel ? "New leads from GoHighLevel appear here automatically once the integration is connected." : "Add a lead with New lead, or let your website and booking page add them for you under Settings."} />
      ) : (
        <>
        <ul className="space-y-2.5 md:hidden">
          {rows.map((r) => (
            <li key={r.id}>
              <Card className="p-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <Link href={`/customers/${r.id}`} className="text-[15px] font-semibold">{displayName(r)}</Link>
                    <div className="truncate text-[12.5px] text-muted">{[r.phone, r.source ?? "Unknown source", ago(r.created)].filter(Boolean).join(" · ")}</div>
                  </div>
                  <ScoreBadge score={r.score} overridden={r.overridden} />
                </div>
                <div className="mt-2 flex flex-wrap gap-1">
                  {status === "not_leads" ? <Badge>{r.lifecycle_reason ?? "Set aside"}</Badge> : !r.first_contacted_at ? <Badge tone="warning">Not contacted</Badge> : r.booked ? <Badge tone="success">Test booked</Badge> : r.stage && <Badge>{r.stage}</Badge>}
                  {r.dnd && <Badge tone="danger">Opted out</Badge>}
                  {r.sync_state === "push_failed" && <Badge tone="danger">Not in GHL</Badge>}
                </div>
                <div className="mt-3 flex items-center gap-2">
                  {status === "not_leads" ? canEdit && <LeadStatusButton contactId={r.id} isLead={false} /> : (
                    <>
                      {r.phone && <CallButton phone={r.phone} name={displayName(r)} />}
                      {ctx.permissions.has("conversations.reply") && !r.dnd && <MessageButton contactId={r.id} name={displayName(r)} />}
                      {canEdit && <span className="ml-auto"><LeadRowActions contactId={r.id} owner={r.assigned_ghl_user_id} users={users} /></span>}
                    </>
                  )}
                </div>
              </Card>
            </li>
          ))}
        </ul>
        <Card className="hidden md:block">
          <Table>
            <thead>
              <tr><Th>Lead</Th><Th><SortLink sort={sort} sp={sp} /></Th><Th>Source</Th><Th>Created</Th><Th>First contact</Th><Th>Owner</Th><Th>Stage</Th>{canEdit && <Th className="text-right">Actions</Th>}</tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const respMin = r.first_contacted_at ? (new Date(r.first_contacted_at).getTime() - new Date(r.created).getTime()) / 60000 : null;
                return (
                  <tr key={r.id} className="hover:bg-surface-muted/50">
                    <Td>
                      <Link href={`/customers/${r.id}`} className="font-medium hover:underline">{displayName(r)}</Link>
                      <div className="text-[12px] text-muted">{[r.phone, r.email].filter(Boolean).join(" · ")}</div>
                      <div className="mt-0.5 flex gap-1">
                        {status === "not_leads" && <Badge>{r.lifecycle_reason ?? "Set aside"}</Badge>}
                        {r.dnd && <Badge tone="danger">Opted out</Badge>}
                        {r.sync_state === "pending_push" && <Badge tone="warning">Sending to GHL</Badge>}
                        {r.sync_state === "push_failed" && <Badge tone="danger">Not in GHL</Badge>}
                      </div>
                    </Td>
                    <Td><ScoreBadge score={r.score} overridden={r.overridden} /></Td>
                    <Td><div>{r.source ?? <span className="text-muted">Unknown</span>}</div>{r.first_campaign && <div className="text-[12px] text-muted">{r.first_campaign}</div>}</Td>
                    <Td className="tabular whitespace-nowrap">{ago(r.created)}</Td>
                    <Td className="whitespace-nowrap">
                      {respMin === null ? <Badge tone="warning">Not contacted</Badge> : <span className="tabular">{respMin < 60 ? `${Math.max(0, Math.round(respMin))} min` : `${Math.round(respMin / 60)} h`}</span>}
                    </Td>
                    <Td>{r.owner_name ?? <span className="text-muted">Unassigned</span>}</Td>
                    <Td>{r.booked ? <Badge tone="success">Test booked</Badge> : r.stage ?? <span className="text-muted">—</span>}</Td>
                    {canEdit && <Td className="text-right">{status === "not_leads" ? <LeadStatusButton contactId={r.id} isLead={false} /> : <LeadRowActions contactId={r.id} owner={r.assigned_ghl_user_id} users={users} />}</Td>}
                  </tr>
                );
              })}
            </tbody>
          </Table>
        </Card>
        </>
      )}
    </div>
  );
}

function SortLink({ sort, sp }: { sort: string; sp: Record<string, string | undefined> }) {
  const params = new URLSearchParams(Object.entries(sp).filter((e): e is [string, string] => !!e[1] && e[0] !== "sort"));
  if (sort !== "score") params.set("sort", "score");
  return (
    <Link href={`/leads?${params}`} className="hover:underline" title={sort === "score" ? "Sort by newest" : "Sort by score"}>
      Score{sort === "score" ? " ↓" : ""}
    </Link>
  );
}
