import "server-only";
import { withSystem, type Tx } from "@/lib/db";
import { ghlFor, GhlApiError, GhlClient, UnconfirmedError } from "@/lib/ghl/client";
import {
  guessSteadyStage, mainPipelineScore, mapAppointment, mapAttribution, mapContact, mapMessage, mapOpportunity, opportunityFieldsHash,
} from "@/lib/ghl/mappers";
import {
  contactIdFor, upsertAppointment, upsertContact, upsertMessage, upsertOpportunity, type Loc,
} from "@/lib/ghl/store";
import { enqueue, enqueueRecompute } from "@/lib/jobs/queue";
import { sendText as sendFlyraText } from "@/lib/flyra/push";
import { sendDirect, SendError } from "@/lib/messaging/send";
import { optOut } from "@/lib/own/contacts";
import { ownsPipeline } from "@/lib/own/pipeline";
import { loadChannels } from "@/lib/own/settings";
import { inQuietHours, nextSendTime } from "@/lib/followup/compliance";
import { markConnection, markSyncSuccess, logActivity } from "@/lib/integrations/status";

type Any = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

export const IMPORT_ORDER = ["users", "pipelines", "calendars", "contacts", "opportunities", "appointments", "conversations"] as const;
export type ImportEntity = (typeof IMPORT_ORDER)[number];

/** Max pages per job run, so one run stays well inside a serverless time limit; the rest continues in a follow-up job. */
const PAGES_PER_RUN = 15;

async function loc(locationId: string): Promise<Loc & { connection_id: string }> {
  const [l] = await withSystem((tx) => tx<(Loc & { connection_id: string })[]>`
    select l.id, l.organization_id, c.id as connection_id from locations l
    join integration_connections c on c.location_id = l.id and c.provider = 'gohighlevel'
    where l.id = ${locationId}`);
  if (!l) throw new Error("Location has no GoHighLevel connection");
  return l;
}

async function startRun(connectionId: string, kind: string, entity: string) {
  const [r] = await withSystem((tx) => tx<{ id: number }[]>`
    insert into sync_runs (connection_id, kind, entity) values (${connectionId}, ${kind}, ${entity}) returning id`);
  return r.id;
}
async function finishRun(id: number, upserted: number, error?: string) {
  await withSystem((tx) => tx`update sync_runs set finished_at = now(), records_upserted = records_upserted + ${upserted},
    errors = errors + ${error ? 1 : 0}, error = ${error ?? null} where id = ${id}`);
}

/** Fetches one contact by id and stores it. Used when a webhook or message references a contact we do not have yet. */
export async function fetchAndStoreContact(client: GhlClient, l: Loc, ghlContactId: string): Promise<string | null> {
  try {
    const res = await client.request<{ contact: Any }>("GET", `/contacts/${encodeURIComponent(ghlContactId)}`);
    if (!res?.contact) return null;
    return await withSystem((tx) => upsertContact(tx, l, mapContact(res.contact), mapAttribution(res.contact)));
  } catch (e) {
    // Deleted in GoHighLevel: nothing to store. Anything else is rethrown so the job retries instead of losing the lead.
    if (e instanceof GhlApiError && (e.status === 404 || (e.status === 400 && /not found/i.test(e.detail)))) return null;
    throw e;
  }
}

async function resolveContact(client: GhlClient, l: Loc, ghlContactId: string | null) {
  if (!ghlContactId) return null;
  const existing = await withSystem((tx) => contactIdFor(tx, l.id, ghlContactId));
  return existing ?? fetchAndStoreContact(client, l, ghlContactId);
}

function calendarKind(name: string) {
  const n = name.toLowerCase();
  if (/water test|test|consult|assessment/.test(n)) return "water_test";
  if (/install/.test(n)) return "installation";
  if (/service|maint|filter|salt/.test(n)) return "service";
  return "other";
}

