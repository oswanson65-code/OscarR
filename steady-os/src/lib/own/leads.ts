import "server-only";
import { randomUUID } from "node:crypto";
import type { Brand } from "@/lib/auth/context";
import { withSystem, type Tx } from "@/lib/db";
import { FlowError, notifyTeam } from "@/lib/backoffice/flow";
import type { AttributionRow } from "@/lib/ghl/mappers";
import { ensureConversation, saveAttribution } from "@/lib/ghl/store";
import { enqueueRecompute } from "@/lib/jobs/queue";
import { alertOwner } from "@/lib/own/alerts";
import { findOrCreateContact, type Person } from "@/lib/own/contacts";

export type Touch = { source: string; medium: string | null; campaign: string | null; adSet: string | null; ad: string | null; page: string | null; referrer: string | null; utm: Record<string, string>; clicks: Record<string, string> };
export type LeadIn = Omit<Person, "source"> & {
  source: string; provider: "website" | "meta"; providerId?: string; message: string; touch: Touch | null;
  /** The text message question: their answer and the words they saw. Left out when it was not asked. */
  consent?: { yes: boolean; wording: string; ip: string | null };
};

const CLICK_IDS = ["gclid", "fbclid", "wbraid", "gbraid", "msclkid"];
const web = (v: string | null | undefined) => { try { const u = new URL(v ?? ""); return /^https?:$/.test(u.protocol) ? u : null; } catch { return null; } };

/** Where a visitor came from. Only campaign tags and ad click ids are kept from the page address, since the rest can hold personal details. */
export function readTouch(page: string | null | undefined, referrer: string | null | undefined, extra: Record<string, string> = {}): Touch {
  const p = web(page), r = web(referrer);
  const get = (k: string) => (p?.searchParams.get(k) || extra[k] || "").slice(0, 200) || null;
  const pick = (keys: string[]) => Object.fromEntries(keys.flatMap((k) => { const v = get(k); return v ? [[k, v]] : []; }));
  const clicks = pick(CLICK_IDS);
  const outside = r && r.hostname !== p?.hostname ? r.hostname.replace(/^www\./, "") : null;
  return {
    source: get("utm_source") ?? (clicks.gclid || clicks.wbraid || clicks.gbraid ? "Google Ads" : clicks.fbclid ? "Facebook" : clicks.msclkid ? "Bing Ads" : outside ?? "Website"),
    medium: get("utm_medium"), campaign: get("utm_campaign"), adSet: get("utm_term"), ad: get("utm_content"), page: p ? p.origin + p.pathname.slice(0, 300) : null, referrer: r ? r.origin : null,
    utm: pick(["utm_source", "utm_medium", "utm_campaign", "utm_content", "utm_term"]), clicks,
  };
}

const row = (t: Touch, at: Date): AttributionRow => ({
  first_source: t.source, first_medium: t.medium, first_campaign: t.campaign, first_ad_set: t.adSet, first_ad: t.ad, first_landing_page: t.page, first_referrer: t.referrer, first_touch_at: at,
  last_source: t.source, last_medium: t.medium, last_campaign: t.campaign, last_ad: t.ad, last_landing_page: t.page, last_touch_at: at,
  utm: Object.keys(t.utm).length ? t.utm : null, click_ids: Object.keys(t.clicks).length ? t.clicks : null,
});

/**
 * Files a lead once: the person, what they wrote, where they came from and what they agreed to. Someone already on
 * file keeps their details, and the message is added to their conversation.
 */
export async function receiveLead(tx: Tx, locationId: string, v: LeadIn, now = new Date()): Promise<{ contactId: string; created: boolean } | null> {
  const providerId = v.providerId ?? randomUUID();
  if ((await tx`select 1 from messages where provider = ${v.provider} and provider_id = ${providerId}`).length) return null;
  const { id, created } = await findOrCreateContact(tx, locationId, v);
  const conv = await ensureConversation(tx, locationId, null, id);
  const [m] = await tx`insert into messages (location_id, conversation_id, contact_id, channel, direction, body, status, sent_at, provider, provider_id)
    values (${locationId}, ${conv}, ${id}, ${v.provider === "meta" ? "facebook" : "webchat"}, 'inbound', ${v.message}, 'received', ${now}, ${v.provider}, ${providerId})
    on conflict (provider, provider_id) where provider_id is not null do nothing returning id`;
  if (!m) return null;
  await tx`update conversations set last_message_at = ${now}, last_message_preview = left(${v.message}, 200), last_message_direction = 'inbound', unread_count = unread_count + 1, status = 'open' where id = ${conv}`;
  // Someone already on file was won earlier, so this visit is not their first touch.
  if (v.touch && (created || (await tx`select 1 from lead_attribution where contact_id = ${id}`).length)) await saveAttribution(tx, id, locationId, row(v.touch, now));
  // It never undoes an earlier answer or opt-out.
  if (v.consent) await tx`insert into consent_records (contact_id, location_id, channel, status, method, evidence)
    select ${id}, ${locationId}, 'sms', ${v.consent.yes ? "granted" : "unknown"}, 'form', ${tx.json({ page: v.touch?.page ?? null, wording: v.consent.wording, ip: v.consent.ip })}
    where coalesce((select status from consent_records where contact_id = ${id} and channel in ('sms', 'all') order by recorded_at desc limit 1), 'unknown') = 'unknown'`;
  const who = [v.firstName, v.lastName].filter(Boolean).join(" ") || v.phone || v.email || "Someone";
  await notifyTeam(tx, locationId, "leads.view", "lead", created ? `New lead: ${who}` : `${who} wrote again`, v.message.slice(0, 140), `/customers/${id}`);
  await alertOwner(tx, locationId, "new_lead", `${created ? "New lead" : "New message"} from ${v.source.toLowerCase()}: ${who}${v.phone ? `, ${v.phone}` : ""}. ${v.message.slice(0, 140)}`, now);
  return { contactId: id, created };
}

export type AskPage = { id: string; title: string; brand: Partial<Brand> | null; company: string; home: boolean };
const byKey = async (tx: Tx, key: string) => (await tx<AskPage[]>`select l.id, s.lead_title as title, o.brand, coalesce(o.brand->>'displayName', o.name) as company, o.is_home as home
  from channel_settings s join locations l on l.id = s.location_id join organizations o on o.id = l.organization_id where s.lead_key = ${key} and s.lead_on`)[0] ?? null;
/** The company a public lead address belongs to. Null when there is none or it is switched off. */
export const askPage = (key: string) => withSystem((tx) => byKey(tx, key));

/** A lead from the website form, the chat button or another form that sends to this location's address. */
export async function receiveWebsiteLead(key: string, v: Omit<LeadIn, "provider">) {
  const loc = await withSystem(async (tx) => {
    const l = await byKey(tx, key);
    if (!l) throw new FlowError("This form is switched off right now. Please call us.");
    // Far more than a small company gets in an hour, so a flood of junk stops here.
    const [{ n }] = await tx<{ n: number }[]>`select count(*)::int as n from messages where location_id = ${l.id} and provider = 'website' and sent_at > now() - interval '1 hour'`;
    if (n >= 100) throw new FlowError("We're getting a lot of messages right now. Please call us.");
    await receiveLead(tx, l.id, { ...v, provider: "website" });
    return l.id;
  });
  await enqueueRecompute(loc);
}
