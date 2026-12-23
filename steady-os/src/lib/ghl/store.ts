import "server-only";
/**
 * Writes mapped GoHighLevel records into the mirror tables. Every function runs inside a system
 * transaction and is idempotent: replaying the same payload leaves the database unchanged, and a payload
 * older than the stored copy (by GoHighLevel's updated time) never overwrites it.
 */
import type { Tx } from "@/lib/db";
import type { AppointmentRow, AttributionRow, ContactRow, MessageRow, OpportunityRow } from "@/lib/ghl/mappers";

export type Loc = { id: string; organization_id: string };

export async function upsertContact(tx: Tx, loc: Loc, c: ContactRow, attribution: AttributionRow | null): Promise<string> {
  const [prev] = await tx<{ id: string; dnd: boolean; opted_out_at: Date | null }[]>`
    select id, dnd, opted_out_at from contacts where location_id = ${loc.id} and ghl_id = ${c.ghl_id}`;
  const [row] = await tx<{ id: string }[]>`
    insert into contacts (organization_id, location_id, ghl_id, first_name, last_name, email, phone, address1, city, state,
      postal_code, source, tags, dnd, dnd_settings, assigned_ghl_user_id, custom_fields, ghl_created_at, ghl_updated_at, raw, sync_state)
    values (${loc.organization_id}, ${loc.id}, ${c.ghl_id}, ${c.first_name}, ${c.last_name}, ${c.email}, ${c.phone}, ${c.address1},
      ${c.city}, ${c.state}, ${c.postal_code}, ${c.source}, ${c.tags}, ${c.dnd}, ${c.dnd_settings ? tx.json(c.dnd_settings) : null},
      ${c.assigned_ghl_user_id}, ${c.custom_fields ? tx.json(c.custom_fields) : null}, ${c.ghl_created_at}, ${c.ghl_updated_at},
      ${tx.json(c.raw)}, 'synced')
    on conflict (location_id, ghl_id) do update set
      first_name = excluded.first_name, last_name = excluded.last_name, email = excluded.email, phone = excluded.phone,
      address1 = excluded.address1, city = excluded.city, state = excluded.state, postal_code = excluded.postal_code,
      source = coalesce(excluded.source, contacts.source), tags = excluded.tags, 
      dnd = excluded.dnd or contacts.opted_out_at is not null, -- an opt-out made directly with us stands
      dnd_settings = excluded.dnd_settings, assigned_ghl_user_id = excluded.assigned_ghl_user_id,
      custom_fields = excluded.custom_fields, ghl_created_at = coalesce(contacts.ghl_created_at, excluded.ghl_created_at),
      ghl_updated_at = excluded.ghl_updated_at, raw = excluded.raw, sync_state = 'synced'
    where contacts.ghl_updated_at is null or excluded.ghl_updated_at is null
       or excluded.ghl_updated_at >= contacts.ghl_updated_at
    returning id`;
  const id = row?.id ?? prev?.id;
  if (!id) throw new Error("contact upsert returned no row");

  // An opt-out in GoHighLevel is recorded in the append-only consent history.
  if (row && c.dnd && !prev?.dnd) {
    await tx`insert into consent_records (contact_id, location_id, channel, status, method, evidence)
      values (${id}, ${loc.id}, 'all', 'revoked', 'ghl_dnd', ${tx.json({ dndSettings: c.dnd_settings })})`;
  } else if (row && !c.dnd && prev?.dnd && !prev.opted_out_at) {
    await tx`insert into consent_records (contact_id, location_id, channel, status, method, evidence)
      values (${id}, ${loc.id}, 'all', 'granted', 'ghl_dnd', ${tx.json({ dndSettings: c.dnd_settings })})`;
  }

  if (attribution) await saveAttribution(tx, id, loc.id, attribution);
  return id;
}

