"use server";
/**
 * Booking, follow-up and phone settings, visits staff add by hand, and the few actions a customer takes from a public
 * page. Staff actions check the permission on the server and only touch the active location.
 */
import { z } from "zod";
import { requireAction } from "@/lib/auth/context";
import { withSystem, withUser } from "@/lib/db";
import { audit, fail, refresh, visitor, type Result } from "@/lib/backoffice/action";
import { advanceDeal, FlowError, newToken } from "@/lib/backoffice/flow";
import { flyraOn } from "@/lib/flyra/client";
import { normalizePhone } from "@/lib/ghl/mappers";
import { connectNumber } from "@/lib/messaging/twilio";
import { bookOnline, busyTimes, cancelVisit, lockCalendar } from "@/lib/own/booking";
import { unsubscribe } from "@/lib/own/contacts";
import { SCHEDULE_IDS, STEP_COUNT } from "@/lib/own/schedules";
import { loadChannels, resendReady, twilioReady } from "@/lib/own/settings";
import { localToUtc } from "@/lib/own/slots";

const clock = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Pick a time");
const usPhone = (what: string) => z.string().trim().transform((v) => (v ? normalizePhone(v) : null)).refine((v) => v === null || /^\+1[2-9]\d{9}$/.test(v), `Enter ${what} with its area code`);
const text = z.string().trim().max(600, "Keep each message under 600 characters");
const whole = (min: number, max: number, what: string) => z.coerce.number({ message: `Enter ${what}` }).int(`Use a whole number for ${what}`).min(min, `Enter ${what} of at least ${min}`).max(max, `Enter ${what} of at most ${max}`);

