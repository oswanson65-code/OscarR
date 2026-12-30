import "server-only";
/**
 * Keeps this app's copy of Flyra's records current. Flyra lists have no "changed since" filter (conversations do), so
 * each refresh reads the lists again and writes only what differs. Every step is safe to repeat.
 */
import { withSystem, type Tx } from "@/lib/db";
import { nextNumber } from "@/lib/backoffice/flow";
import { newChecklist } from "@/lib/backoffice/types";
import { loadCompany } from "@/lib/company/load";
import { flyraFor, FlyraError, type FlyraClient } from "@/lib/flyra/client";
import { dollars, estimateStatus, invoiceMoney, invoiceState, jobKind, jobStatus, person, rawId, stageName, text, time, UnknownForm, type Who } from "@/lib/flyra/map";
import { guessSteadyStage, normalizePhone, STEADY_STAGES } from "@/lib/ghl/mappers";
import { logActivity } from "@/lib/integrations/status";
import { enqueue, enqueueRecompute } from "@/lib/jobs/queue";
import { noteKeyword } from "@/lib/own/inbound";

type Any = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
type Loc = { id: string; organization_id: string; timezone: string };
type Page = { data?: Any; total?: number };

export const PARTS = ["employees", "customers", "leads", "jobs", "estimates", "invoices", "conversations"] as const;
export type Part = (typeof PARTS)[number];
export const PART_NAMES: Record<Part, string> = { employees: "Team", customers: "Customers", leads: "Leads", jobs: "Jobs", estimates: "Estimates", invoices: "Invoices", conversations: "Text conversations" };
/** Flyra gives invoices 50 at a time and the other lists 200. */
const size = (part: Part) => (part === "invoices" ? 50 : 200);
const PAGES_PER_RUN = 5;

/** Carried from step to step of one refresh. */
export type Progress = { part: Part; offset: number; startedAt: string; calls: number; ok: Part[]; since: string | null };

/** Invoices have no plain list address, only the "list invoices" action. */
const listPart = (c: FlyraClient, part: Exclude<Part, "conversations">, limit: number, offset: number, live = false) => part === "invoices"
  ? c.request<Page>("POST", "/actions/flyra_list_invoices", { body: { limit, offset }, live })
  : c.request<Page>("GET", `/${part}`, { query: { limit, offset }, live });

/** Lists come as `data: [...]`, or for texts as `data: { items | messages: [...] }`. Anything else is a problem worth stopping for. */
function rows(p: Page): Any[] {
  const list = Array.isArray(p?.data) ? p.data : p?.data?.items ?? p?.data?.messages ?? p?.data?.invoices;
  if (!Array.isArray(list)) throw new UnknownForm("Flyra sent a list in a form this app doesn't know.");
  return list.filter((r) => r?.id);
}

/** Asks for one record of each kind to see what the key may read. */
export async function testKey(client: FlyraClient): Promise<{ ok: Part[]; error: string | null }> {
  const ok: Part[] = [];
  let error: string | null = null;
  for (const part of PARTS) {
    try { await (part === "conversations" ? client.request("GET", "/conversations", { query: { limit: 1 }, live: true }) : listPart(client, part, 1, 0, true)); ok.push(part); }
    catch (e) {
      if (!(e instanceof FlyraError)) throw e;
      error = e.message;
      if (e.status !== 403) return { ok, error }; // a wrong key or no answer: the rest would only repeat it
    }
  }
  return { ok, error };
}

/** Starts a refresh if one is due, or right away when forced. The slot is held while it runs. */
export async function startSync(locationId: string, force = false): Promise<boolean> {
  const [c] = await withSystem((tx) => tx<{ last_success_at: Date | null; scopes: string[] }[]>`
    update integration_connections set next_sync_at = now() + interval '15 minutes'
    where location_id = ${locationId} and provider = 'flyra' and status in ('connected', 'error') and (${force} or next_sync_at is null or next_sync_at <= now()) returning last_success_at, scopes`);
  if (!c) return false;
  // A little overlap, so a text that arrived during the last refresh is never missed.
  const since = c.last_success_at && c.scopes.includes("conversations") ? new Date(c.last_success_at.getTime() - 30 * 60_000).toISOString() : null;
  await enqueue("flyra.sync", { part: PARTS[0], offset: 0, startedAt: new Date().toISOString(), calls: 0, ok: [], since }, { locationId });
  return true;
}