/** One step of the initial import or a reconciliation. Returns a cursor when more pages remain. */
export async function importEntity(locationId: string, entity: ImportEntity, cursor: Any | null, mode: "initial" | "reconcile") {
  const l = await loc(locationId);
  const client = await ghlFor(locationId);
  const ghlLoc = client.ghlLocationId;
  const runId = await startRun(l.connection_id, mode, entity);
  let count = 0;
  let next: Any | null = null;
  // Deals kept in Steady CRM are not overwritten with GoHighLevel's copy.
  const own = await withSystem((tx) => ownsPipeline(tx, l.id));

  try {
    switch (entity) {
      case "users": {
        const res = await client.request<{ users: Any[] }>("GET", "/users/", { query: { locationId: ghlLoc } });
        await withSystem(async (tx) => {
          for (const u of res.users ?? []) {
            const name = u.name ?? [u.firstName, u.lastName].filter(Boolean).join(" ");
            await tx`insert into ghl_users (location_id, ghl_id, name, email, raw, profile_id)
              values (${l.id}, ${u.id}, ${name || null}, ${u.email ?? null}, ${tx.json(u)},
                (select id from profiles where email = ${u.email ?? ""}))
              on conflict (location_id, ghl_id) do update set name = excluded.name, email = excluded.email, raw = excluded.raw,
                profile_id = coalesce(ghl_users.profile_id, excluded.profile_id)`;
            count++;
          }
          await tx`update profiles p set ghl_user_id = g.ghl_id from ghl_users g
            where g.location_id = ${l.id} and g.profile_id = p.id and p.ghl_user_id is null`;
        });
        break;
      }
      case "pipelines": {
        if (own) break;
        const res = await client.request<{ pipelines: Any[] }>("GET", "/opportunities/pipelines", { query: { locationId: ghlLoc } });
        await withSystem(async (tx) => {
          for (const p of res.pipelines ?? []) {
            const [pl] = await tx<{ id: string }[]>`
              insert into pipelines (location_id, ghl_id, name, raw)
              values (${l.id}, ${p.id}, ${p.name}, ${tx.json(p)})
              on conflict (location_id, ghl_id) do update set name = excluded.name, raw = excluded.raw
              returning id`;
            for (const [j, s] of (p.stages ?? []).entries()) {
              await tx`insert into pipeline_stages (pipeline_id, location_id, ghl_id, name, position, steady_stage)
                values (${pl.id}, ${l.id}, ${s.id}, ${s.name}, ${s.position ?? j}, ${guessSteadyStage(s.name)})
                on conflict (pipeline_id, ghl_id) do update set name = excluded.name, position = excluded.position,
                  steady_stage = coalesce(pipeline_stages.steady_stage, excluded.steady_stage)`;
            }
            count++;
          }
          // The main pipeline is the one that covers the most of the sales process, until a person picks one in Settings.
          const [chosen] = await tx`select 1 from pipelines where location_id = ${l.id} and is_default and default_source = 'manual'`;
          const best = (res.pipelines ?? []).map((p) => ({ id: p.id, score: mainPipelineScore(p.name ?? "", (p.stages ?? []).map((s: Any) => String(s.name ?? ""))) }))
            .sort((a, b) => b.score - a.score)[0];
          if (!chosen && best) await tx`update pipelines set is_default = (ghl_id = ${best.id}) where location_id = ${l.id} and is_default <> (ghl_id = ${best.id})`;
        });
        break;
      }
      case "calendars": {
        const res = await client.request<{ calendars: Any[] }>("GET", "/calendars/", { query: { locationId: ghlLoc } });
        await withSystem(async (tx) => {
          for (const c of res.calendars ?? []) {
            await tx`insert into calendars (location_id, ghl_id, name, kind, raw)
              values (${l.id}, ${c.id}, ${c.name}, ${calendarKind(c.name ?? "")}, ${tx.json(c)})
              on conflict (location_id, ghl_id) do update set name = excluded.name, raw = excluded.raw`;
            count++;
          }
        });
        break;
      }
      case "contacts": {
        // Reconciliation walks newest-updated first and stops at records older than 48 hours.
        const cutoff = Date.now() - 48 * 3600_000;
        let searchAfter: unknown[] | undefined = (cursor?.searchAfter as unknown[] | undefined) ?? undefined;
        for (let page = 0; page < PAGES_PER_RUN; page++) {
          const body: Any = {
            locationId: ghlLoc,
            pageLimit: 100,
            sort: [{ field: mode === "reconcile" ? "dateUpdated" : "dateAdded", direction: mode === "reconcile" ? "desc" : "asc" }],
          };
          if (searchAfter) body.searchAfter = searchAfter;
          const res = await client.request<{ contacts: Any[] }>("POST", "/contacts/search", { body });
          const list = res.contacts ?? [];
          let stop = list.length < 100;
          await withSystem(async (tx) => {
            for (const c of list) {
              const row = mapContact(c);
              if (mode === "reconcile" && row.ghl_updated_at && row.ghl_updated_at.getTime() < cutoff) {
                stop = true;
                break;
              }
              await upsertContact(tx, l, row, mapAttribution(c));
              count++;
            }
          });
          searchAfter = list.at(-1)?.searchAfter;
          if (stop || !searchAfter) {
            searchAfter = undefined;
            break;
          }
        }
        if (searchAfter) next = { searchAfter };
        break;
      }
      case "opportunities": {
        if (own) break;
        let startAfter = cursor?.startAfter as string | undefined;
        let startAfterId = cursor?.startAfterId as string | undefined;
        for (let page = 0; page < PAGES_PER_RUN; page++) {
          const res = await client.request<{ opportunities: Any[]; meta?: Any }>("GET", "/opportunities/search", {
            // With Version 2021-07-28 this endpoint takes snake_case location_id (camelCase only from Version v3).
            query: { location_id: ghlLoc, limit: 100, status: "all", startAfter, startAfterId },
          });
          const list = res.opportunities ?? [];
          for (const o of list) {
            const row = mapOpportunity(o);
            const contactId = await resolveContact(client, l, row.ghl_contact_id);
            await withSystem((tx) => upsertOpportunity(tx, l, row, contactId));
            count++;
          }
          startAfter = res.meta?.startAfter ? String(res.meta.startAfter) : undefined;
          startAfterId = res.meta?.startAfterId ?? undefined;
          if (list.length < 100 || !startAfterId) {
            startAfterId = undefined;
            break;
          }
        }
        if (startAfterId) next = { startAfter, startAfterId };
        break;
      }
      case "appointments": {
        const from = Date.now() - 90 * 86400_000;
        const to = Date.now() + 90 * 86400_000;
        const cals = await withSystem((tx) => tx<{ ghl_id: string }[]>`select ghl_id from calendars where location_id = ${l.id} and ghl_id is not null`);
        for (const cal of cals) {
          const res = await client.request<{ events: Any[] }>("GET", "/calendars/events", {
            query: { locationId: ghlLoc, calendarId: cal.ghl_id, startTime: from, endTime: to },
          });
          for (const e of res.events ?? []) {
            const row = mapAppointment(e);
            if (!row) continue;
            const contactId = await resolveContact(client, l, row.ghl_contact_id);
            await withSystem((tx) => upsertAppointment(tx, l, row, contactId));
            count++;
          }
        }
        break;
      }
      case "conversations": {
        const res = await client.request<{ conversations: Any[] }>("GET", "/conversations/search", {
          query: { locationId: ghlLoc, limit: 100, sort: "desc", sortBy: "last_message_date" },
        });
        const known = new Map((await withSystem((tx) => tx<{ ghl_id: string; at: Date | null }[]>`
          select ghl_id, last_message_at as at from conversations where location_id = ${l.id} and ghl_id = any(${(res.conversations ?? []).map((c) => String(c.id))})`))
          .map((r) => [r.ghl_id, r.at?.getTime() ?? 0]));
        for (const conv of res.conversations ?? []) {
          // A repair run only opens conversations with something newer than our copy.
          const last = conv.lastMessageDate ? new Date(conv.lastMessageDate).getTime() : NaN;
          if (mode === "reconcile" && Number.isFinite(last) && (known.get(String(conv.id)) ?? 0) >= last) continue;
          const contactId = await resolveContact(client, l, conv.contactId ?? null);
          const msgs = await client.request<{ messages: Any }>("GET", `/conversations/${encodeURIComponent(conv.id)}/messages`, {
            query: { limit: 50 },
          });
          const list: Any[] = Array.isArray(msgs.messages) ? msgs.messages : (msgs.messages?.messages ?? []);
          await withSystem(async (tx) => {
            for (const m of list.slice().reverse()) {
              const row = mapMessage({ ...m, conversationId: conv.id });
              if (!row || row.channel === "other" && !row.body) continue;
              await upsertMessage(tx, l.id, row, contactId);
              count++;
            }
            await tx`update conversations set unread_count = ${Number(conv.unreadCount ?? 0)}
              where location_id = ${l.id} and ghl_id = ${conv.id}`;
          });
        }
        break;
      }
    }
    await finishRun(runId, count);
    await markSyncSuccess(l.connection_id);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    await finishRun(runId, count, msg);
    await logActivity(l.connection_id, "error", `Sync of ${entity} failed`, { error: msg.slice(0, 500) });
    throw e;
  }

  // Continue this entity, or move on to the next one in the chain.
  if (next) {
    await enqueue("ghl.import", { entity, cursor: next, mode }, { locationId });
  } else {
    const i = IMPORT_ORDER.indexOf(entity);
    const following = IMPORT_ORDER[i + 1];
    if (following) await enqueue("ghl.import", { entity: following, cursor: null, mode }, { locationId });
    else {
      await logActivity(l.connection_id, "info", mode === "initial" ? "Initial import finished" : "Reconciliation finished");
      await enqueueRecompute(locationId);
    }
  }
  return count;
}