export async function saveAttribution(tx: Tx, contactId: string, locationId: string, a: AttributionRow) {
  await tx`
    insert into lead_attribution (contact_id, location_id, first_source, first_medium, first_campaign, first_ad_set, first_ad,
      first_landing_page, first_referrer, first_touch_at, last_source, last_medium, last_campaign, last_ad, last_landing_page,
      last_touch_at, utm, click_ids)
    values (${contactId}, ${locationId}, ${a.first_source}, ${a.first_medium}, ${a.first_campaign}, ${a.first_ad_set}, ${a.first_ad},
      ${a.first_landing_page}, ${a.first_referrer}, ${a.first_touch_at}, ${a.last_source}, ${a.last_medium}, ${a.last_campaign},
      ${a.last_ad}, ${a.last_landing_page}, ${a.last_touch_at}, ${a.utm ? tx.json(a.utm) : null}, ${a.click_ids ? tx.json(a.click_ids) : null})
    on conflict (contact_id) do update set
      -- first touch is preserved once known; last touch always moves forward
      first_source = coalesce(lead_attribution.first_source, excluded.first_source),
      first_medium = coalesce(lead_attribution.first_medium, excluded.first_medium),
      first_campaign = coalesce(lead_attribution.first_campaign, excluded.first_campaign),
      first_ad_set = coalesce(lead_attribution.first_ad_set, excluded.first_ad_set),
      first_ad = coalesce(lead_attribution.first_ad, excluded.first_ad),
      first_landing_page = coalesce(lead_attribution.first_landing_page, excluded.first_landing_page),
      first_referrer = coalesce(lead_attribution.first_referrer, excluded.first_referrer),
      first_touch_at = coalesce(lead_attribution.first_touch_at, excluded.first_touch_at),
      last_source = coalesce(excluded.last_source, lead_attribution.last_source),
      last_medium = coalesce(excluded.last_medium, lead_attribution.last_medium),
      last_campaign = coalesce(excluded.last_campaign, lead_attribution.last_campaign),
      last_ad = coalesce(excluded.last_ad, lead_attribution.last_ad),
      last_landing_page = coalesce(excluded.last_landing_page, lead_attribution.last_landing_page),
      last_touch_at = greatest(excluded.last_touch_at, lead_attribution.last_touch_at),
      utm = coalesce(lead_attribution.utm, excluded.utm),
      click_ids = coalesce(lead_attribution.click_ids, '{}'::jsonb) || coalesce(excluded.click_ids, '{}'::jsonb),
      updated_at = now()`;
}

export async function contactIdFor(tx: Tx, locId: string, ghlContactId: string | null): Promise<string | null> {
  if (!ghlContactId) return null;
  const [r] = await tx<{ id: string }[]>`select id from contacts where location_id = ${locId} and ghl_id = ${ghlContactId}`;
  return r?.id ?? null;
}

/** When the deal was won: the status change, or for a card dragged to the won stage, the stage change. */
const wonAt = (o: OpportunityRow) => (o.status === "won" ? o.raw.lastStatusChangeAt : null) ?? o.stage_entered_at ?? new Date();

export type OppResult = { id: string; stageChanged: boolean; created: boolean };