export async function runSync(locationId: string, p: Progress) {
  const { client, connectionId } = await flyraFor(locationId);
  const [l] = await withSystem((tx) => tx<Loc[]>`select id, organization_id, timezone from locations where id = ${locationId}`);
  const started = new Date(p.startedAt), done = [...p.ok];
  const [run] = await withSystem((tx) => tx<{ id: number }[]>`insert into sync_runs (connection_id, kind, entity) values (${connectionId}, 'refresh', ${PART_NAMES[p.part]}) returning id`);
  let more: number | null = null, count = 0, problem: string | null = null;
  try {
    const r = p.part === "conversations" ? { n: await conversations(client, l, p.since), next: null, note: null } : await pages(client, l, p.part, p.offset, started);
    count = r.n; more = r.next; problem = r.note;
    if (more === null) done.push(p.part);
  } catch (e) {
    // One area the key may not read must not stop the others.
    // Nor may invoices, whose exact form Flyra doesn't publish.
    if (!(e instanceof FlyraError && e.status === 403) && !(p.part === "invoices" && (e instanceof UnknownForm || (e instanceof FlyraError && !e.retryable && e.status !== 401)))) {
      await finish(run.id, count, e instanceof Error ? e.message : String(e));
      throw e;
    }
    problem = (e as Error).message;
  }
  await finish(run.id, count, problem);
  const calls = p.calls + client.calls;
  const next = more !== null ? { part: p.part, offset: more } : PARTS[PARTS.indexOf(p.part) + 1] ? { part: PARTS[PARTS.indexOf(p.part) + 1], offset: 0 } : null;
  if (next) return void (await enqueue("flyra.sync", { ...p, ...next, calls, ok: done }, { locationId }));
  await withSystem(async (tx) => {
    // Flyra allows 5,000 calls a day. Waiting 30 seconds per call used keeps refreshes under 2,900 and leaves the rest for people.
    const [c] = await tx<{ first: boolean }[]>`update integration_connections set status = 'connected', scopes = ${done}, last_sync_at = now(), last_success_at = ${started}, last_error = null,
      next_sync_at = now() + make_interval(secs => ${Math.max(300, calls * 30)}) where id = ${connectionId} returning ${p.since === null} as first`;
    if (c?.first) await tx`insert into integration_activity (connection_id, level, message) values (${connectionId}, 'info', 'First import finished')`;
  });
  await enqueueRecompute(locationId);
}

const finish = (id: number, n: number, error: string | null) => withSystem((tx) => tx`update sync_runs set finished_at = now(), records_upserted = ${n}, errors = ${error ? 1 : 0}, error = ${error} where id = ${id}`);

/** Called when a refresh gives up for good. The next one is tried in half an hour. */
export async function syncFailed(locationId: string, message: string) {
  const [c] = await withSystem((tx) => tx<{ id: string }[]>`update integration_connections set status = case when status = 'connected' then 'error' else status end, last_error = ${message}, last_error_at = now(), next_sync_at = now() + interval '30 minutes'
    where location_id = ${locationId} and provider = 'flyra' and status in ('connected', 'error') returning id`);
  if (c) await logActivity(c.id, "error", message);
}

async function pages(client: FlyraClient, l: Loc, part: Exclude<Part, "conversations">, from: number, started: Date): Promise<{ n: number; next: number | null; note: string | null }> {
  let offset = from, n = 0;
  for (let i = 0; i < PAGES_PER_RUN; i++) {
    const fetched = new Date();
    const res = await listPart(client, part, size(part), offset);
    const list = rows(res);
    if (part === "invoices") list.forEach(invoiceMoney); // all readable, or none is stored
    await withSystem(async (tx) => {
      await lock(tx, l.id);
      const ctx = { tx, l, fetched, template: part === "jobs" ? (await loadCompany(tx, l.id)).template : null };
      for (const r of list) if (await STORE[part](ctx, r)) n++;
      if (part === "jobs" && list.length) await tx`update work_orders set flyra_seen_at = ${fetched} where location_id = ${l.id} and flyra_id = any(${list.map((r) => String(r.id))})`;
      if (part === "invoices" && list.length) await tx`update invoices set flyra_seen_at = ${fetched} where location_id = ${l.id} and flyra_id = any(${list.map((r) => rawId(r.id)!)})`;
    });
    offset += list.length;
    const last = list.length === 0 || (typeof res.total === "number" ? offset >= res.total : list.length < size(part));
    if (last) {
      if (part === "jobs") n += await goneJobs(client, l, started);
      if (part === "invoices") { n += await goneInvoices(l, started); return { n, next: null, note: await checkOwed(client, l) }; }
      return { n, next: null, note: null };
    }
  }
  return { n, next: offset, note: null };
}

/** One writer per location, so two refreshes can't both add the same person. */
const lock = (tx: Tx, locationId: string) => tx`select pg_advisory_xact_lock(hashtextextended(${"flyra:" + locationId}, 0))`;