/** Processes one stored webhook event. Idempotent: replays produce no new rows and no duplicate side effects. */
export async function processWebhookEvent(eventId: number) {
  const [ev] = await withSystem((tx) => tx<{ id: number; event_type: string; location_ref: string | null; payload: Any; status: string }[]>`
    select id, event_type, location_ref, payload, status from webhook_events where id = ${eventId}`);
  if (!ev || ev.status === "processed" || ev.status === "echo" || ev.status === "ignored") return;

  const [l] = await withSystem((tx) => tx<(Loc & { connection_id: string | null })[]>`
    select l.id, l.organization_id, c.id as connection_id from locations l
    left join integration_connections c on c.location_id = l.id and c.provider = 'gohighlevel'
    where l.ghl_location_id = ${ev.location_ref}`);
  const setStatus = (status: string, error?: string) =>
    withSystem((tx) => tx`update webhook_events set status = ${status}, error = ${error ?? null}, processed_at = now() where id = ${ev.id}`);

  if (!l) return setStatus("ignored", "No Steady OS location is mapped to this GoHighLevel location");
  const p = ev.payload;
  const type = ev.event_type;

  if (type === "AppUninstall") {
    if (l.connection_id) await markConnection(l.connection_id, "disconnected", "The Steady OS app was uninstalled in GoHighLevel");
    return setStatus("processed");
  }
  if (type === "AppInstall") return setStatus("processed");

  const client = await ghlFor(l.id);
  let echo = false;

  if (type.startsWith("Contact")) {
    const ghlId = p.id ?? p.contactId;
    if (type === "ContactDelete") {
      await withSystem((tx) => tx`update contacts set lifecycle = 'archived' where location_id = ${l.id} and ghl_id = ${ghlId}`);
    } else if (ghlId) {
      await fetchAndStoreContact(client, l, ghlId);
    }
  } else if (type.startsWith("Opportunity")) {
    if (await withSystem((tx) => ownsPipeline(tx, l.id))) return setStatus("ignored", "The pipeline is kept in Steady CRM");
    const ghlId = p.id ?? p.opportunityId;
    if (type === "OpportunityDelete") {
      await withSystem((tx) => tx`update opportunities set status = 'abandoned', raw = raw || '{"deletedInGhl": true}'::jsonb
        where location_id = ${l.id} and ghl_id = ${ghlId}`);
    } else if (ghlId) {
      const res = await client.request<{ opportunity: Any }>("GET", `/opportunities/${encodeURIComponent(ghlId)}`);
      const row = mapOpportunity(res.opportunity ?? p);
      const hash = opportunityFieldsHash({ stageId: row.ghl_stage_id, status: row.status, value: row.monetary_value, assignedTo: row.assigned_ghl_user_id });
      const [mine] = await withSystem((tx) => tx`
        select 1 from outbound_writes where entity = 'opportunity' and ghl_id = ${ghlId} and fields_hash = ${hash}
          and sent_at > now() - interval '10 minutes' limit 1`);
      echo = !!mine;
      const contactId = await resolveContact(client, l, row.ghl_contact_id);
      await withSystem((tx) => upsertOpportunity(tx, l, row, contactId));
    }
  } else if (type.startsWith("Appointment")) {
    const a = p.appointment ?? p;
    const row = mapAppointment({ ...a, deleted: type === "AppointmentDelete" || a.deleted });
    if (row) {
      const contactId = await resolveContact(client, l, row.ghl_contact_id);
      await withSystem((tx) => upsertAppointment(tx, l, row, contactId));
    }
  } else if (type === "InboundMessage" || type === "OutboundMessage") {
    const row = mapMessage({ ...p, id: p.messageId ?? p.id });
    if (row) {
      const contactId = await resolveContact(client, l, row.ghl_contact_id);
      await withSystem((tx) => upsertMessage(tx, l.id, row, contactId));
    }
  } else {
    return setStatus("ignored", `Event type ${type} is not handled in Phase 1`);
  }

  await setStatus(echo ? "echo" : "processed");
  await enqueueRecompute(l.id);
}

