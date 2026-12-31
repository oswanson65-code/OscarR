import "server-only";
import type { Tx } from "@/lib/db";
import type { AppContext } from "@/lib/auth/context";
import type { Extra, Role } from "@/lib/auth/permissions";
import { ROLE_LABELS } from "@/lib/auth/permissions";
import { DEPT_IDS, KIND_IDS, type Data, type Dept, type Item, type ItemRow, type Kind, type Status } from "@/lib/hq/types";

/**
 * Reads for Steady HQ. Every query runs as the signed-in person, so the database has already removed what they may not
 * see. What is added here is only about relevance: the company they are in, their location, and the local version of a
 * document in place of the company one.
 */
export const here = (tx: Tx, ctx: AppContext, a = "i") => tx`
  ${tx(a)}.organization_id = ${ctx.organization.id} and (${tx(a)}.location_id is null or ${tx(a)}.location_id = ${ctx.location.id})
  and not exists (select 1 from hq_items lv where lv.base_id = ${tx(a)}.id and lv.location_id = ${ctx.location.id} and lv.status = 'approved')`;
const COLS = (tx: Tx) => tx`i.id, i.slug, i.kind, i.title, i.summary, i.department, i.status, i.level, i.updated_at, i.reviewed_at, i.review_days, i.location_id, coalesce(s.saved, false) as saved`;
const SHELF = (tx: Tx, ctx: AppContext) => tx`left join hq_shelf s on s.item_id = i.id and s.profile_id = ${ctx.userId}`;

/** Any of the words, best matches first, and the last word may still be half typed. */
const query = (tx: Tx, q: string) => tx`(select case when t = '' then null else to_tsquery('english', t) end from (select replace(plainto_tsquery('english', ${q})::text, '&', '|')
  || case when ${/[a-z0-9]{3,}$/i.test(q)} then case when plainto_tsquery('english', ${q})::text = '' then '' else ' | ' end || ${(q.match(/[a-z0-9]{3,}$/i)?.[0] ?? "").toLowerCase()} || ':*' else '' end as t) x)`;

export type Hit = ItemRow & { excerpt: string };
export async function find(tx: Tx, ctx: AppContext, q: string, o: { kinds?: Kind[]; limit?: number; approved?: boolean } = {}): Promise<Hit[]> {
  const text = q.trim().slice(0, 200);
  if (text.length < 2) return [];
  const like = `%${text.replace(/[%_\\]/g, (m) => "\\" + m)}%`;
  return tx<Hit[]>`
    with q as (select ${query(tx, text)} as t)
    select ${COLS(tx)}, left(coalesce(nullif(i.summary, ''), i.data->>'say', i.data->>'explain', i.body), 220) as excerpt
    from hq_items i cross join q ${SHELF(tx, ctx)}
    where ${here(tx, ctx)} and i.status <> 'archived' ${o.approved ? tx`and i.status = 'approved'` : tx``} ${o.kinds ? tx`and i.kind = any(${o.kinds})` : tx``}
      and (i.search @@ q.t or i.title ilike ${like} or i.file_name ilike ${like})
    order by (i.title ilike ${like}) desc, ts_rank(i.search, q.t, 1) * case i.kind when 'lesson' then 0.7 when 'course' then 0.7 else 1 end desc nulls last, i.title
    limit ${o.limit ?? 20}`;
}