type Ctx = { tx: Tx; l: Loc; fetched: Date; template: Awaited<ReturnType<typeof loadCompany>>["template"] | null };
const STORE: Record<Exclude<Part, "conversations">, (c: Ctx, r: Any) => Promise<boolean>> = {
  async employees({ tx, l }, r) {
    const name = [text(r.first_name, 80), text(r.last_name, 80)].filter(Boolean).join(" ") || null;
    const email = text(r.email, 200)?.toLowerCase() ?? null, active = r.is_active !== false, id = String(r.id);
    const [known] = await tx<{ id: string }[]>`select id from ghl_users where location_id = ${l.id} and (flyra_id = ${id} or (flyra_id is null and ${email}::text is not null and email = ${email}))
      order by (flyra_id = ${id}) desc nulls last limit 1`;
    if (!known) {
      if (!active) return false;
      await tx`insert into ghl_users (location_id, ghl_id, flyra_id, name, email, raw, profile_id) values (${l.id}, ${"flyra_" + id}, ${id}, ${name}, ${email}, ${tx.json({ role: text(r.role, 80) })}, (select id from profiles where email = ${email}))`;
      return true;
    }
    // Someone also on GoHighLevel's list keeps that name; Flyra decides for people it brought in.
    return (await tx`update ghl_users u set flyra_id = ${id}, name = case when ghl_id like 'flyra_%' then coalesce(${name}, name) else coalesce(name, ${name}) end,
        email = coalesce(email, ${email}), active = case when ghl_id like 'flyra_%' then ${active} else active end, profile_id = coalesce(profile_id, (select p.id from profiles p where p.email = ${email}))
      where id = ${known.id} and (flyra_id is distinct from ${id} or (ghl_id like 'flyra_%' and (name is distinct from coalesce(${name}, name) or active is distinct from ${active}))
        or (email is null and ${email}::text is not null) or (profile_id is null and exists (select 1 from profiles p where p.email = ${email}))) returning id`).length > 0;
  },
  async customers({ tx, l }, r) {
    return (await saveContact(tx, l, person(r), { customer: String(r.id) }, { created: time(r.created_at, l.timezone), lifecycle: "customer", source: "Flyra" })).changed;
  },
  async leads({ tx, l, fetched }, r) {
    const tz = l.timezone;
    const customer = rawId(r.converted_customer_id);
    const c = await saveContact(tx, l, person(r), { lead: String(r.id), customer: customer ?? undefined }, {
      created: time(r.created_at, tz), lifecycle: "lead", source: text(r.source, 80) ?? "Flyra", contacted: time(r.last_outbound_at, tz),
    });
    return (await saveDeal(tx, l, r, c.id, fetched)) || c.changed;
  },
  async jobs({ tx, l, fetched, template }, r) {
    const start = time(r.scheduled_start, l.timezone);
    let end = time(r.scheduled_end, l.timezone);
    // The calendar needs a length. Without one from Flyra it shows an hour, as it does for visits made here.
    if (start && (!end || end <= start)) end = new Date(start.getTime() + 3600_000);
    const status = jobStatus(r.status, start), id = String(r.id);
    const ids = Array.isArray(r.dispatched_employee_ids) ? r.dispatched_employee_ids.map(String) : [];
    const team = new Map((await tx<{ flyra_id: string; ghl_id: string }[]>`select flyra_id, ghl_id from ghl_users where location_id = ${l.id} and flyra_id = any(${[...ids, ...(r.salesperson_ids ?? []).map(String)]})`).map((u) => [u.flyra_id, u.ghl_id]));
    const crew = ids.map((x: string) => team.get(x)).filter(Boolean) as string[];
    const [contact] = r.customer_id ? await tx<{ id: string; address: string | null }[]>`select id, nullif(concat_ws(', ', address1, city, state, postal_code), '') as address from contacts where location_id = ${l.id} and flyra_customer_id = ${rawId(r.customer_id)}` : [];
    const title = text(r.title, 160) ?? text(r.service, 160) ?? "Job";
    const v = {
      title, status, starts_at: start, ends_at: start ? end : null, crew, description: text(r.description) ?? "", notes: text(r.notes) ?? "", total: dollars(r.amount_cents),
      assigned_ghl_user_id: crew[0] ?? null, salesperson_ghl_user_id: team.get(String(r.salesperson_ids?.[0])) ?? null,
      completed_at: status === "completed" ? time(r.completed_at, l.timezone) ?? time(r.scheduled_end, l.timezone) ?? fetched : null,
    };
    const address = text(typeof r.address === "string" ? r.address : null, 300) ?? contact?.address ?? null;
    const [old] = await tx<{ id: string; stale: boolean }[]>`select id, coalesce(flyra_pushed_at > ${fetched}, false) as stale from work_orders where location_id = ${l.id} and flyra_id = ${id}`;
    if (old?.stale) return false; // changed from here after this list was read
    if (!old) {
      if (status === "cancelled") return false;
      const kind = jobKind(`${title} ${r.service ?? ""}`);
      await tx`insert into work_orders ${tx({ ...v, location_id: l.id, flyra_id: id, number: await nextNumber(tx, l.id, "job"), kind, contact_id: contact?.id ?? null, address, checklist: tx.json(newChecklist(kind, template!)), created_at: time(r.created_at, l.timezone) ?? new Date() })}`;
      return true;
    }
    return (await tx`update work_orders w set title = ${v.title}, status = ${v.status}, starts_at = ${v.starts_at}, ends_at = ${v.ends_at}, crew = ${crew}, description = ${v.description}, notes = ${v.notes}, total = ${v.total},
        lines = case when total = ${v.total}::numeric then lines else '[]' end, discount = case when total = ${v.total}::numeric then discount else 0 end,
        assigned_ghl_user_id = ${v.assigned_ghl_user_id}, salesperson_ghl_user_id = ${v.salesperson_ghl_user_id}, contact_id = coalesce(${contact?.id ?? null}, contact_id), address = coalesce(${address}, address),
        completed_at = case when ${status} = 'completed' then coalesce(completed_at, ${v.completed_at}) end
      where id = ${old.id} and (title, status, starts_at, ends_at, crew, description, notes, total, assigned_ghl_user_id, salesperson_ghl_user_id, contact_id, address) is distinct from
        (${v.title}, ${v.status}, ${v.starts_at}::timestamptz, ${v.ends_at}::timestamptz, ${crew}::text[], ${v.description}, ${v.notes}, ${v.total}::numeric, ${v.assigned_ghl_user_id}, ${v.salesperson_ghl_user_id}, coalesce(${contact?.id ?? null}::uuid, contact_id), coalesce(${address}, address))
      returning id`).length > 0;
  },
  async estimates({ tx, l }, r) {
    const status = estimateStatus(r.status), id = String(r.id), total = dollars(r.total_cents), title = text(r.subject, 160) ?? "Estimate";
    const expires = text(r.valid_until, 40)?.slice(0, 10) ?? null, day = expires && /^\d{4}-\d{2}-\d{2}$/.test(expires) ? expires : null;
    const [contact] = r.customer_id ? await tx<{ id: string }[]>`select id from contacts where location_id = ${l.id} and flyra_customer_id = ${rawId(r.customer_id)}` : [];
    const [old] = await tx<{ id: string }[]>`select id from estimates where location_id = ${l.id} and flyra_id = ${id}`;
    if (!old) {
      // Flyra's list has the total but not the lines, so none are shown.
      await tx`insert into estimates (location_id, number, flyra_id, contact_id, title, options, total, status, expires_on, created_at)
        values (${l.id}, ${await nextNumber(tx, l.id, "estimate")}, ${id}, ${contact?.id ?? null}, ${title}, '[]', ${total}, ${status}, ${day}, ${time(r.created_at, l.timezone) ?? new Date()})`;
      return true;
    }
    return (await tx`update estimates set title = ${title}, total = ${total}, status = ${status}, expires_on = ${day}, contact_id = coalesce(${contact?.id ?? null}, contact_id)
      where id = ${old.id} and (title, total, status, expires_on, contact_id) is distinct from (${title}, ${total}::numeric, ${status}, ${day}::date, coalesce(${contact?.id ?? null}::uuid, contact_id)) returning id`).length > 0;
  },
  async invoices({ tx, l, fetched }, r) {
    const id = rawId(r.id)!, m = invoiceMoney(r), title = text(r.subject ?? r.title, 160) ?? "Invoice";
    // Flyra: an invoice whose job was cancelled is not owed.
    const status = invoiceState(r.status) === "sent" && /^cancell?ed$/.test(String(r.job_status)) ? "void" : invoiceState(r.status);
    const due = text(r.due_date, 40)?.slice(0, 10) ?? null, day = due && /^\d{4}-\d{2}-\d{2}$/.test(due) ? due : null;
    const sent = time(r.sent_at, l.timezone), paid = time(r.paid_at, l.timezone);
    const [contact] = r.customer_id ? await tx<{ id: string }[]>`select id from contacts where location_id = ${l.id} and flyra_customer_id = ${rawId(r.customer_id)}` : [];
    const [work] = r.job_id ? await tx<{ id: string }[]>`select id from work_orders where location_id = ${l.id} and flyra_id = ${rawId(r.job_id)}` : [];
    const c = contact?.id ?? null, w = work?.id ?? null;
    const [old] = await tx<{ id: string; stale: boolean }[]>`select id, coalesce(flyra_pushed_at > ${fetched}, false) as stale from invoices where location_id = ${l.id} and flyra_id = ${id}`;
    if (old?.stale) return false;
    if (!old) {
      await tx`insert into invoices (location_id, number, flyra_id, contact_id, work_order_id, title, lines, total, amount_paid, status, due_on, sent_at, paid_at, created_at)
        values (${l.id}, ${await nextNumber(tx, l.id, "invoice")}, ${id}, ${c}, ${w}, ${title}, '[]', ${m.total}, ${m.paid}, ${status}, ${day}, ${sent}, ${paid}, ${time(r.created_at, l.timezone) ?? new Date()})`;
      return true;
    }
    return (await tx`update invoices set title = ${title}, total = ${m.total}, amount_paid = ${m.paid}, status = ${status}, due_on = ${day}, sent_at = ${sent}, paid_at = coalesce(${paid}, paid_at), contact_id = coalesce(${c}, contact_id), work_order_id = coalesce(${w}, work_order_id)
      where id = ${old.id} and (title, total, amount_paid, status, due_on, sent_at, contact_id, work_order_id) is distinct from (${title}, ${m.total}::numeric, ${m.paid}::numeric, ${status}, ${day}::date, ${sent}::timestamptz, coalesce(${c}::uuid, contact_id), coalesce(${w}::uuid, work_order_id)) returning id`).length > 0;
  },
};

