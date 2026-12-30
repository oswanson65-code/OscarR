import "server-only";
import type { Tx } from "@/lib/db";
import type { AppContext } from "@/lib/auth/context";
import { TASK_KINDS, type TaskGroup, type TaskKind } from "@/lib/actions/scoring";
import { agenda } from "@/lib/backoffice/schedule";
import type { JobKind, JobStatus } from "@/lib/backoffice/types";
import { displayName, money, relative } from "@/lib/server/format";

// Everything here runs as the signed-in person, so row-level security decides what is counted.

export type Stop = {
  id: string; job: boolean; title: string; kind: JobKind | null; status: string; startsAt: Date | null; endsAt: Date | null; day: string | null; address: string | null; mustRead: string; description: string; notes: string;
  checklist: { label: string; done: boolean }[]; contactId: string | null; phone: string | null; who: string;
};

/** A technician's own day: what is still open (including anything left from the last week), what is done, and what comes next. */
export async function myDay(tx: Tx, loc: string, tz: string, today: string, visit: string) {
  type Row = { id: string; job: boolean; title: string; kind: JobKind | null; status: string; starts_at: Date | null; ends_at: Date | null; day: string | null; address: string | null; must_read: string; description: string; notes: string;
    checklist: Stop["checklist"]; contact_id: string | null; full_name: string | null; email: string | null; phone: string | null; done: boolean };
  const [linked] = await tx`select 1 from my_staff() where location_id = ${loc} limit 1`;
  if (!linked) return { linked: false as const };
  const rows = await tx<Row[]>`
    with b as (select (${today}::date)::timestamp at time zone ${tz} as f, (${today}::date + 1)::timestamp at time zone ${tz} as t),
    x as (
      select w.id, true as job, w.title, w.kind, w.status, w.starts_at, w.ends_at, w.address, w.must_read, w.description, w.notes, w.checklist, w.contact_id, w.status = 'completed' as done
      from work_orders w, b where w.location_id = ${loc} and w.id in (select my_job_ids()) and (
        w.status in ('on_the_way', 'in_progress') or (w.status = 'scheduled' and w.starts_at < b.t and w.starts_at >= b.f - interval '7 days') or (w.status = 'completed' and w.completed_at >= b.f and w.completed_at < b.t))
      union all
      select a.id, false, case when a.kind = 'water_test' then ${visit} else coalesce(a.title, 'Appointment') end, null, a.status, a.starts_at, a.ends_at, a.address, '', '', '', '[]'::jsonb, a.contact_id, coalesce(a.ends_at, a.starts_at + interval '1 hour') < now()
      from appointments a join my_staff() s on s.location_id = a.location_id and s.ghl_id = a.assigned_ghl_user_id, b
      where a.location_id = ${loc} and a.status in ('booked', 'confirmed', 'showed') and a.starts_at >= b.f and a.starts_at < b.t)
    select x.*, to_char(x.starts_at at time zone ${tz}, 'YYYY-MM-DD') as day, c.full_name, c.email::text, c.phone from x left join contacts c on c.id = x.contact_id
    order by array_position(array['in_progress', 'on_the_way'], x.status) nulls last, x.starts_at nulls last`;
  const [next] = await tx<{ starts_at: Date; title: string; n: number }[]>`select starts_at, title, count(*) over ()::int as n from work_orders
    where location_id = ${loc} and id in (select my_job_ids()) and status = 'scheduled' and starts_at >= (${today}::date + 1)::timestamp at time zone ${tz} order by starts_at limit 1`;
  const stop = (r: Row): Stop => ({ id: r.id, job: r.job, title: r.title, kind: r.kind, status: r.status, startsAt: r.starts_at, endsAt: r.ends_at, day: r.day, address: r.address, mustRead: r.must_read, description: r.description, notes: r.notes,
    checklist: r.checklist, contactId: r.contact_id, phone: r.phone, who: r.contact_id ? displayName(r) : "No customer" });
  return { linked: true as const, open: rows.filter((r) => !r.done).map(stop), done: rows.filter((r) => r.done).map(stop), next: next ? { ...next } : null };
}
export const isLive = (s: JobStatus | string) => s === "on_the_way" || s === "in_progress";

