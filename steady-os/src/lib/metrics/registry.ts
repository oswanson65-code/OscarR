import "server-only";
import type { Tx } from "@/lib/db";
import { QUALIFIED_STAGES } from "@/lib/metrics/definitions";
import { leadSources, spendInRange } from "@/lib/metrics/sources";

export type Range = { from: Date; to: Date };
export type DrillRow = { id: string; label: string; detail: string; at: Date | null; href: string };

type Any = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const ratio = (n: number, d: number) => (d > 0 ? n / d : null);

/** SQL per live metric. Every query runs inside a user transaction, so row-level security limits it to permitted rows. */
export const COMPUTE: Record<string, (tx: Tx, loc: string, r: Range) => Promise<number | null>> = {
  async total_leads(tx, loc, r) {
    const [x] = await tx<Any[]>`select count(*)::int as n from contacts
      where location_id = ${loc} and lifecycle not in ('archived', 'not_lead')
        and coalesce(ghl_created_at, created_at) >= ${r.from} and coalesce(ghl_created_at, created_at) < ${r.to}`;
    return x.n;
  },
  async qualified_leads(tx, loc, r) {
    const [x] = await tx<Any[]>`select count(distinct c.id)::int as n from contacts c
      join opportunities o on o.contact_id = c.id
      join opportunity_stage_history h on h.opportunity_id = o.id
      join pipeline_stages s on s.id = h.to_stage_id
      where c.location_id = ${loc} and c.lifecycle not in ('archived', 'not_lead')
        and coalesce(c.ghl_created_at, c.created_at) >= ${r.from} and coalesce(c.ghl_created_at, c.created_at) < ${r.to}
        and s.steady_stage::text = any(${QUALIFIED_STAGES as unknown as string[]})`;
    return x.n;
  },
  async lead_response_time(tx, loc, r) {
    const [x] = await tx<Any[]>`select percentile_cont(0.5) within group (
        order by extract(epoch from (first_contacted_at - coalesce(ghl_created_at, created_at))) / 60)::float as m
      from contacts where location_id = ${loc} and lifecycle not in ('archived', 'not_lead') and first_contacted_at is not null
        and coalesce(ghl_created_at, created_at) >= ${r.from} and coalesce(ghl_created_at, created_at) < ${r.to}
        and first_contacted_at >= coalesce(ghl_created_at, created_at)`;
    return x.m;
  },
  async lead_contact_rate(tx, loc, r) {
    const [x] = await tx<Any[]>`select count(*)::int as total,
        count(*) filter (where exists (
          select 1 from messages m where m.contact_id = c.id and m.sent_at >= coalesce(c.ghl_created_at, c.created_at)
            and (m.direction = 'inbound' or (m.channel = 'call' and coalesce(m.call_duration_seconds, 0) > 0))
        ))::int as reached
      from contacts c where c.location_id = ${loc} and c.lifecycle not in ('archived', 'not_lead')
        and coalesce(c.ghl_created_at, c.created_at) >= ${r.from} and coalesce(c.ghl_created_at, c.created_at) < ${r.to}`;
    return ratio(x.reached, x.total);
  },
  async booking_rate(tx, loc, r) {
    const [x] = await tx<Any[]>`select count(*)::int as total,
        count(*) filter (where exists (select 1 from appointments a where a.contact_id = c.id and a.status <> 'invalid' and a.kind not in ('installation', 'service')))::int as booked
      from contacts c where c.location_id = ${loc} and c.lifecycle not in ('archived', 'not_lead')
        and coalesce(c.ghl_created_at, c.created_at) >= ${r.from} and coalesce(c.ghl_created_at, c.created_at) < ${r.to}`;
    return ratio(x.booked, x.total);
  },
  async show_rate(tx, loc, r) {
    const [x] = await tx<Any[]>`select count(*) filter (where status = 'showed')::int as showed,
        count(*) filter (where status in ('showed', 'noshow'))::int as decided
      from appointments a where a.location_id = ${loc} and a.starts_at >= ${r.from} and a.starts_at < ${r.to} and a.kind not in ('installation', 'service')`;
    return ratio(x.showed, x.decided);
  },
  async close_rate(tx, loc, r) {
    const [x] = await tx<Any[]>`select
        (select count(*) from opportunities where location_id = ${loc} and status = 'won' and won_at >= ${r.from} and won_at < ${r.to})::int as won,
        (select count(*) from appointments a where a.location_id = ${loc} and a.status = 'showed' and a.starts_at >= ${r.from} and a.starts_at < ${r.to} and a.kind not in ('installation', 'service'))::int as showed`;
    return ratio(x.won, x.showed);
  },
  async won_value(tx, loc, r) {
    const [x] = await tx<Any[]>`select coalesce(sum(monetary_value), 0)::float as v from opportunities
      where location_id = ${loc} and status = 'won' and won_at >= ${r.from} and won_at < ${r.to}`;
    return x.v;
  },
  async avg_won_value(tx, loc, r) {
    const [x] = await tx<Any[]>`select avg(monetary_value)::float as v from opportunities
      where location_id = ${loc} and status = 'won' and won_at >= ${r.from} and won_at < ${r.to}`;
    return x.v;
  },
  async open_pipeline(tx, loc) {
    const [x] = await tx<Any[]>`select coalesce(sum(monetary_value), 0)::float as v from opportunities
      where location_id = ${loc} and status = 'open'`;
    return x.v;
  },
  // Nothing until the first invoice or plan exists, so an unused feature never reads as a real zero.
  // Payments made in Flyra aren't stored here, so a location billed there has no figure rather than one that is too low.
  async collected_revenue(tx, loc, r) {
    const [x] = await tx<Any[]>`select (select coalesce(sum(amount), 0) from payments where location_id = ${loc} and received_at >= ${r.from} and received_at < ${r.to})::float as v,
      exists (select 1 from invoices where location_id = ${loc}) and not exists (select 1 from invoices where location_id = ${loc} and flyra_id is not null) as used`;
    return x.used ? x.v : null;
  },
  async outstanding_revenue(tx, loc) {
    const [x] = await tx<Any[]>`select coalesce(sum(total - amount_paid) filter (where status = 'sent'), 0)::float as v, count(*)::int as n from invoices where location_id = ${loc}`;
    return x.n > 0 ? x.v : null;
  },
  async mrr(tx, loc) {
    const [x] = await tx<Any[]>`select coalesce(sum(price / bill_every_months) filter (where status = 'active'), 0)::float as v, count(*)::int as n from service_plans where location_id = ${loc}`;
    return x.n > 0 ? x.v : null;
  },
  async ad_spend(tx, loc, r) {
    const rows = await spendInRange(tx, loc, r);
    return rows.length > 0 ? rows.reduce((s, x) => s + x.amount, 0) : null;
  },
  async cost_per_lead(tx, loc, r) {
    const paid = (await leadSources(tx, loc, r)).filter((s) => s.spend > 0);
    return ratio(paid.reduce((s, x) => s + x.spend, 0), paid.reduce((s, x) => s + x.leads, 0));
  },
  async cac(tx, loc, r) {
    const spend = await COMPUTE.ad_spend(tx, loc, r);
    if (!spend) return null;
    const [x] = await tx<Any[]>`select count(*)::int as won from opportunities
      where location_id = ${loc} and status = 'won' and won_at >= ${r.from} and won_at < ${r.to}`;
    return ratio(spend, x.won);
  },
};