/** Invoices that dropped out of a list that was read to its end. Should one come back, the next refresh restores it. */
const goneInvoices = (l: Loc, started: Date) => withSystem(async (tx) => (await tx`update invoices set status = 'void' where location_id = ${l.id} and flyra_id is not null and status <> 'void' and flyra_seen_at < ${started}
  and exists (select 1 from invoices x where x.location_id = ${l.id} and x.flyra_seen_at >= ${started}) returning id`).length);

/** Flyra gives its own total of what is owed. If ours differs, that is said on the Flyra card instead of passing for the truth. */
async function checkOwed(client: FlyraClient, l: Loc): Promise<string | null> {
  const r = await client.request<Page>("POST", "/actions/flyra_list_invoices", { body: { status: "unpaid", limit: 1, offset: 0 } });
  const theirs = r.data?.outstanding?.total_cents;
  if (typeof theirs !== "number") return null;
  const [{ cents }] = await withSystem((tx) => tx<{ cents: number }[]>`select coalesce(sum(round((total - amount_paid) * 100)), 0)::float as cents from invoices where location_id = ${l.id} and flyra_id is not null and status = 'sent'`);
  const usd = (c: number) => (c / 100).toLocaleString("en-US", { style: "currency", currency: "USD" });
  return cents === theirs ? null : `Flyra counts ${usd(theirs)} as owed and this app counts ${usd(cents)}. Invoices for cancelled jobs are left out here. If that doesn't explain it, go by Flyra.`;
}