/** Pushes a Steady OS pipeline change to GoHighLevel and records the write so its echo is recognised. */
export async function pushOpportunity(opportunityId: string) {
  const [o] = await withSystem((tx) => tx<Any[]>`
    select o.id, o.location_id, o.ghl_id, o.status, o.monetary_value, o.assigned_ghl_user_id,
           s.ghl_id as stage_ghl_id, p.ghl_id as pipeline_ghl_id
    from opportunities o left join pipeline_stages s on s.id = o.stage_id left join pipelines p on p.id = o.pipeline_id
    where o.id = ${opportunityId}`);
  if (!o || !o.ghl_id) return;
  if (await withSystem((tx) => ownsPipeline(tx, o.location_id))) return void (await withSystem((tx) => tx`update opportunities set sync_state = 'local_only' where id = ${o.id}`));
  const client = await ghlFor(o.location_id);
  const body: Any = { pipelineId: o.pipeline_ghl_id, pipelineStageId: o.stage_ghl_id, status: o.status, monetaryValue: Number(o.monetary_value) };
  const hash = opportunityFieldsHash({ stageId: o.stage_ghl_id, status: o.status, value: Number(o.monetary_value), assignedTo: o.assigned_ghl_user_id });
  // Record first: the echo webhook can arrive before this request returns.
  await withSystem((tx) => tx`insert into outbound_writes (location_id, entity, ghl_id, fields_hash) values (${o.location_id}, 'opportunity', ${o.ghl_id}, ${hash})`);
  await client.request("PUT", `/opportunities/${encodeURIComponent(o.ghl_id)}`, { body });
  await withSystem((tx) => tx`update opportunities set sync_state = 'synced' where id = ${o.id}`);
}

