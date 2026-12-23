import "server-only";
import { loadCompany } from "@/lib/company/load";
import { upper, visitKinds, withArticle, words, type VisitKind } from "@/lib/company/profile";
import { withSystem, type Tx } from "@/lib/db";
import { advanceDeal, FlowError, newToken, notifyTeam } from "@/lib/backoffice/flow";
import { enqueueRecompute } from "@/lib/jobs/queue";
import { alertOwner } from "@/lib/own/alerts";
import { findOrCreateContact, type Person } from "@/lib/own/contacts";
import { loadChannels, type ChannelSettings } from "@/lib/own/settings";
import { localDay, openSlots, type Busy, type SlotDay } from "@/lib/own/slots";
import type { Brand } from "@/lib/auth/context";
import { textConsent } from "@/lib/own/consent";

/** Everything already on the calendar: appointments from any source, and scheduled jobs. */
export async function busyTimes(tx: Tx, locationId: string, from: Date, to: Date, host: string | null, except: string | null = null): Promise<Busy[]> {
  return [...await tx<Busy[]>`
    select starts_at as start, coalesce(ends_at, starts_at + interval '1 hour') as end from appointments
    where location_id = ${locationId} and status not in ('cancelled', 'invalid') and starts_at < ${to} and coalesce(ends_at, starts_at + interval '1 hour') > ${from}
      and (${host}::text is null or assigned_ghl_user_id is null or assigned_ghl_user_id = ${host}) and id is distinct from ${except}::uuid
    union all
    select starts_at, coalesce(ends_at, starts_at + interval '1 hour') from work_orders
    where location_id = ${locationId} and status not in ('cancelled', 'completed') and starts_at < ${to} and coalesce(ends_at, starts_at + interval '1 hour') > ${from}
      and (${host}::text is null or assigned_ghl_user_id is null or assigned_ghl_user_id = ${host})`];
}

/** Held while a time is checked and saved, so two people can never take the same one. */
export const lockCalendar = (tx: Tx, locationId: string) => tx`select pg_advisory_xact_lock(hashtextextended(${"calendar:" + locationId}, 0))`;

async function slotsFor(tx: Tx, locationId: string, timezone: string, s: ChannelSettings, now: Date): Promise<SlotDay[]> {
  const busy = await busyTimes(tx, locationId, now, new Date(now.getTime() + (s.bookingDaysAhead + 2) * 86400_000), s.bookingHost);
  return openSlots({ timezone, hours: s.bookingHours, minutes: s.bookingMinutes, gapMinutes: s.bookingGapMinutes, leadHours: s.bookingLeadHours, daysAhead: s.bookingDaysAhead, daysOff: s.bookingDaysOff }, busy, now);
}

type Page = { id: string; timezone: string; brand: Partial<Brand> | null; company: string; home: boolean };
const bySlug = async (tx: Tx, slug: string) => (await tx<Page[]>`select l.id, l.timezone, o.brand, coalesce(o.brand->>'displayName', o.name) as company, o.is_home as home
  from channel_settings s join locations l on l.id = s.location_id join organizations o on o.id = l.organization_id where s.booking_slug = ${slug} and s.booking_on`)[0];

/** What the public booking page shows. Null when there is no such page or it is switched off. */
export async function bookingPage(slug: string, now = new Date()) {
  return withSystem(async (tx) => {
    const l = await bySlug(tx, slug);
    if (!l) return null;
    const s = await loadChannels(tx, l.id), c = await loadCompany(tx, l.id);
    return { ...l, consent: textConsent(c), question: c.profile.concernsQuestion, title: s.bookingTitle, intro: s.bookingIntro, minutes: s.bookingMinutes, days: await slotsFor(tx, l.id, l.timezone, s, now) };
  });
}

export type BookingInput = Omit<Person, "source"> & { slug: string; startsAt: Date; smsConsent: boolean; ip: string | null };