export async function upsertOpportunity(tx: Tx, loc: Loc, o: OpportunityRow, contactId: string | null): Promise<OppResult | null> {
  const [stage] = o.ghl_stage_id
    ? await tx<{ id: string; pipeline_id: string; steady_stage: string | null }[]>`
        select s.id, s.pipeline_id, s.steady_stage::text from pipeline_stages s join pipelines p on p.id = s.pipeline_id
        where s.location_id = ${loc.id} and s.ghl_id = ${o.ghl_stage_id}
          and (${o.ghl_pipeline_id}::text is null or p.ghl_id = ${o.ghl_pipeline_id})`
    : [];
  // Dragging a card to "Won" in GoHighLevel leaves its status open, so the stage decides.
  const status = o.status === "open" && stage?.steady_stage === "closed_won" ? "won" : o.status;
  const [prev] = await tx<{ id: string; stage_id: string | null; status: string; ghl_updated_at: Date | null }[]>`
    select id, stage_id, status, ghl_updated_at from opportunities where location_id = ${loc.id} and ghl_id = ${o.ghl_id}`;
  if (prev && prev.ghl_updated_at && o.ghl_updated_at && o.ghl_updated_at < prev.ghl_updated_at) {
    return { id: prev.id, stageChanged: false, created: false }; // older event: ignore
  }
  const stageId = stage?.id ?? null;
  const stageChanged = !!prev && (prev.stage_id !== stageId || prev.status !== status);
  const [row] = await tx<{ id: string }[]>`
    insert into opportunities (organization_id, location_id, ghl_id, contact_id, pipeline_id, stage_id, name, status, monetary_value,
      assigned_ghl_user_id, source, lost_reason, stage_entered_at, won_at, ghl_created_at, ghl_updated_at, raw, sync_state)
    values (${loc.organization_id}, ${loc.id}, ${o.ghl_id}, ${contactId}, ${stage?.pipeline_id ?? null}, ${stageId}, ${o.name},
      ${status}, ${o.monetary_value}, ${o.assigned_ghl_user_id}, ${o.source}, ${o.lost_reason}, ${o.stage_entered_at},
      ${status === "won" ? wonAt(o) : null}, ${o.ghl_created_at}, ${o.ghl_updated_at}, ${tx.json(o.raw)}, 'synced')
    on conflict (location_id, ghl_id) do update set
      contact_id = coalesce(excluded.contact_id, opportunities.contact_id),
      pipeline_id = coalesce(excluded.pipeline_id, opportunities.pipeline_id),
      stage_id = coalesce(excluded.stage_id, opportunities.stage_id),
      name = excluded.name, status = excluded.status, monetary_value = excluded.monetary_value,
      assigned_ghl_user_id = excluded.assigned_ghl_user_id, source = coalesce(excluded.source, opportunities.source),
      lost_reason = excluded.lost_reason,
      stage_entered_at = case when opportunities.stage_id is distinct from excluded.stage_id
        then coalesce(excluded.stage_entered_at, now()) else opportunities.stage_entered_at end,
      won_at = case when excluded.status = 'won' then coalesce(opportunities.won_at, excluded.won_at, now()) else null end,
      ghl_updated_at = excluded.ghl_updated_at, raw = excluded.raw, sync_state = 'synced'
    returning id`;
  if (stageChanged) {
    await tx`insert into opportunity_stage_history (opportunity_id, location_id, from_stage_id, to_stage_id, from_status, to_status, source)
      values (${row.id}, ${loc.id}, ${prev!.stage_id}, ${stageId}, ${prev!.status}, ${status}, 'ghl')`;
  } else if (!prev) {
    await tx`insert into opportunity_stage_history (opportunity_id, location_id, from_stage_id, to_stage_id, to_status, source, changed_at)
      values (${row.id}, ${loc.id}, null, ${stageId}, ${status}, 'ghl', ${o.ghl_created_at ?? new Date()})`;
  }
  return { id: row.id, stageChanged, created: !prev };
}