/** Creates a lead entered in Steady OS as a GoHighLevel contact. */
export async function pushNewContact(contactId: string) {
  const [c] = await withSystem((tx) => tx<Any[]>`
    select id, location_id, ghl_id, first_name, last_name, email, phone, source, postal_code, customer_concerns
    from contacts where id = ${contactId}`);
  if (!c || c.ghl_id) return;
  const client = await ghlFor(c.location_id);
  const created = client.request<{ contact: Any }>("POST", "/contacts/", {
    body: {
      locationId: client.ghlLocationId, firstName: c.first_name ?? undefined, lastName: c.last_name ?? undefined,
      email: c.email ?? undefined, phone: c.phone ?? undefined, source: c.source ?? "Steady OS", postalCode: c.postal_code ?? undefined,
    },
  });
  // Already in GoHighLevel (entered there, or an earlier try got through): link to that contact.
  const res = await created.catch(async (e) => {
    const existing = e instanceof GhlApiError && e.status === 400 ? existingContactId(e.detail) : null;
    if (!existing) throw e;
    return client.request<{ contact: Any }>("GET", `/contacts/${encodeURIComponent(existing)}`);
  });
  const ghlId = res.contact?.id;
  if (!ghlId) throw new Error("GoHighLevel did not return a contact id");
  await withSystem(async (tx: Tx) => {
    const [dupe] = await tx<{ id: string }[]>`select id from contacts where location_id = ${c.location_id} and ghl_id = ${ghlId}`;
    if (dupe) {
      // The ContactCreate webhook got here first: keep that row and move our notes onto it.
      await tx`update internal_notes set contact_id = ${dupe.id} where contact_id = ${c.id}`;
      await tx`update tasks set contact_id = ${dupe.id} where contact_id = ${c.id}`;
      for (const table of ["appointments", "conversations", "messages", "contact_attempts", "estimates", "work_orders", "invoices", "payments", "service_plans"]) {
        await tx`update ${tx(table)} set contact_id = ${dupe.id} where contact_id = ${c.id}`;
      }
      await tx`insert into consent_records (contact_id, location_id, channel, status, method, evidence, recorded_by, recorded_at)
        select ${dupe.id}, location_id, channel, status, method, evidence, recorded_by, recorded_at from consent_records where contact_id = ${c.id}`;
      await tx`update contacts d set opted_out_at = x.opted_out_at, dnd = true from contacts x where d.id = ${dupe.id} and x.id = ${c.id} and x.opted_out_at is not null`;
      // The follow-up key names the contact, so it moves too. Otherwise the same step would go out again.
      await tx`update followup_sends f set contact_id = ${dupe.id}, dedupe_key = replace(dedupe_key, ${c.id}, ${dupe.id}) where contact_id = ${c.id}
        and not exists (select 1 from followup_sends o where o.location_id = f.location_id and o.dedupe_key = replace(f.dedupe_key, ${c.id}, ${dupe.id}))`;
      await tx`delete from contacts where id = ${c.id}`;
    } else {
      await tx`update contacts set ghl_id = ${ghlId}, sync_state = 'synced', raw = ${tx.json(res.contact)} where id = ${c.id}`;
    }
  });
}