export type QueueTask = { id: string; kind: TaskKind; title: string; recommended_action: string; due_at: Date | null; contact_id: string | null; appointment_id: string | null; opportunity_id: string | null; dedupe_key: string };
/** The person's own and unowned to-dos of these types, most important first. */
export async function queue(tx: Tx, ctx: AppContext, groups: readonly TaskGroup[]) {
  const kinds = (Object.keys(TASK_KINDS) as TaskKind[]).filter((k) => groups.includes(TASK_KINDS[k].group));
  return [...await tx<QueueTask[]>`select id, kind, title, recommended_action, due_at, contact_id, appointment_id, opportunity_id, dedupe_key from tasks
    where location_id = ${ctx.location.id} and kind = any(${kinds}) and (owner_id = ${ctx.userId} or owner_id is null) and (status = 'open' or (status = 'snoozed' and snoozed_until <= now()))
    order by priority_score desc, due_at nulls last, id limit 200`];
}

export type Need = { id: string; label: string; detail?: string; href: string; action: string; urgent?: boolean };

/** What is waiting on someone in the office right now. Only things this person may act on, and nothing when all is clear. */
export async function needs(tx: Tx, ctx: AppContext, today: string): Promise<Need[]> {
  const loc = ctx.location.id, tz = ctx.location.timezone;
  const can = (p: Parameters<typeof ctx.permissions.has>[0]) => ctx.permissions.has(p);
  const off = () => Promise.resolve([]);
  const count = <T,>(on: boolean, q: () => Promise<readonly T[]>) => (on ? q() : off()) as Promise<readonly T[]>;
  const [approvals, unread, nobody, untimed, late, drafts, quotes, broken, unlinked, week] = await Promise.all([
    count(can("ai.approve"), () => tx<{ n: number }[]>`select count(*)::int as n from approvals where location_id = ${loc} and status = 'pending'`),
    count(can("conversations.reply"), () => tx<{ n: number; oldest: Date | null; id: string | null }[]>`select count(*)::int as n, min(cv.last_message_at) as oldest, (array_agg(cv.id order by cv.last_message_at))[1] as id from conversations cv left join contacts c on c.id = cv.contact_id
      where cv.location_id = ${loc} and cv.status = 'open' and cv.unread_count > 0 and coalesce(c.lifecycle, '') <> 'not_lead'`),
    count(can("jobs.book"), () => tx<{ n: number; id: string; title: string; starts_at: Date }[]>`select count(*) over ()::int as n, id, title, starts_at from work_orders where location_id = ${loc} and status = 'scheduled' and assigned_ghl_user_id is null and crew = '{}'
      and starts_at >= (${today}::date)::timestamp at time zone ${tz} and starts_at < (${today}::date + 14)::timestamp at time zone ${tz} order by starts_at limit 1`),
    count(can("jobs.book"), () => tx<{ n: number; id: string; title: string }[]>`select count(*) over ()::int as n, id, title from work_orders where location_id = ${loc} and status = 'unscheduled' order by due_on nulls first, created_at limit 1`),
    count(can("billing.view"), () => tx<{ n: number; owed: number }[]>`select count(*)::int as n, coalesce(sum(total - amount_paid), 0)::float as owed from invoices where location_id = ${loc} and status = 'sent' and due_on < ${today}::date`),
    count(can("billing.edit"), () => tx<{ n: number; total: number }[]>`select count(*)::int as n, coalesce(sum(total), 0)::float as total from invoices where location_id = ${loc} and status = 'draft' and flyra_id is null`),
    count(can("billing.view"), () => tx<{ n: number; total: number }[]>`select count(*)::int as n, coalesce(sum(total), 0)::float as total from estimates where location_id = ${loc} and status in ('sent', 'viewed') and sent_at < now() - interval '3 days'`),
    count(can("integrations.manage"), () => tx<{ provider: string }[]>`select provider from integration_connections where location_id = ${loc} and status::text in ('error', 'needs_reconnect')`),
    count(can("users.manage") && can("jobs.view_all"), () => tx<{ email: string }[]>`select p.email::text as email from memberships m join profiles p on p.id = m.profile_id where m.organization_id = ${ctx.organization.id} and m.active and m.role = 'technician' and (m.location_id is null or m.location_id = ${loc})
      and not exists (select 1 from ghl_users u where u.location_id = ${loc} and u.active and (u.profile_id = p.id or (u.profile_id is null and u.email = p.email)))`),
    count(can("jobs.view_all") && can("jobs.view"), () => agenda(tx, loc, tz, today, 7)),
  ]);
  const s = (n: number) => (n === 1 ? "" : "s");
  const out: Need[] = [];
  if (unread[0]?.n) out.push({ id: "unread", label: `${unread[0].n} customer${s(unread[0].n)} waiting for a reply`, detail: `The longest since ${relative(unread[0].oldest)}`, href: `/conversations?c=${unread[0].id}`, action: "Reply", urgent: true });
  const clash = week.filter((i) => i.clash);
  if (clash[0]) out.push({ id: "clash", label: `${clash[0].person ?? "Someone"} is booked twice at once`, detail: `${clash.length} overlapping visits in the next 7 days, first: ${clash[0].title}`, href: clash[0].job ? `/jobs/${clash[0].id}` : "/schedule", action: "Fix", urgent: true });
  if (nobody[0]) out.push({ id: "nobody", label: `${nobody[0].n} booked job${s(nobody[0].n)} with no technician`, detail: `First: ${nobody[0].title}, ${relative(nobody[0].starts_at)}`, href: `/jobs/${nobody[0].id}?edit=1`, action: "Assign", urgent: true });
  if (untimed[0]) out.push({ id: "untimed", label: `${untimed[0].n} job${s(untimed[0].n)} waiting for a time`, detail: `First: ${untimed[0].title}`, href: `/jobs/${untimed[0].id}?edit=1`, action: "Schedule" });
  if (approvals[0]?.n) out.push({ id: "approvals", label: `${approvals[0].n} message${s(approvals[0].n)} or change${s(approvals[0].n)} to approve`, href: "/approvals", action: "Review" });
  if (late[0]?.n) out.push({ id: "late", label: `${money(late[0].owed)} overdue`, detail: `${late[0].n} invoice${s(late[0].n)}`, href: "/invoices?status=overdue", action: "Collect" });
  if (drafts[0]?.n) out.push({ id: "drafts", label: `${drafts[0].n} invoice${s(drafts[0].n)} not sent yet`, detail: money(drafts[0].total), href: "/invoices?status=draft", action: "Send" });
  if (quotes[0]?.n) out.push({ id: "quotes", label: `${quotes[0].n} estimate${s(quotes[0].n)} with no answer for 3 days`, detail: money(quotes[0].total), href: "/estimates", action: "Follow up" });
  for (const b of broken) out.push({ id: `broken-${b.provider}`, label: `${b.provider === "flyra" ? "Flyra" : b.provider === "gohighlevel" ? "GoHighLevel" : b.provider} stopped updating`, detail: "New information isn't coming in until it is reconnected", href: "/integrations", action: "Fix", urgent: true });
  if (unlinked.length) out.push({ id: "unlinked", label: `${unlinked.length} technician sign-in${s(unlinked.length)} can't see any jobs`, detail: `Put this email on the team list: ${unlinked.slice(0, 2).map((u) => u.email).join(", ")}`, href: "/settings?tab=users", action: "Match" });
  return out;
}