type Ids = { customer?: string; lead?: string };
type About = { created: Date | null; lifecycle: "lead" | "customer"; source: string; contacted?: Date | null };

/**
 * Finds the person by Flyra id, then by phone or email, so someone already here is linked instead of added twice.
 * GoHighLevel stays in charge of the people it brought in; Flyra only fills their empty fields.
 */
async function saveContact(tx: Tx, l: Loc, w: Who, ids: Ids, a: About): Promise<{ id: string; changed: boolean }> {
  const phone = normalizePhone(w.phone), customer = ids.customer ?? null, lead = ids.lead ?? null;
  const [known] = await tx<{ id: string }[]>`select id from contacts where location_id = ${l.id} and (
      (${customer}::text is not null and flyra_customer_id = ${customer}) or (${lead}::text is not null and flyra_lead_id = ${lead})
      or (lifecycle <> 'archived' and (${customer}::text is null or flyra_customer_id is null) and ((${phone}::text is not null and phone = ${phone}) or (${w.email}::text is not null and email = ${w.email}))))
    order by (flyra_customer_id = ${customer}) desc nulls last, (flyra_lead_id = ${lead}) desc nulls last, (phone = ${phone}) desc nulls last, created_at limit 1`;
  if (!known) {
    const [c] = await tx<{ id: string }[]>`insert into contacts (organization_id, location_id, flyra_customer_id, flyra_lead_id, first_name, last_name, email, phone, address1, city, state, postal_code, source, lifecycle, lifecycle_source, first_contacted_at, ghl_created_at, sync_state)
      values (${l.organization_id}, ${l.id}, ${customer}, ${lead}, ${w.first}, ${w.last}, ${w.email}, ${phone}, ${w.address}, ${w.city}, ${w.state}, ${w.zip}, ${a.source}, ${a.lifecycle}, 'auto', ${a.contacted ?? null}, ${a.created ?? new Date()}, 'local_only') returning id`;
    return { id: c.id, changed: true };
  }
  // Two people here can match one person in Flyra. The id stays with whoever has it.
  const free = async (col: "flyra_customer_id" | "flyra_lead_id", v: string | null) => v && !(await tx`select 1 from contacts where location_id = ${l.id} and ${tx(col)} = ${v} and id <> ${known.id}`).length ? v : null;
  const cust = await free("flyra_customer_id", customer), ld = await free("flyra_lead_id", lead);
  const changed = await tx`with n as (select id,
      case when ghl_id is null then coalesce(${w.first}, first_name) else coalesce(first_name, ${w.first}) end as f, case when ghl_id is null then coalesce(${w.last}, last_name) else coalesce(last_name, ${w.last}) end as la,
      case when ghl_id is null then coalesce(${w.email}::citext, email) else coalesce(email, ${w.email}::citext) end as e, case when ghl_id is null then coalesce(${phone}, phone) else coalesce(phone, ${phone}) end as p,
      case when ghl_id is null then coalesce(${w.address}, address1) else coalesce(address1, ${w.address}) end as ad, case when ghl_id is null then coalesce(${w.city}, city) else coalesce(city, ${w.city}) end as ci,
      case when ghl_id is null then coalesce(${w.state}, state) else coalesce(state, ${w.state}) end as st, case when ghl_id is null then coalesce(${w.zip}, postal_code) else coalesce(postal_code, ${w.zip}) end as z,
      coalesce(flyra_customer_id, ${cust}) as fc, coalesce(flyra_lead_id, ${ld}) as fl, coalesce(first_contacted_at, ${a.contacted ?? null}::timestamptz) as fca
      from contacts where id = ${known.id})
    update contacts c set first_name = f, last_name = la, email = e, phone = p, address1 = ad, city = ci, state = st, postal_code = z, flyra_customer_id = fc, flyra_lead_id = fl, first_contacted_at = fca
    from n where c.id = n.id and (c.first_name, c.last_name, c.email, c.phone, c.address1, c.city, c.state, c.postal_code, c.flyra_customer_id, c.flyra_lead_id, c.first_contacted_at) is distinct from (f, la, e, p, ad, ci, st, z, fc, fl, fca) returning c.id`;
  return { id: known.id, changed: changed.length > 0 };
}