function existingContactId(detail: string): string | null {
  try {
    const id = JSON.parse(detail)?.meta?.contactId;
    return typeof id === "string" && id ? id : null;
  } catch {
    return null;
  }
}

const CHANNEL_TO_GHL: Record<string, string> = { sms: "SMS", email: "Email" };

/** Sends an outbound message through whichever service the location uses for that channel. Consent was checked before the job was queued and is checked again here. */
export async function sendMessage(localMessageId: string) {
  const [m] = await withSystem((tx) => tx<Any[]>`
    select m.id, m.location_id, m.channel, m.body, m.subject, m.ghl_id, m.provider_id, m.status, m.contact_id, c.ghl_id as contact_ghl_id, c.dnd, c.phone, c.email::text,
      coalesce((select status = 'revoked' from consent_records r where r.contact_id = c.id and r.channel in (m.channel, 'all') order by recorded_at desc limit 1), false) as revoked,
      (select provider from messages p where p.contact_id = m.contact_id and p.channel = 'sms' and p.direction = 'inbound' order by sent_at desc limit 1) as last_from,
      (select true from integration_connections f where f.location_id = m.location_id and f.provider = 'flyra' and f.status in ('connected', 'error')) as flyra,
      l.timezone, l.quiet_hours_start::text as qs, l.quiet_hours_end::text as qe
    from messages m join contacts c on c.id = m.contact_id join locations l on l.id = m.location_id where m.id = ${localMessageId}`);
  if (!m || m.ghl_id || m.provider_id) return;
  const channels = await withSystem((tx) => loadChannels(tx, m.location_id));
  // Someone who texted the Flyra number gets the answer from that number.
  const via = m.channel === "sms" ? (m.flyra && m.last_from === "flyra" ? "flyra" : channels.smsVia) : m.channel === "email" ? channels.emailVia : "gohighlevel";
  if (m.dnd || (via !== "gohighlevel" && m.revoked)) {
    await withSystem((tx) => tx`update messages set status = 'blocked_dnd' where id = ${m.id}`);
    return;
  }
  // Approved AI and automation messages wait out quiet hours; if the worker runs late, check again now.
  if (m.status === "scheduled" && inQuietHours(new Date(), m.timezone, m.qs, m.qe)) {
    const at = nextSendTime(new Date(), m.timezone, m.qs, m.qe);
    await withSystem((tx) => tx`update messages set sent_at = ${at} where id = ${m.id}`);
    await enqueue("ghl.send.message", { messageId: m.id }, { locationId: m.location_id, idempotencyKey: `send:${m.id}:${at.getTime()}`, runAfter: at });
    return;
  }
  const setStatus = (status: string) => withSystem((tx) => tx`update messages set status = ${status} where id = ${m.id}`);
  // An earlier run stopped partway through sending, so it may already have reached the customer.
  if (m.status === "sending") {
    await setStatus("unconfirmed");
    throw new UnconfirmedError("sending this message");
  }
  if (via !== "gohighlevel") {
    await withSystem((tx) => tx`update messages set status = 'sending', provider = ${via} where id = ${m.id}`);
    try {
      const sent = via === "flyra" ? await sendFlyraText(m.location_id, { id: m.id, phone: m.phone, body: m.body ?? "" }) : await sendDirect(channels, { id: m.id, channel: m.channel, contactId: m.contact_id, phone: m.phone, email: m.email, body: m.body ?? "", subject: m.subject });
      await withSystem(async (tx) => {
        // A refresh can bring Flyra's copy in before this finishes. One of the two stays.
        const [copy] = via === "flyra" ? await tx`select 1 from messages where provider = 'flyra' and provider_id = ${sent.id} and id <> ${m.id}` : [];
        if (copy) await tx`delete from messages where id = ${m.id}`;
        else await tx`update messages set provider = ${via}, provider_id = coalesce(case when ${via} = 'flyra' then provider_id end, ${sent.id}), status = 'sent', sent_at = case when ${m.status === "scheduled"} then now() else sent_at end where id = ${m.id}`;
      });
    } catch (e) {
      if (e instanceof SendError && e.optedOut) {
        await withSystem((tx) => optOut(tx, m.contact_id, "carrier", { messageId: m.id }));
        return void (await setStatus("blocked_dnd"));
      }
      await setStatus(e instanceof SendError && e.unconfirmed ? "unconfirmed" : m.status);
      throw e;
    }
    return;
  }
  const client = await ghlFor(m.location_id);
  await setStatus("sending");
  let res: { messageId?: string; conversationId?: string };
  try {
    res = await client.request("POST", "/conversations/messages", {
      body: { type: CHANNEL_TO_GHL[m.channel], contactId: m.contact_ghl_id, message: m.body, subject: m.subject ?? undefined },
      once: "sending this message",
    });
  } catch (e) {
    await setStatus(e instanceof UnconfirmedError ? "unconfirmed" : m.status);
    throw e;
  }
  const wasScheduled = m.status === "scheduled";
  await withSystem(async (tx) => {
    if (res.messageId) {
      const [dupe] = await tx`select 1 from messages where location_id = ${m.location_id} and ghl_id = ${res.messageId}`;
      if (dupe) await tx`delete from messages where id = ${m.id}`;
      else await tx`update messages set ghl_id = ${res.messageId}, status = 'sent', sent_at = case when ${wasScheduled} then now() else sent_at end where id = ${m.id}`;
    } else {
      await tx`update messages set status = 'sent', sent_at = case when ${wasScheduled} then now() else sent_at end where id = ${m.id}`;
    }
    if (res.conversationId) {
      await tx`update conversations set ghl_id = coalesce(ghl_id, ${res.conversationId})
        where id = (select conversation_id from messages where id = ${m.id})
          and not exists (select 1 from conversations where location_id = ${m.location_id} and ghl_id = ${res.conversationId})`;
    }
  });
}

/** An opt-out made directly with us also has to stop any GoHighLevel workflow that is still running. */
export async function pushOptOut(contactId: string, optedOut: boolean) {
  const [c] = await withSystem((tx) => tx<Any[]>`select location_id, ghl_id from contacts where id = ${contactId}`);
  if (!c?.ghl_id) return;
  const client = await ghlFor(c.location_id);
  await client.request("PUT", `/contacts/${encodeURIComponent(c.ghl_id)}`, { body: { dnd: optedOut } });
}

/** Writes a Steady OS lead-owner change back to GoHighLevel. */
export async function pushContactAssignment(contactId: string) {
  const [c] = await withSystem((tx) => tx<Any[]>`select location_id, ghl_id, assigned_ghl_user_id from contacts where id = ${contactId}`);
  // Someone who is only on Steady CRM's own team list means nothing to GoHighLevel.
  if (!c?.ghl_id || c.assigned_ghl_user_id?.startsWith("own_")) return;
  const client = await ghlFor(c.location_id);
  await client.request("PUT", `/contacts/${encodeURIComponent(c.ghl_id)}`, { body: { assignedTo: c.assigned_ghl_user_id ?? null } });
}