export async function bookOnline(b: BookingInput, now = new Date()): Promise<{ token: string }> {
  const r = await withSystem(async (tx) => {
    const l = await bySlug(tx, b.slug);
    if (!l) throw new FlowError("Online booking is not available right now. Please call us.");
    await lockCalendar(tx, l.id);
    const s = await loadChannels(tx, l.id), c = await loadCompany(tx, l.id);
    const open = (await slotsFor(tx, l.id, l.timezone, s, now)).some((d) => d.times.includes(b.startsAt.toISOString()));
    if (!open) throw new FlowError("That time was just taken. Please pick another one.");
    const { id: contactId } = await findOrCreateContact(tx, l.id, { ...b, source: "Online booking" });
    const [{ n }] = await tx<{ n: number }[]>`select count(*)::int as n from appointments where contact_id = ${contactId} and starts_at > ${now} and status in ('booked', 'confirmed')`;
    if (n >= 3) throw new FlowError("We couldn't book that online. Please call us and we'll set it up.");
    const token = newToken();
    const [a] = await tx<{ id: string }[]>`
      insert into appointments (location_id, contact_id, title, kind, status, starts_at, ends_at, address, assigned_ghl_user_id, source, public_token)
      values (${l.id}, ${contactId}, 'Booked online', 'water_test', 'booked', ${b.startsAt}, ${new Date(b.startsAt.getTime() + s.bookingMinutes * 60_000)},
        ${[b.address, b.city, b.postalCode].filter(Boolean).join(", ")}, ${s.bookingHost}, 'steady_os', ${token}) returning id`;
    // The answer to the text message question, in the words they saw. It never undoes an earlier opt-out.
    await tx`insert into consent_records (contact_id, location_id, channel, status, method, evidence)
      select ${contactId}, ${l.id}, 'sms', ${b.smsConsent ? "granted" : "unknown"}, 'form', ${tx.json({ page: `/book/${b.slug}`, wording: textConsent(c), ip: b.ip })}
      where coalesce((select status from consent_records where contact_id = ${contactId} and channel in ('sms', 'all') order by recorded_at desc limit 1), 'unknown') = 'unknown'`;
    if (b.concerns) await tx`insert into internal_notes (location_id, contact_id, body) values (${l.id}, ${contactId}, ${`From online booking: ${b.concerns}`})`;
    await tx`insert into audit_log (organization_id, location_id, actor_kind, action, entity, entity_id, after)
      select organization_id, id, 'system', 'appointment.book_online', 'appointment', ${a.id}, ${tx.json({ startsAt: b.startsAt.toISOString() })} from locations where id = ${l.id}`;
    await advanceDeal(tx, l.id, contactId, "water_test_booked", null);
    const when = new Intl.DateTimeFormat("en-US", { timeZone: l.timezone, weekday: "long", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }).format(b.startsAt);
    await notifyTeam(tx, l.id, "appointments.edit", "appointment", `New ${words(c).visit} booked online`, when, "/appointments");
    await alertOwner(tx, l.id, "booking", `${words(c).Visit} booked: ${[b.firstName, b.lastName].filter(Boolean).join(" ")}, ${when}, ${[b.address, b.city].filter(Boolean).join(", ")}. ${b.phone ?? ""}`, now);
    return { token, locationId: l.id };
  });
  await enqueueRecompute(r.locationId);
  return { token: r.token };
}

/** The customer's own page for their visit. */
export async function openVisit(token: string) {
  return withSystem(async (tx) => {
    const [v] = await tx<{ location_id: string; kind: VisitKind; status: string; starts_at: Date; ends_at: Date | null; address: string | null; timezone: string; brand: Partial<Brand> | null; slug: string | null }[]>`
    select a.location_id, a.kind, a.status, a.starts_at, a.ends_at, a.address, l.timezone, o.brand, case when s.booking_on then s.booking_slug end as slug
    from appointments a join locations l on l.id = a.location_id join organizations o on o.id = l.organization_id left join channel_settings s on s.location_id = l.id where a.public_token = ${token}`;
    if (!v) return null;
    const c = await loadCompany(tx, v.location_id);
    return { ...v, company: c.name, home: c.home, label: visitKinds(c)[v.kind] };
  });
}

export async function cancelVisit(token: string, now = new Date()) {
  const loc = await withSystem(async (tx) => {
    const [a] = await tx<{ id: string; location_id: string; starts_at: Date; timezone: string }[]>`update appointments a set status = 'cancelled' from locations l
      where l.id = a.location_id and a.public_token = ${token} and a.status in ('booked', 'confirmed') and a.starts_at > ${now} returning a.id, a.location_id, a.starts_at, l.timezone`;
    if (!a) throw new FlowError("This visit can't be cancelled online any more. Please call us.");
    await tx`insert into audit_log (organization_id, location_id, actor_kind, action, entity, entity_id) select organization_id, id, 'system', 'appointment.cancel_online', 'appointment', ${a.id} from locations where id = ${a.location_id}`;
    await notifyTeam(tx, a.location_id, "appointments.edit", "appointment", "A customer cancelled their visit", localDay(a.starts_at, a.timezone), "/appointments");
    await alertOwner(tx, a.location_id, "booking", `${upper(withArticle(words(await loadCompany(tx, a.location_id)).visit))} was cancelled: ${new Intl.DateTimeFormat("en-US", { timeZone: a.timezone, weekday: "long", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }).format(a.starts_at)}.`, now);
    return a.location_id;
  });
  await enqueueRecompute(loc);
}