export type Filters = { q?: string; kind?: string; dept?: string; status?: string; show?: string };
/** Kinds with a home of their own stay out of the plain library list until someone asks for them. */
const ELSEWHERE: Kind[] = ["lesson", "course", "answer", "news", "template"];
export async function library(tx: Tx, ctx: AppContext, f: Filters): Promise<ItemRow[]> {
  const kind = KIND_IDS.find((k) => k === f.kind), dept = DEPT_IDS.find((d) => d === f.dept);
  if (f.q && f.q.trim().length > 1) return (await find(tx, ctx, f.q, { limit: 60, kinds: kind && [kind] })).filter((i) => !dept || i.department === dept);
  const status = (["draft", "review", "approved", "archived"] as Status[]).find((s) => s === f.status);
  return tx<ItemRow[]>`
    select ${COLS(tx)} from hq_items i ${SHELF(tx, ctx)}
    where ${here(tx, ctx)} and ${kind ? tx`i.kind = ${kind}` : f.show || status ? tx`true` : tx`i.kind <> all(${ELSEWHERE})`} ${dept ? tx`and i.department = ${dept}` : tx``}
      and ${status ? tx`i.status = ${status}` : tx`i.status <> 'archived'`}
      ${f.show === "saved" ? tx`and s.saved` : f.show === "recent" ? tx`and s.viewed_at is not null` : tx``}
    order by ${f.show === "recent" ? tx`s.viewed_at desc` : f.show === "new" ? tx`i.updated_at desc` : tx`i.department, i.kind, i.title`} limit 300`;
}

export async function getItem(tx: Tx, ctx: AppContext, slug: string): Promise<Item | null> {
  const [i] = await tx<Item[]>`
    select id, slug, kind, title, summary, body, data, department, tags, audience, level, status, version, requires_ack, ack_version, owner_id, source_kind, source_url,
      file_name, file_type, file_size, review_days, reviewed_at, updated_at, location_id, base_id, created_by, drive_id, drive
    from hq_items where organization_id = ${ctx.organization.id} and slug = ${slug}`;
  return i ?? null;
}

export type Lesson = { id: string; slug: string; title: string; kind: Kind; section: string; minutes: number | null; practical: boolean; passed: boolean; waiting: boolean; done: boolean; expires_on: string | null };
export type Course = { id: string; slug: string; title: string; summary: string; department: Dept; data: Data; status: Status; due: string | null; required: boolean; assigned: boolean; lessons: Lesson[]; done: number };

/** Courses with one person's progress. A lesson with a practical part counts only once a manager has signed it off. */
export async function courses(tx: Tx, ctx: AppContext, who: { id: string; roles: string[] }, only?: string): Promise<Course[]> {
  const rows = await tx<(Omit<Course, "done" | "required">)[]>`
    select i.id, i.slug, i.title, i.summary, i.department, i.data, i.status,
      (select min(a.due_on)::text from hq_assignments a where a.item_id = i.id and (a.profile_id = ${who.id} or a.role::text = any(${who.roles}))) as due,
      exists (select 1 from hq_assignments a where a.item_id = i.id and (a.profile_id = ${who.id} or a.role::text = any(${who.roles}))) as assigned,
      coalesce((select jsonb_agg(jsonb_build_object('id', l.id, 'slug', l.slug, 'title', l.title, 'kind', l.kind, 'section', k.section, 'minutes', (l.data->>'minutes')::int,
          'practical', coalesce((l.data->>'practical')::boolean, false), 'passed', p.passed_at is not null, 'expires_on', p.expires_on,
          'waiting', p.passed_at is not null and coalesce((l.data->>'practical')::boolean, false) and p.signoff_at is null,
          'done', p.passed_at is not null and (not coalesce((l.data->>'practical')::boolean, false) or p.signoff_at is not null) and (p.expires_on is null or p.expires_on >= current_date)) order by k.position)
        from hq_links k join hq_items l on l.id = k.to_id left join hq_progress p on p.item_id = l.id and p.profile_id = ${who.id}
        where k.from_id = i.id and k.rel = 'lesson' and (l.status = 'approved' or i.status <> 'approved')), '[]') as lessons
    from hq_items i where ${here(tx, ctx)} and i.kind = 'course' and ${only ? tx`i.slug = ${only}` : tx`i.status = 'approved'`}
    order by coalesce((i.data->>'order')::int, 100), i.title`;
  return rows.map((c) => ({ ...c, required: c.assigned || !!c.data.required_for?.some((r) => who.roles.includes(r)), done: c.lessons.filter((l) => l.done).length }));
}