/** Flyra's pipeline is mirrored under its own name. A deal that already exists elsewhere here is linked, not repeated. */
async function saveDeal(tx: Tx, l: Loc, r: Any, contactId: string, fetched: Date): Promise<boolean> {
  const id = String(r.id), status = ({ won: "won", lost: "lost" } as Record<string, string>)[String(r.status)] ?? "open";
  const [old] = await tx<{ id: string; mine: boolean; stale: boolean; stage_id: string | null; status: string }[]>`select o.id, o.stage_id, o.status, coalesce(p.ghl_id like 'flyra:%', false) as mine,
      (o.sync_state = 'pending_push' or coalesce(o.flyra_pushed_at > ${fetched}, false)) as stale
    from opportunities o left join pipelines p on p.id = o.pipeline_id where o.location_id = ${l.id} and o.flyra_id = ${id}`;
  if (old && (!old.mine || old.stale)) return false;
  if (!old) {
    const linked = await tx`update opportunities set flyra_id = ${id} where id = (select id from opportunities where location_id = ${l.id} and contact_id = ${contactId} and flyra_id is null and status = ${status} order by created_at desc limit 1) returning id`;
    if (linked.length) return true;
  }
  const { pipelineId, stageId } = await stageFor(tx, l.id, text(r.pipeline_id, 64) ?? "main", text(r.stage, 80));
  const value = dollars(r.value_cents), updated = time(r.updated_at, l.timezone) ?? new Date();
  const [owner] = r.owner_user_id ? await tx<{ ghl_id: string }[]>`select ghl_id from ghl_users where location_id = ${l.id} and flyra_id = ${String(r.owner_user_id)}` : [];
  if (old) {
    const moved = old.stage_id !== stageId || old.status !== status;
    const [u] = await tx`update opportunities set stage_id = ${stageId}, pipeline_id = ${pipelineId}, status = ${status}, monetary_value = ${value}, assigned_ghl_user_id = coalesce(${owner?.ghl_id ?? null}, assigned_ghl_user_id),
        stage_entered_at = case when ${moved} then ${updated} else stage_entered_at end, won_at = case when ${status} = 'won' then coalesce(won_at, ${updated}) end
      where id = ${old.id} and (stage_id, status, monetary_value, assigned_ghl_user_id) is distinct from (${stageId}::uuid, ${status}, ${value}::numeric, coalesce(${owner?.ghl_id ?? null}, assigned_ghl_user_id)) returning id`;
    if (moved) await tx`insert into opportunity_stage_history (opportunity_id, location_id, from_stage_id, to_stage_id, from_status, to_status, source) values (${old.id}, ${l.id}, ${old.stage_id}, ${stageId}, ${old.status}, ${status}, 'flyra')`;
    return !!u;
  }
  const created = time(r.created_at, l.timezone) ?? new Date();
  const [o] = await tx<{ id: string }[]>`insert into opportunities (organization_id, location_id, flyra_id, contact_id, pipeline_id, stage_id, name, status, monetary_value, assigned_ghl_user_id, source, stage_entered_at, won_at, ghl_created_at, sync_state)
    select organization_id, location_id, ${id}, id, ${pipelineId}, ${stageId}, coalesce(full_name, phone, email::text, 'Lead'), ${status}, ${value}, ${owner?.ghl_id ?? null}, ${text(r.source, 80)}, ${updated}, ${status === "won" ? updated : null}, ${created}, 'synced'
    from contacts where id = ${contactId} returning id`;
  await tx`insert into opportunity_stage_history (opportunity_id, location_id, to_stage_id, to_status, source, changed_at) values (${o.id}, ${l.id}, ${stageId}, ${status}, 'flyra', ${created})`;
  return true;
}

