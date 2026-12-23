import { requirePage } from "@/lib/auth/context";
import { say } from "@/lib/company/profile";
import { withUser } from "@/lib/db";
import { Card, CardBody, EmptyState, PageHeader, Select } from "@/components/ui/basic";
import { money } from "@/lib/server/format";
import { team } from "@/lib/backoffice/queries";
import { ownsPipeline } from "@/lib/own/pipeline";
import { ago } from "@/lib/server/format";
import { ClosedDeals, NewDealButton } from "./deals";
import { Kanban, type Opp, type Stage } from "./kanban";
import Link from "next/link";

export const metadata = { title: "Pipeline" };

export default async function PipelinePage({ searchParams }: { searchParams: Promise<{ p?: string }> }) {
  const ctx = await requirePage("pipeline.view");
  const { p } = await searchParams;

  const data = await withUser(ctx.userId, async (tx) => {
    const pipelines = await tx<{ id: string; name: string; is_default: boolean }[]>`
      select id, name, is_default from pipelines where location_id = ${ctx.location.id} order by is_default desc, name`;
    const pipeline = pipelines.find((x) => x.id === p) ?? pipelines[0];
    if (!pipeline) return null;
    const stages = await tx<Stage[]>`
      select id, name, position, steady_stage from pipeline_stages where pipeline_id = ${pipeline.id} order by position`;
    const opps = await tx<Opp[]>`
      select o.id, o.name, o.stage_id, o.monetary_value::float as value, o.status, o.source, o.next_action, o.next_action_due, o.assigned_ghl_user_id as owner_id,
        o.stage_entered_at, o.sync_state, o.contact_id, c.full_name, c.phone, c.email::text,
        u.name as owner_name, coalesce(ls.override_score, ls.score) as score,
        (select max(m.sent_at) from messages m where m.contact_id = o.contact_id) as last_message_at,
        (select a.status || '|' || a.starts_at::text from appointments a where a.contact_id = o.contact_id and a.status <> 'cancelled'
           order by abs(extract(epoch from (a.starts_at - now()))) limit 1) as appt
      from opportunities o
      left join contacts c on c.id = o.contact_id
      left join lead_scores ls on ls.contact_id = o.contact_id
      left join ghl_users u on u.location_id = o.location_id and u.ghl_id = o.assigned_ghl_user_id
      where o.pipeline_id = ${pipeline.id} and o.status = 'open'
      order by o.stage_entered_at nulls last limit 1000`;
    // Stage conversion: share of opportunities that entered a stage and later reached any later stage or won.
    const conv = await tx<{ stage_id: string; entered: number; advanced: number; avg_days: number | null }[]>`
      with entries as (
        select h.opportunity_id, h.to_stage_id as stage_id, s.position, h.changed_at
        from opportunity_stage_history h join pipeline_stages s on s.id = h.to_stage_id
        where s.pipeline_id = ${pipeline.id} and h.changed_at > now() - interval '180 days'
      )
      select e.stage_id, count(distinct e.opportunity_id)::int as entered,
        count(distinct e.opportunity_id) filter (where exists (
          select 1 from entries e2 where e2.opportunity_id = e.opportunity_id and e2.position > e.position and e2.changed_at >= e.changed_at)
          or exists (select 1 from opportunities o where o.id = e.opportunity_id and o.status = 'won'))::int as advanced,
        avg(extract(epoch from (coalesce((select min(e3.changed_at) from entries e3 where e3.opportunity_id = e.opportunity_id and e3.changed_at > e.changed_at), now()) - e.changed_at)) / 86400)::float as avg_days
      from entries e group by e.stage_id`;
    const [totals] = await tx<{ won: number; lost: number; won_value: number }[]>`
      select count(*) filter (where status = 'won' and won_at > now() - interval '90 days')::int as won,
             count(*) filter (where status = 'lost' and updated_at > now() - interval '90 days')::int as lost,
             coalesce(sum(monetary_value) filter (where status = 'won' and won_at > now() - interval '90 days'), 0)::float as won_value
      from opportunities where pipeline_id = ${pipeline.id}`;
    const lost = await tx<{ reason: string | null; n: number }[]>`
      select lost_reason as reason, count(*)::int as n from opportunities
      where pipeline_id = ${pipeline.id} and status = 'lost' and updated_at > now() - interval '90 days'
      group by lost_reason order by n desc limit 5`;
    const own = await ownsPipeline(tx, ctx.location.id);
    const closed = own ? await tx<{ id: string; name: string; status: string; reason: string | null; value: number; at: Date }[]>`
      select o.id, coalesce(c.full_name, o.name, 'Unnamed') as name, o.status, o.lost_reason as reason, o.monetary_value::float as value, coalesce(o.stage_entered_at, o.updated_at) as at from opportunities o left join contacts c on c.id = o.contact_id
      where o.pipeline_id = ${pipeline.id} and o.status in ('won', 'lost') and o.updated_at > now() - interval '30 days' order by at desc limit 10` : [];
    return { pipelines, pipeline, stages, opps, conv, totals, lost, own, closed, people: own ? await team(tx, ctx.location.id) : [] };
  });

  if (!data) {
    return (
      <div>
        <PageHeader title="Pipeline" />
        <EmptyState title="No pipeline yet" body={say("Connect GoHighLevel on the Integrations page to copy its pipeline, or keep the pipeline in Steady CRM under Settings, Pipeline.", ctx.company)}
          action={ctx.permissions.has("integrations.manage") ? <Link className="text-sm text-primary hover:underline" href="/integrations">Open Integrations</Link> : undefined} />
      </div>
    );
  }

  const openValue = data.opps.reduce((s, o) => s + Number(o.value), 0);
  const winRate = data.totals.won + data.totals.lost > 0 ? data.totals.won / (data.totals.won + data.totals.lost) : null;

  return (
    <div>
      <PageHeader
        title="Pipeline"
        description={data.own ? say("Kept in Steady CRM. New leads show up here by themselves.", ctx.company) : "Synced with GoHighLevel. Moving a card updates the opportunity there."}
        actions={<div className="flex flex-wrap items-center gap-3">{data.pipelines.length > 1 && (
          <form>
            <Select name="p" defaultValue={data.pipeline.id} aria-label="Pipeline">{data.pipelines.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</Select>
            <button className="ml-2 text-[13px] text-primary">Show</button>
          </form>
        )}{data.own && ctx.permissions.has("pipeline.edit") && <NewDealButton stages={data.stages.map(({ id, name }) => ({ id, name }))} people={data.people} />}</div>}
      />
      <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Open opportunities" value={String(data.opps.length)} />
        <Stat label="Open pipeline value" value={money(openValue)} />
        <Stat label="Won value, last 90 days (booked)" value={money(data.totals.won_value)} />
        <Stat label="Win rate, last 90 days" value={winRate === null ? "—" : `${Math.round(winRate * 100)}%`} hint={`${data.totals.won} won · ${data.totals.lost} lost`} />
      </div>
      <Kanban stages={data.stages} opps={data.opps} conversion={data.conv} canEdit={ctx.permissions.has("pipeline.edit")} own={data.own} people={data.people} />
      {data.closed.length > 0 && <ClosedDeals canEdit={ctx.permissions.has("pipeline.edit")} deals={data.closed.map((d) => ({ id: d.id, name: d.name, status: d.status, reason: d.reason, value: money(d.value), when: ago(d.at) }))} />}
      {data.lost.length > 0 && (
        <Card className="mt-5"><CardBody className="pt-4">
          <h2 className="mb-2 text-[14px] font-semibold">Lost reasons, last 90 days</h2>
          <ul className="divide-y text-[13px]">{data.lost.map((l, i) => <li key={i} className="flex justify-between py-2"><span>{l.reason ?? "No reason recorded"}</span><span className="tabular text-muted">{l.n}</span></li>)}</ul>
        </CardBody></Card>
      )}
    </div>
  );
}

function Stat({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <Card className="px-4 py-3.5">
      <div className="text-[12px] font-medium leading-snug text-muted">{label}</div>
      <div className="tabular mt-1 text-[22px] font-semibold leading-tight tracking-[-0.03em]">{value}</div>
      {hint && <div className="mt-0.5 text-[12px] text-muted">{hint}</div>}
    </Card>
  );
}