/** Required training for many people in one query, so the team list stays quick with hundreds of them. */
export async function progress(tx: Tx, ctx: AppContext, who: { id: string; roles: string[] }[]): Promise<Map<string, { all: number; done: number; waiting: number; late: boolean }>> {
  if (!who.length) return new Map();
  const rows = await tx<{ id: string; all: number; done: number; waiting: number; late: boolean }[]>`
    with p as (select (x->>'id')::uuid as id, array(select jsonb_array_elements_text(x->'roles')) as roles from jsonb_array_elements(${tx.json(who.map(({ id, roles }) => ({ id, roles })))}) x),
    c as (select p.id as person, i.id, (select min(a.due_on) from hq_assignments a where a.item_id = i.id and (a.profile_id = p.id or a.role::text = any(p.roles))) as due from p cross join hq_items i
      where ${here(tx, ctx)} and i.kind = 'course' and i.status = 'approved' and (coalesce(i.data->'required_for', '[]') ?| p.roles or exists (select 1 from hq_assignments a where a.item_id = i.id and (a.profile_id = p.id or a.role::text = any(p.roles))))),
    l as (select c.person, c.id as course, c.due, g.passed_at is not null and coalesce((t.data->>'practical')::boolean, false) and g.signoff_at is null as waiting,
        coalesce(g.passed_at is not null and (not coalesce((t.data->>'practical')::boolean, false) or g.signoff_at is not null) and (g.expires_on is null or g.expires_on >= current_date), false) as done
      from c join hq_links k on k.from_id = c.id and k.rel = 'lesson' join hq_items t on t.id = k.to_id and t.status = 'approved' left join hq_progress g on g.item_id = t.id and g.profile_id = c.person)
    select person as id, count(*)::int as all, count(*) filter (where done)::int as done, count(*) filter (where waiting)::int as waiting, coalesce(bool_or(not done and due < current_date), false) as late from l group by person`;
  return new Map(rows.map((r) => [r.id, r]));
}

export type Todo = { id: string; label: string; detail: string; href: string; due: string | null; group: "read" | "learn" | "task" };
/** Documents this person still has to read and confirm. */
export const toRead = (tx: Tx, ctx: AppContext) => tx<{ id: string; slug: string; kind: Kind; title: string; again: boolean }[]>`
  select i.id, i.slug, i.kind, i.title, p.ack_version is not null as again from hq_items i left join hq_progress p on p.item_id = i.id and p.profile_id = ${ctx.userId}
  where ${here(tx, ctx)} and i.status = 'approved' and i.requires_ack and coalesce(p.ack_version, 0) < i.ack_version
    and hq_keys(i.organization_id, i.audience) && hq_roles() order by i.updated_at desc limit 50`;

export type Work = {
  id: string; kind: "task" | "project" | "idea" | "decision" | "question" | "note" | "launch" | "step"; title: string; detail: string; status: "open" | "doing" | "blocked" | "done" | "dropped";
  level: "managers" | "founder"; owner_id: string | null; owner: string | null; due_on: string | null; department: string | null; parent_id: string | null; parent: string | null; section: string; critical: boolean;
  depends_on: string[]; item_ids: string[]; evidence: string; blocker: string; needs_approval: boolean; approved_at: Date | null; approver: string | null; answer: string; created_at: Date; location_id: string | null; by: string | null;
};
export const work = (tx: Tx, ctx: AppContext, where: ReturnType<Tx>, limit = 200) => tx<Work[]>`
  select w.id, w.kind, w.title, w.detail, w.status, w.level, w.owner_id, hq_name(w.owner_id) as owner, w.due_on::text, w.department, w.parent_id, pa.title as parent, w.section, w.critical, w.depends_on,
    w.item_ids, w.evidence, w.blocker, w.needs_approval, w.approved_at, hq_name(w.approved_by) as approver, w.answer, w.created_at, w.location_id, hq_name(w.created_by) as by
  from hq_work w left join hq_work pa on pa.id = w.parent_id
  where w.organization_id = ${ctx.organization.id} and ${where} order by w.position, w.created_at limit ${limit}` as unknown as Promise<Work[]>;