async function stageFor(tx: Tx, locationId: string, pipeline: string, slug: string | null) {
  const key = `flyra:${pipeline}`;
  const [p] = await tx<{ id: string }[]>`insert into pipelines (location_id, ghl_id, name, is_default) values (${locationId}, ${key}, 'Flyra', not exists (select 1 from pipelines where location_id = ${locationId} and is_default))
    on conflict (location_id, ghl_id) do update set name = pipelines.name returning id`;
  if (!slug) return { pipelineId: p.id, stageId: null };
  const name = stageName(slug), steady = guessSteadyStage(name);
  // Flyra sends a stage's code but not its place, so stages sit in the usual order of a sale.
  const rank = STEADY_STAGES.findIndex(([s]) => s === steady);
  const [s] = await tx<{ id: string }[]>`insert into pipeline_stages (pipeline_id, location_id, ghl_id, name, position, steady_stage) values (${p.id}, ${locationId}, ${slug}, ${name}, ${rank < 0 ? 50 : rank}, ${steady})
    on conflict (pipeline_id, ghl_id) do update set name = pipeline_stages.name returning id`;
  return { pipelineId: p.id, stageId: s.id };
}

/** Jobs that dropped out of Flyra's list. Each is looked up before it is cancelled here, so a short list never clears the calendar. */
async function goneJobs(client: FlyraClient, l: Loc, started: Date): Promise<number> {
  const open = await withSystem((tx) => tx<{ id: string; flyra_id: string }[]>`select id, flyra_id from work_orders where location_id = ${l.id} and flyra_id is not null and flyra_seen_at < ${started}
    and status not in ('completed', 'cancelled') order by flyra_seen_at limit 10`);
  let n = 0;
  for (const j of open) {
    const [, gone] = await client.request("GET", `/jobs/${encodeURIComponent(j.flyra_id)}`).then(() => [true, false], (e) => { if (e instanceof FlyraError && e.status === 404) return [false, true]; throw e; });
    await withSystem((tx) => gone ? tx`update work_orders set status = 'cancelled' where id = ${j.id}` : tx`update work_orders set flyra_seen_at = now() where id = ${j.id}`);
    if (gone) n++;
  }
  return n;
}

const CHANNELS: Record<string, string> = { sms: "sms", mms: "sms", text: "sms", email: "email", call: "call", phone: "call" };

