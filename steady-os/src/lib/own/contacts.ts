import "server-only";
import { withSystem, type Tx } from "@/lib/db";
import { queueLead } from "@/lib/flyra/push";
import { enqueue } from "@/lib/jobs/queue";
import { readUnsubscribeToken } from "@/lib/own/unsubscribe";

export const connected = async (tx: Tx, locationId: string) =>
  (await tx`select 1 from integration_connections where location_id = ${locationId} and provider = 'gohighlevel' and status = 'connected'`).length > 0;

export type Person = { firstName?: string | null; lastName?: string | null; phone: string | null; email?: string | null; address?: string | null; city?: string | null; postalCode?: string | null; concerns?: string | null; source: string };

/**
 * Finds the contact with this phone or email, or creates one. A match keeps what is on file: a stranger who knows a
 * phone number can't change someone's details. New contacts also go to GoHighLevel while it is connected.
 */
export async function findOrCreateContact(tx: Tx, locationId: string, p: Person): Promise<{ id: string; created: boolean }> {
  await tx`select pg_advisory_xact_lock(hashtextextended(${`contact:${locationId}:${p.phone ?? p.email}`}, 0))`;
  const [old] = await tx<{ id: string }[]>`select id from contacts where location_id = ${locationId} and lifecycle <> 'archived'
    and ((${p.phone}::text is not null and phone = ${p.phone}) or (${p.email ?? null}::text is not null and email = ${p.email ?? null}))
    order by (phone is not distinct from ${p.phone}) desc, created_at limit 1`;
  if (old) return { id: old.id, created: false };
  const push = await connected(tx, locationId);
  const [c] = await tx<{ id: string }[]>`
    insert into contacts (organization_id, location_id, first_name, last_name, email, phone, address1, city, postal_code, source, customer_concerns, sync_state, ghl_created_at)
    select organization_id, id, ${p.firstName ?? null}, ${p.lastName ?? null}, ${p.email ?? null}, ${p.phone}, ${p.address ?? null}, ${p.city ?? null}, ${p.postalCode ?? null}, ${p.source}, ${p.concerns ?? null},
      ${push ? "pending_push" : "local_only"}, now() from locations where id = ${locationId} returning id`;
  if (push) await enqueue("ghl.push.contact", { contactId: c.id }, { locationId, idempotencyKey: `push.contact:${c.id}`, tx });
  await queueLead(tx, locationId, c.id);
  return { id: c.id, created: true };
}

/** Stops every automatic and typed message to someone who said stop, and keeps a record of it. Safe to repeat. */
export async function optOut(tx: Tx, contactId: string, method: "stop_keyword" | "carrier", evidence: Record<string, string>) {
  const [c] = await tx<{ location_id: string; ghl_id: string | null }[]>`update contacts set dnd = true, opted_out_at = now() where id = ${contactId} and opted_out_at is null returning location_id, ghl_id`;
  if (!c) return;
  await tx`insert into consent_records (contact_id, location_id, channel, status, method, evidence) values (${contactId}, ${c.location_id}, 'all', 'revoked', ${method}, ${tx.json(evidence)})`;
  if (c.ghl_id && await connected(tx, c.location_id)) await enqueue("ghl.push.opt_out", { contactId, optedOut: true }, { locationId: c.location_id, tx });
}

/** They texted START. Only the person holding the phone can do this. */
export async function optIn(tx: Tx, contactId: string, evidence: Record<string, string>) {
  const [c] = await tx<{ location_id: string; ghl_id: string | null }[]>`update contacts set dnd = false, opted_out_at = null where id = ${contactId} and (dnd or opted_out_at is not null) returning location_id, ghl_id`;
  if (!c) return;
  await tx`insert into consent_records (contact_id, location_id, channel, status, method, evidence) values (${contactId}, ${c.location_id}, 'all', 'granted', 'start_keyword', ${tx.json(evidence)})`;
  if (c.ghl_id && await connected(tx, c.location_id)) await enqueue("ghl.push.opt_out", { contactId, optedOut: false }, { locationId: c.location_id, tx });
}

/** Turns off email for the contact an unsubscribe link belongs to. Returns false for a link we did not make. */
export async function unsubscribe(token: string): Promise<boolean> {
  const id = readUnsubscribeToken(token);
  if (!id) return false;
  await withSystem((tx) => tx`insert into consent_records (contact_id, location_id, channel, status, method)
    select id, location_id, 'email', 'revoked', 'unsubscribe_link' from contacts c where id = ${id}
      and coalesce((select status from consent_records r where r.contact_id = c.id and r.channel = 'email' order by recorded_at desc limit 1), '') <> 'revoked'`);
  return true;
}