/** The records behind each metric, for drill-down. Capped at 500 rows. */
export const DRILL: Record<string, (tx: Tx, loc: string, r: Range) => Promise<DrillRow[]>> = {
  async total_leads(tx, loc, r) {
    const rows = await tx<Any[]>`select id, full_name, email, phone, source, coalesce(ghl_created_at, created_at) as at from contacts
      where location_id = ${loc} and lifecycle not in ('archived', 'not_lead')
        and coalesce(ghl_created_at, created_at) >= ${r.from} and coalesce(ghl_created_at, created_at) < ${r.to}
      order by at desc limit 500`;
    return rows.map((x) => ({ id: x.id, label: x.full_name ?? x.email ?? x.phone ?? "Unnamed", detail: x.source ?? "No source recorded", at: x.at, href: `/customers/${x.id}` }));
  },
  async qualified_leads(tx, loc, r) {
    const rows = await tx<Any[]>`select distinct on (c.id) c.id, c.full_name, c.email, s.name as stage, h.changed_at as at
      from contacts c join opportunities o on o.contact_id = c.id
      join opportunity_stage_history h on h.opportunity_id = o.id join pipeline_stages s on s.id = h.to_stage_id
      where c.location_id = ${loc} and c.lifecycle not in ('archived', 'not_lead')
        and coalesce(c.ghl_created_at, c.created_at) >= ${r.from} and coalesce(c.ghl_created_at, c.created_at) < ${r.to}
        and s.steady_stage::text = any(${QUALIFIED_STAGES as unknown as string[]})
      order by c.id, h.changed_at limit 500`;
    return rows.map((x) => ({ id: x.id, label: x.full_name ?? x.email ?? "Unnamed", detail: `Reached ${x.stage}`, at: x.at, href: `/customers/${x.id}` }));
  },
  async lead_response_time(tx, loc, r) {
    const rows = await tx<Any[]>`select id, full_name, email, first_contacted_at as at,
        extract(epoch from (first_contacted_at - coalesce(ghl_created_at, created_at))) / 60 as mins
      from contacts where location_id = ${loc} and lifecycle not in ('archived', 'not_lead') and first_contacted_at is not null
        and coalesce(ghl_created_at, created_at) >= ${r.from} and coalesce(ghl_created_at, created_at) < ${r.to}
      order by mins desc limit 500`;
    return rows.map((x) => ({ id: x.id, label: x.full_name ?? x.email ?? "Unnamed", detail: `First contact after ${Math.round(Number(x.mins))} min`, at: x.at, href: `/customers/${x.id}` }));
  },
  async lead_contact_rate(tx, loc, r) {
    return DRILL.total_leads(tx, loc, r);
  },
  async booking_rate(tx, loc, r) {
    const rows = await tx<Any[]>`select c.id, c.full_name, c.email, coalesce(c.ghl_created_at, c.created_at) as at,
        exists (select 1 from appointments a where a.contact_id = c.id and a.status <> 'invalid' and a.kind not in ('installation', 'service')) as booked
      from contacts c where c.location_id = ${loc} and c.lifecycle not in ('archived', 'not_lead')
        and coalesce(c.ghl_created_at, c.created_at) >= ${r.from} and coalesce(c.ghl_created_at, c.created_at) < ${r.to}
      order by booked, at desc limit 500`;
    return rows.map((x) => ({ id: x.id, label: x.full_name ?? x.email ?? "Unnamed", detail: x.booked ? "Booked" : "Not booked", at: x.at, href: `/customers/${x.id}` }));
  },
  async show_rate(tx, loc, r) {
    const rows = await tx<Any[]>`select a.id, a.status, a.starts_at as at, a.contact_id, c.full_name, a.title
      from appointments a left join contacts c on c.id = a.contact_id
      where a.location_id = ${loc} and a.status in ('showed', 'noshow') and a.starts_at >= ${r.from} and a.starts_at < ${r.to} and a.kind not in ('installation', 'service')
      order by a.starts_at desc limit 500`;
    return rows.map((x) => ({ id: x.id, label: x.full_name ?? x.title ?? "Appointment", detail: x.status === "showed" ? "Showed" : "No-show", at: x.at, href: x.contact_id ? `/customers/${x.contact_id}` : "/appointments" }));
  },
  async close_rate(tx, loc, r) {
    return DRILL.won_value(tx, loc, r);
  },
  async won_value(tx, loc, r) {
    const rows = await tx<Any[]>`select o.id, o.name, o.monetary_value, o.won_at as at, o.contact_id, c.full_name
      from opportunities o left join contacts c on c.id = o.contact_id
      where o.location_id = ${loc} and o.status = 'won' and o.won_at >= ${r.from} and o.won_at < ${r.to}
      order by o.won_at desc limit 500`;
    return rows.map((x) => ({ id: x.id, label: x.full_name ?? x.name ?? "Opportunity", detail: `$${Number(x.monetary_value).toLocaleString("en-US")}`, at: x.at, href: x.contact_id ? `/customers/${x.contact_id}` : "/pipeline" }));
  },
  async avg_won_value(tx, loc, r) {
    return DRILL.won_value(tx, loc, r);
  },
  async collected_revenue(tx, loc, r) {
    const rows = await tx<Any[]>`select p.id, p.amount, p.method, p.received_at as at, p.invoice_id, i.number, c.full_name from payments p join invoices i on i.id = p.invoice_id left join contacts c on c.id = p.contact_id
      where p.location_id = ${loc} and p.received_at >= ${r.from} and p.received_at < ${r.to} order by p.received_at desc limit 500`;
    return rows.map((x) => ({ id: x.id, label: x.full_name ?? `Invoice #${x.number}`, detail: `$${Number(x.amount).toLocaleString("en-US")} by ${x.method} on invoice #${x.number}`, at: x.at, href: `/invoices/${x.invoice_id}` }));
  },
  async outstanding_revenue(tx, loc) {
    const rows = await tx<Any[]>`select i.id, i.number, i.total - i.amount_paid as owed, i.due_on::text as due, i.flyra_id is not null as flyra, i.title, i.sent_at as at, c.full_name from invoices i left join contacts c on c.id = i.contact_id
      where i.location_id = ${loc} and i.status = 'sent' and i.total > i.amount_paid order by i.due_on limit 500`;
    return rows.map((x) => ({ id: x.id, label: x.full_name ?? `Invoice #${x.number}`, detail: `$${Number(x.owed).toLocaleString("en-US")}${x.due ? ` due ${x.due}` : ""} on ${x.flyra ? x.title : `invoice #${x.number}`}`, at: x.at, href: `/invoices/${x.id}` }));
  },
  async mrr(tx, loc) {
    const rows = await tx<Any[]>`select p.id, p.name, p.price, p.bill_every_months as every, p.created_at as at, c.full_name from service_plans p left join contacts c on c.id = p.contact_id
      where p.location_id = ${loc} and p.status = 'active' order by p.price / p.bill_every_months desc limit 500`;
    return rows.map((x) => ({ id: x.id, label: x.full_name ?? x.name, detail: `${x.name} · $${Number(x.price).toLocaleString("en-US")} every ${x.every === 1 ? "month" : `${x.every} months`}`, at: x.at, href: "/plans" }));
  },
  async ad_spend(tx, loc, r) {
    const rows = await spendInRange(tx, loc, r);
    return rows.map((x) => ({ id: `${x.source}|${x.campaign}`, label: x.source, detail: `${x.campaign ? `${x.campaign} · ` : ""}$${Math.round(x.amount).toLocaleString("en-US")}`, at: null, href: "/sources" }));
  },
  async cost_per_lead(tx, loc, r) {
    const rows = (await leadSources(tx, loc, r)).filter((s) => s.spend > 0);
    return rows.map((x) => ({ id: x.source, label: x.source, detail: `$${Math.round(x.spend).toLocaleString("en-US")} for ${x.leads} lead${x.leads === 1 ? "" : "s"}`, at: null, href: "/sources" }));
  },
  async cac(tx, loc, r) {
    return DRILL.won_value(tx, loc, r);
  },
  async open_pipeline(tx, loc) {
    const rows = await tx<Any[]>`select o.id, o.name, o.monetary_value, o.stage_entered_at as at, o.contact_id, c.full_name, s.name as stage
      from opportunities o left join contacts c on c.id = o.contact_id left join pipeline_stages s on s.id = o.stage_id
      where o.location_id = ${loc} and o.status = 'open' order by o.monetary_value desc limit 500`;
    return rows.map((x) => ({ id: x.id, label: x.full_name ?? x.name ?? "Opportunity", detail: `${x.stage ?? "No stage"} · $${Number(x.monetary_value).toLocaleString("en-US")}`, at: x.at, href: x.contact_id ? `/customers/${x.contact_id}` : "/pipeline" }));
  },
};

export function previousRange(r: Range): Range {
  const len = r.to.getTime() - r.from.getTime();
  return { from: new Date(r.from.getTime() - len), to: new Date(r.from.getTime()) };
}