export const myTasks = (tx: Tx, ctx: AppContext) => work(tx, ctx, tx`w.owner_id = ${ctx.userId} and w.status in ('open', 'doing', 'blocked') and w.kind in ('task', 'step', 'project', 'decision', 'question')`)
  .then((r) => r.sort((a, b) => (a.due_on ?? "9999").localeCompare(b.due_on ?? "9999")));

export type Person = { id: string; name: string; email: string; roles: Role[]; locations: string[]; location_ids: string[] | null; title: string; phone: string; manager: string | null; started_on: string | null; access_until: string | null; extra: Extra[]; active: boolean; last_seen: Date | null };
export const people = (tx: Tx, ctx: AppContext, all = false) => tx<Person[]>`select * from hq_people(${ctx.organization.id}) ${all ? tx`` : tx`where active`}`;
/** Someone's title when they have one, otherwise what their role is called. */
export const roleName = (p: Pick<Person, "roles" | "title">) => p.title || p.roles.map((r) => ROLE_LABELS[r]).join(", ");
export type Invite = { id: string; email: string; full_name: string; role: Role; location: string; course: string | null; expires_at: Date | null; created_at: Date };
export const invites = (tx: Tx, ctx: AppContext) => tx<Invite[]>`select * from hq_invites(${ctx.organization.id})`;

/** Everything waiting for a decision from someone who can approve. */
export async function waiting(tx: Tx, ctx: AppContext) {
  const all = ctx.permissions.has("hq.standards");
  const [review, changes, overdue, stale, questions] = await Promise.all([
    tx<(ItemRow & { gap: boolean })[]>`select ${COLS(tx)}, 'needs-details' = any(i.tags) as gap from hq_items i ${SHELF(tx, ctx)} where ${here(tx, ctx)} and i.status = 'review' ${all ? tx`` : tx`and i.location_id is not null`} order by i.department, i.kind, i.title`,
    tx<{ id: string; note: string; created_at: Date; by: string | null; title: string; slug: string; kind: Kind; content: Record<string, unknown> }[]>`
      select v.id, v.note, v.created_at, hq_name(v.created_by) as by, i.title, i.slug, i.kind, v.content from hq_versions v join hq_items i on i.id = v.item_id
      where v.state = 'proposed' and ${here(tx, ctx)} ${all ? tx`` : tx`and i.location_id is not null`} order by v.created_at`,
    tx<ItemRow[]>`select ${COLS(tx)} from hq_items i ${SHELF(tx, ctx)} where ${here(tx, ctx)} and i.status = 'approved' and i.review_days is not null
      and coalesce(i.reviewed_at, i.updated_at) + make_interval(days => i.review_days) < now() ${all ? tx`` : tx`and i.location_id is not null`} order by i.reviewed_at`,
    tx<(ItemRow & { source: string })[]>`select distinct on (i.id) ${COLS(tx)}, t.title as source from hq_items i ${SHELF(tx, ctx)} join hq_links k on k.from_id = i.id join hq_items t on t.id = k.to_id
      where ${here(tx, ctx)} and i.status = 'approved' and i.kind <> 'course' and t.version > 1 and t.updated_at > coalesce(i.reviewed_at, i.updated_at) ${all ? tx`` : tx`and i.location_id is not null`} order by i.id`,
    work(tx, ctx, tx`w.kind in ('question', 'idea') and w.level = 'managers' and w.status = 'open' and w.parent_id is null`),
  ]);
  return { review, changes, overdue, stale, questions };
}

/** Marks the documents a launch or task points to, for showing their names. */
export const named = (tx: Tx, ids: string[]) => ids.length ? tx<{ id: string; slug: string; kind: Kind; title: string; status: Status }[]>`select id, slug, kind, title, status from hq_items where id = any(${ids}::uuid[])` : Promise.resolve([]);

export const seen = (tx: Tx, ctx: AppContext, id: string) => tx`insert into hq_shelf (profile_id, item_id, viewed_at, views) values (${ctx.userId}, ${id}, now(), 1) on conflict (profile_id, item_id) do update set viewed_at = now(), views = hq_shelf.views + 1`;