const channelsSchema = z.object({
  smsVia: z.enum(["gohighlevel", "twilio", "flyra"]), emailVia: z.enum(["gohighlevel", "resend"]), phoneNumber: usPhone("the business number"), forwardTo: usPhone("the cell number"), missedCallText: text,
  emailFrom: z.string().trim().max(200).refine((v) => v === "" || /^([^<>"]+<[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+>|[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+)$/.test(v), "Enter the sending address like Company <hello@example.com>"),
  emailReplyTo: z.union([z.literal(""), z.string().trim().email("Enter a valid reply address")]), mailingAddress: z.string().trim().max(300),
  bookingOn: z.boolean(), bookingSlug: z.string().trim().toLowerCase().max(60).refine((v) => v === "" || /^[a-z0-9]+(-[a-z0-9]+)*$/.test(v) && v.length >= 3, "Use letters, numbers and dashes for the booking address"),
  bookingTitle: z.string().trim().min(1, "Give the booking page a title").max(120), bookingIntro: z.string().trim().max(400),
  bookingHost: z.string().max(80), bookingMinutes: whole(15, 480, "a visit length"), bookingGapMinutes: whole(0, 240, "a travel time"), bookingLeadHours: whole(0, 168, "a notice period"), bookingDaysAhead: whole(1, 90, "how many days ahead"),
  bookingHours: z.record(z.string().regex(/^[0-6]$/), z.tuple([clock, clock]).refine(([a, b]) => a < b, "Closing time has to be after opening time")),
  bookingDaysOff: z.array(z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Pick a date")).max(100, "That is too many days off").transform((d) => [...new Set(d)].sort()),
  followupMode: z.enum(["off", "approve", "auto"]), followups: z.object(Object.fromEntries(SCHEDULE_IDS.map((id) => [id, z.object({ on: z.boolean(), texts: z.array(text.min(1, "Messages can't be empty")).length(STEP_COUNT[id]) })])) as Record<(typeof SCHEDULE_IDS)[number], z.ZodObject<{ on: z.ZodBoolean; texts: z.ZodArray<z.ZodString> }>>),
});

export async function saveChannels(input: z.input<typeof channelsSchema>): Promise<Result> {
  try {
    const ctx = await requireAction("settings.manage");
    const v = channelsSchema.parse(input);
    if (v.smsVia === "twilio" && !twilioReady()) throw new FlowError("Texts can't move to Twilio until the Twilio account keys are added.");
    if (v.smsVia === "twilio" && !v.phoneNumber) throw new FlowError("Enter your Twilio number before moving texts to it.");
    if (v.smsVia === "flyra" && !(await withSystem((tx) => flyraOn(tx, ctx.location.id)))) throw new FlowError("Connect Flyra on the Integrations page before moving texts to it.");
    if (v.emailVia === "resend" && !resendReady()) throw new FlowError("Email can't move to Resend until the Resend key is added.");
    if (v.emailVia === "resend" && (!v.emailFrom || !v.mailingAddress)) throw new FlowError("Email needs a sending address and your mailing address. The law requires the mailing address on business email.");
    if (v.bookingOn && !v.bookingSlug) throw new FlowError("Choose a web address for the booking page.");
    if (v.bookingOn && Object.keys(v.bookingHours).length === 0) throw new FlowError("Choose at least one day for bookings.");
    const old = await withUser(ctx.userId, (tx) => loadChannels(tx, ctx.location.id));
    if (v.phoneNumber && twilioReady() && !ctx.location.isDemo && (v.phoneNumber !== old.phoneNumber || (v.smsVia === "twilio" && old.smsVia !== "twilio"))) {
      const problem = await connectNumber(v.phoneNumber);
      if (problem) throw new FlowError(`${problem} Nothing was changed.`);
    }
    // A schedule only covers people who come in after it was turned on, so switching one on never messages old leads.
    const now = new Date().toISOString();
    const followups = Object.fromEntries(SCHEDULE_IDS.map((id) => {
      const was = old.followups[id];
      const active = v.followupMode !== "off" && v.followups[id].on;
      return [id, { ...v.followups[id], since: active ? (old.followupMode !== "off" && was.on && was.since) || now : null }];
    }));
    const row = {
      sms_via: v.smsVia, email_via: v.emailVia, phone_number: v.phoneNumber, forward_to: v.forwardTo, missed_call_text: v.missedCallText, email_from: v.emailFrom || null, email_reply_to: v.emailReplyTo || null,
      mailing_address: v.mailingAddress, booking_on: v.bookingOn, booking_slug: v.bookingSlug || null, booking_title: v.bookingTitle, booking_intro: v.bookingIntro, booking_host: v.bookingHost || null, booking_minutes: v.bookingMinutes, booking_gap_minutes: v.bookingGapMinutes,
      booking_lead_hours: v.bookingLeadHours, booking_days_ahead: v.bookingDaysAhead, followup_mode: v.followupMode, updated_by: ctx.userId, updated_at: new Date(),
    };
    await withUser(ctx.userId, async (tx) => {
      const full = { ...row, booking_hours: tx.json(v.bookingHours), booking_days_off: v.bookingDaysOff, followups: tx.json(followups) };
      await tx`insert into channel_settings ${tx({ location_id: ctx.location.id, ...full })} on conflict (location_id) do update set ${tx(full)}`;
      await audit(tx, ctx, "settings.channels", "location", ctx.location.id, { ...v, followups });
    }).catch((e: { code?: string; constraint_name?: string }) => {
      if (e.code === "23505") throw new FlowError(e.constraint_name?.includes("phone") ? "Another company here already uses that phone number." : "That booking address is taken. Try another one.");
      throw e;
    });
    await refresh(ctx);
    return { ok: true, message: "Settings saved" };
  } catch (e) { return fail(e); }
}

// ---------------------------------------------------------------- visits
const visitSchema = z.object({
  id: z.string().uuid().nullable(), contactId: z.string({ message: "Pick a customer" }).uuid("Pick a customer"), kind: z.enum(["water_test", "installation", "service", "other"]),
  day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Pick a date"), time: clock, minutes: whole(15, 720, "a length"), address: z.string().trim().max(300), person: z.string().max(80), overlapOk: z.boolean(),
});

/** Adds a visit, or moves one that was made here. Visits from GoHighLevel are changed there. */
export async function saveVisit(input: z.input<typeof visitSchema>): Promise<Result> {
  try {
    const ctx = await requireAction("appointments.edit");
    const v = visitSchema.parse(input);
    const [h, m] = v.time.split(":").map(Number);
    const start = localToUtc(v.day, h * 60 + m, ctx.location.timezone), end = new Date(start.getTime() + v.minutes * 60_000);
    await withSystem(async (tx) => {
      const loc = ctx.location.id;
      const [c] = await tx`select 1 from contacts where id = ${v.contactId} and location_id = ${loc}`;
      if (!c) throw new FlowError("Customer not found.");
      if (v.person && !(await tx`select 1 from ghl_users where location_id = ${loc} and ghl_id = ${v.person}`).length) throw new FlowError("That team member is not in this location.");
      await lockCalendar(tx, loc);
      if (!v.overlapOk && (await busyTimes(tx, loc, start, end, v.person || null, v.id)).length) throw new FlowError("Something else is already booked at that time. Pick another time, or tick the box to book it anyway.");
      const row = { contact_id: v.contactId, kind: v.kind, starts_at: start, ends_at: end, address: v.address || null, assigned_ghl_user_id: v.person || null };
      let id = v.id;
      if (id) {
        // A new time needs a new yes from the customer.
        const [a] = await tx`update appointments set ${tx(row)}, status = case when starts_at <> ${start} or status in ('cancelled', 'noshow') then 'booked' else status end where id = ${id} and location_id = ${loc} and source = 'steady_os' returning id`;
        if (!a) throw new FlowError("This visit is managed in GoHighLevel. Change it there.");
      } else {
        [{ id }] = await tx<{ id: string }[]>`insert into appointments ${tx({ ...row, location_id: loc, source: "steady_os", public_token: newToken() })} returning id`;
        if (v.kind === "water_test") await advanceDeal(tx, loc, v.contactId, "water_test_booked", null);
      }
      await tx`insert into audit_log (organization_id, location_id, actor_id, actor_kind, action, entity, entity_id, after)
        values (${ctx.location.organizationId}, ${loc}, ${ctx.userId}, 'user', ${v.id ? "appointment.update" : "appointment.create"}, 'appointment', ${id}, ${tx.json({ kind: v.kind, startsAt: start.toISOString() })})`;
    });
    await refresh(ctx);
    return { ok: true, message: v.id ? "Visit updated" : "Visit booked" };
  } catch (e) { return fail(e); }
}

const VISIT_STATUS = { confirmed: "Marked as confirmed", showed: "Marked as done", noshow: "Marked as a no-show", cancelled: "Visit cancelled" } as const;
export async function setVisitStatus(id: string, to: keyof typeof VISIT_STATUS): Promise<Result> {
  try {
    const ctx = await requireAction("appointments.edit");
    const v = z.object({ id: z.string().uuid(), to: z.enum(["confirmed", "showed", "noshow", "cancelled"]) }).parse({ id, to });
    await withUser(ctx.userId, async (tx) => {
      const [a] = await tx`update appointments set status = ${v.to} where id = ${v.id} and location_id = ${ctx.location.id} and source = 'steady_os' returning id`;
      if (!a) throw new FlowError("This visit is managed in GoHighLevel. Change it there.");
      await audit(tx, ctx, "appointment.status", "appointment", v.id, { to: v.to });
    });
    await refresh(ctx);
    return { ok: true, message: VISIT_STATUS[v.to] };
  } catch (e) { return fail(e); }
}

// ---------------------------------------------------------------- customers (no sign-in)
const token = z.string().regex(/^[\w-]{20,64}$/);
const bookSchema = z.object({
  slug: z.string().max(60), startsAt: z.string().datetime("Pick a time"), firstName: z.string().trim().min(1, "Enter your first name").max(80), lastName: z.string().trim().max(80),
  phone: usPhone("your phone number").refine((v) => v !== null, "Enter your phone number"), email: z.string().trim().toLowerCase().email("Enter a valid email").max(200),
  address: z.string().trim().min(3, "Enter the address for the visit").max(200), city: z.string().trim().min(2, "Enter your city").max(80), postalCode: z.string().trim().regex(/^\d{5}$/, "Enter a 5-digit ZIP code"),
  concerns: z.string().trim().max(1000), smsConsent: z.boolean(), website: z.string().max(200),
});
export async function bookPublicVisit(input: z.input<typeof bookSchema>): Promise<Result> {
  try {
    const ip = await visitor(6, "book");
    const v = bookSchema.parse(input);
    if (v.website) return { ok: false, error: "We couldn't book that online. Please call us." }; // hidden field only bots fill in
    const r = await bookOnline({ ...v, startsAt: new Date(v.startsAt), ip });
    return { ok: true, message: "You're booked!", href: `/b/${r.token}` };
  } catch (e) { return fail(e); }
}
export async function cancelPublicVisit(input: string): Promise<Result> {
  try {
    await visitor();
    await cancelVisit(token.parse(input));
    return { ok: true, message: "Your visit is cancelled." };
  } catch (e) { return fail(e); }
}
export async function unsubscribePublic(input: string): Promise<Result> {
  try {
    await visitor();
    if (!(await unsubscribe(token.parse(input)))) throw new FlowError("This link is not valid any more.");
    return { ok: true, message: "Done. We won't email you again." };
  } catch (e) { return fail(e); }
}