export async function upsertAppointment(tx: Tx, loc: Loc, a: AppointmentRow, contactId: string | null) {
  const [cal] = a.ghl_calendar_id
    ? await tx<{ id: string; kind: string }[]>`select id, kind from calendars where location_id = ${loc.id} and ghl_id = ${a.ghl_calendar_id}`
    : [];
  const status = a.deleted ? "cancelled" : a.status;
  await tx`
    insert into appointments (location_id, ghl_id, calendar_id, contact_id, title, kind, status, starts_at, ends_at, address,
      assigned_ghl_user_id, ghl_created_at, ghl_updated_at, raw)
    values (${loc.id}, ${a.ghl_id}, ${cal?.id ?? null}, ${contactId}, ${a.title}, ${cal?.kind ?? "other"}, ${status}, ${a.starts_at},
      ${a.ends_at}, ${a.address}, ${a.assigned_ghl_user_id}, ${a.ghl_created_at}, ${a.ghl_updated_at}, ${tx.json(a.raw)})
    on conflict (location_id, ghl_id) do update set
      calendar_id = coalesce(excluded.calendar_id, appointments.calendar_id),
      contact_id = coalesce(excluded.contact_id, appointments.contact_id),
      title = excluded.title, kind = excluded.kind, status = excluded.status, starts_at = excluded.starts_at,
      ends_at = excluded.ends_at, address = excluded.address, assigned_ghl_user_id = excluded.assigned_ghl_user_id,
      ghl_updated_at = excluded.ghl_updated_at, raw = excluded.raw
    where appointments.ghl_updated_at is null or excluded.ghl_updated_at is null
       or excluded.ghl_updated_at >= appointments.ghl_updated_at`;
}

export async function ensureConversation(tx: Tx, locId: string, ghlConversationId: string | null, contactId: string | null): Promise<string> {
  if (ghlConversationId) {
    const [c] = await tx<{ id: string }[]>`
      insert into conversations (location_id, ghl_id, contact_id) values (${locId}, ${ghlConversationId}, ${contactId})
      on conflict (location_id, ghl_id) do update set contact_id = coalesce(conversations.contact_id, excluded.contact_id)
      returning id`;
    return c.id;
  }
  const [existing] = await tx<{ id: string }[]>`
    select id from conversations where location_id = ${locId} and contact_id = ${contactId} order by last_message_at desc nulls last limit 1`;
  if (existing) return existing.id;
  const [c] = await tx<{ id: string }[]>`insert into conversations (location_id, contact_id) values (${locId}, ${contactId}) returning id`;
  return c.id;
}

export async function upsertMessage(tx: Tx, locId: string, m: MessageRow, contactId: string | null) {
  const conversationId = await ensureConversation(tx, locId, m.ghl_conversation_id, contactId);
  if (m.direction === "outbound" && contactId) {
    // A message sent from here whose delivery was never confirmed: this is the confirmation.
    await tx`update messages set ghl_id = ${m.ghl_id} where id = (
      select id from messages where location_id = ${locId} and contact_id = ${contactId} and ghl_id is null and status = 'unconfirmed'
        and channel = ${m.channel} and trim(body) = trim(${m.body ?? ""}) and sent_at > now() - interval '1 day' limit 1)
      and not exists (select 1 from messages where location_id = ${locId} and ghl_id = ${m.ghl_id})`;
  }
  const inserted = await tx`
    insert into messages (location_id, conversation_id, contact_id, ghl_id, channel, direction, body, subject, status,
      call_duration_seconds, sent_at, raw)
    values (${locId}, ${conversationId}, ${contactId}, ${m.ghl_id}, ${m.channel}, ${m.direction}, ${m.body}, ${m.subject},
      ${m.status}, ${m.call_duration_seconds}, ${m.sent_at}, ${tx.json(m.raw)})
    on conflict (location_id, ghl_id) do update set status = excluded.status, body = coalesce(excluded.body, messages.body)
    returning (xmax = 0) as inserted`;
  await tx`
    update conversations set
      last_message_at = ${m.sent_at}, last_message_preview = left(${m.body ?? m.subject ?? ""}, 200),
      last_message_direction = ${m.direction},
      unread_count = case when ${m.direction} = 'inbound' and ${inserted[0]?.inserted ?? false} then unread_count + 1
                          when ${m.direction} = 'outbound' then 0 else unread_count end,
      status = case when ${m.direction} = 'inbound' then 'open' else status end
    where id = ${conversationId} and (last_message_at is null or last_message_at <= ${m.sent_at})`;
  if (contactId && m.direction === "outbound") {
    await tx`update contacts set first_contacted_at = least(coalesce(first_contacted_at, ${m.sent_at}), ${m.sent_at})
      where id = ${contactId}`;
  }
  return conversationId;
}