/** New texts since the last refresh. A person writing in for the first time becomes a contact, as with any other number. */
async function conversations(client: FlyraClient, l: Loc, since: string | null): Promise<number> {
  const threads: Any[] = [];
  for (let offset = 0, page = 0; page < 4; page++) {
    const res = await client.request<Page>("GET", "/conversations", { query: { limit: 50, offset, updated_since: since ?? undefined } });
    threads.push(...rows(res));
    if (typeof res.data?.next_offset !== "number") break;
    offset = res.data.next_offset;
  }
  let n = 0;
  for (const c of threads) {
    const id = String(c.id), last = time(c.last_message_at, l.timezone);
    const [have] = await withSystem((tx) => tx<{ at: Date | null }[]>`select max(m.sent_at) as at from conversations v join messages m on m.conversation_id = v.id and m.provider = 'flyra' where v.location_id = ${l.id} and v.flyra_id = ${id}`);
    if (have?.at && last && have.at >= last) continue;
    const list = rows(await client.request<Page>("GET", `/conversations/${encodeURIComponent(id)}/messages`, { query: { limit: 50, after: have?.at ? new Date(have.at.getTime() - 120_000).toISOString() : undefined } }))
      .map((m): Any => ({ ...m, at: time(m.sent_at, l.timezone) })).filter((m) => m.at).sort((a, b) => a.at!.getTime() - b.at!.getTime());
    if (!list.length) continue;
    await withSystem(async (tx) => {
      await lock(tx, l.id);
      const [known] = await tx<{ contact_id: string }[]>`select contact_id from conversations where location_id = ${l.id} and flyra_id = ${id} and contact_id is not null`;
      const [cust] = known ? [] : await tx<{ id: string }[]>`select id from contacts where location_id = ${l.id} and flyra_customer_id = ${rawId(c.customer_id)}`;
      const contactId = known?.contact_id ?? cust?.id ?? (await saveContact(tx, l, person(c), {}, { created: list[0].at, lifecycle: "lead", source: "Text message" })).id;
      const [conv] = await tx<{ id: string }[]>`update conversations set flyra_id = coalesce(flyra_id, ${id}) where id = (select id from conversations where location_id = ${l.id} and contact_id = ${contactId} order by (flyra_id = ${id}) desc nulls last, last_message_at desc nulls last limit 1) returning id`;
      const convId = conv?.id ?? (await tx<{ id: string }[]>`insert into conversations (location_id, contact_id, flyra_id) values (${l.id}, ${contactId}, ${id}) returning id`)[0].id;
      let fresh = 0;
      for (const m of list) if (await saveMessage(tx, l.id, convId, contactId, m, m.at!)) fresh++;
      if (!fresh) return;
      n += fresh;
      const end = list[list.length - 1], needs = c.needs_reply === true;
      await tx`update conversations set last_message_at = ${end.at}, last_message_preview = left(${text(end.body) ?? ""}, 200), last_message_direction = ${end.direction === "inbound" ? "inbound" : "outbound"},
        unread_count = case when ${needs} then greatest(unread_count, 1) else 0 end, status = case when ${needs} then 'open' else status end where id = ${convId} and (last_message_at is null or last_message_at <= ${end.at})`;
      const out = list.find((m) => m.direction !== "inbound");
      if (out) await tx`update contacts set first_contacted_at = least(coalesce(first_contacted_at, ${out.at}), ${out.at}) where id = ${contactId}`;
    });
  }
  return n;
}

async function saveMessage(tx: Tx, locationId: string, convId: string, contactId: string, m: Any, at: Date): Promise<boolean> {
  const id = String(m.id), inbound = m.direction === "inbound", body = text(m.body, 10_000), channel = CHANNELS[String(m.channel ?? "sms").toLowerCase()] ?? "sms";
  const status = text(m.status, 40) ?? (inbound ? "received" : "sent");
  if (!inbound) {
    // Sent from here: this is Flyra's copy of the same text.
    const own = await tx`update messages set provider = 'flyra', provider_id = ${id}, status = ${status}, sent_at = ${at} where id = (select id from messages where location_id = ${locationId} and contact_id = ${contactId} and direction = 'outbound'
        and (provider_id is null or provider_id not like 'msg_%') and ghl_id is null and status in ('sending', 'sent', 'unconfirmed') and provider = 'flyra' and trim(body) = ${body ?? ""} and abs(extract(epoch from (sent_at - ${at}::timestamptz))) < 900 limit 1)
      and not exists (select 1 from messages where provider = 'flyra' and provider_id = ${id}) returning id`;
    if (own.length) return true;
  }
  const [row] = await tx<{ fresh: boolean }[]>`insert into messages (location_id, conversation_id, contact_id, channel, direction, body, subject, status, sent_at, provider, provider_id)
    values (${locationId}, ${convId}, ${contactId}, ${channel}, ${inbound ? "inbound" : "outbound"}, ${body}, ${text(m.subject, 300)}, ${status}, ${at}, 'flyra', ${id})
    on conflict (provider, provider_id) where provider_id is not null do update set status = excluded.status returning (xmax = 0) as fresh`;
  if (row.fresh && inbound && channel === "sms" && body) await noteKeyword(tx, contactId, body);
  return row.fresh;
}
