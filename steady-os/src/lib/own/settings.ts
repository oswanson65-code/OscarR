import "server-only";
import { loadCompany } from "@/lib/company/load";
import { words, type Company } from "@/lib/company/profile";
import type { Tx } from "@/lib/db";
import { env } from "@/lib/env";
import type { AlertKind } from "@/lib/own/alert-kinds";
import { SCHEDULE_IDS, type ScheduleId } from "@/lib/own/schedules";
import { DEFAULT_HOURS, type Hours } from "@/lib/own/slots";
import { followupConfig, type FollowupConfig } from "@/lib/own/schedules";

export type ChannelSettings = {
  smsVia: "gohighlevel" | "twilio" | "flyra"; emailVia: "gohighlevel" | "resend"; phoneNumber: string | null; forwardTo: string | null; missedCallText: string;
  emailFrom: string | null; emailReplyTo: string | null; mailingAddress: string;
  bookingOn: boolean; bookingSlug: string | null; bookingTitle: string; bookingIntro: string; bookingHost: string | null; bookingMinutes: number; bookingGapMinutes: number; bookingLeadHours: number; bookingDaysAhead: number; bookingHours: Hours; bookingDaysOff: string[];
  followupMode: "off" | "approve" | "auto"; followups: FollowupConfig;
  pipelineVia: "gohighlevel" | "steady_os"; leadOn: boolean; leadKey: string | null; leadTitle: string; alertPhone: string | null; alerts: AlertKind[];
};

/** What the public pages say until someone changes it. */
export const standardWords = (c: Company) => ({ bookingTitle: `Book your ${words(c).freeVisit}`, bookingIntro: c.profile.bookingIntro, leadTitle: `Ask us about ${words(c).topic}` });

/** A location's channel settings. Until something is saved, everything stays with GoHighLevel and off. */
export async function loadChannels(tx: Tx, locationId: string): Promise<ChannelSettings> {
  const [r] = await tx<Record<string, never>[]>`select *, booking_days_off::text[] as days_off from channel_settings where location_id = ${locationId}`;
  const s = (r ?? {}) as Record<string, unknown>;
  const c = await loadCompany(tx, locationId);
  const std = standardWords(c);
  const hours = s.booking_hours as Hours | undefined;
  return {
    smsVia: (s.sms_via as ChannelSettings["smsVia"]) ?? "gohighlevel", emailVia: (s.email_via as ChannelSettings["emailVia"]) ?? "gohighlevel",
    phoneNumber: (s.phone_number as string) ?? null, forwardTo: (s.forward_to as string) ?? null, missedCallText: (s.missed_call_text as string) ?? "",
    emailFrom: (s.email_from as string) ?? null, emailReplyTo: (s.email_reply_to as string) ?? null, mailingAddress: (s.mailing_address as string) ?? "",
    bookingOn: (s.booking_on as boolean) ?? false, bookingSlug: (s.booking_slug as string) ?? null, bookingTitle: (s.booking_title as string) ?? std.bookingTitle,
    bookingIntro: (s.booking_intro as string) ?? std.bookingIntro, bookingHost: (s.booking_host as string) ?? null, bookingMinutes: (s.booking_minutes as number) ?? 60, bookingGapMinutes: (s.booking_gap_minutes as number) ?? 30,
    bookingLeadHours: (s.booking_lead_hours as number) ?? 4, bookingDaysAhead: (s.booking_days_ahead as number) ?? 21,
    bookingHours: hours && Object.keys(hours).length ? hours : DEFAULT_HOURS,
    bookingDaysOff: (s.days_off as string[]) ?? [],
    followupMode: (s.followup_mode as ChannelSettings["followupMode"]) ?? "off", followups: followupConfig(s.followups, c),
    pipelineVia: (s.pipeline_via as ChannelSettings["pipelineVia"]) ?? "gohighlevel", leadOn: (s.lead_on as boolean) ?? false, leadKey: (s.lead_key as string) ?? null, leadTitle: (s.lead_title as string) ?? std.leadTitle,
    alertPhone: (s.alert_phone as string) ?? null, alerts: (s.alerts as AlertKind[]) ?? [],
  };
}

/** Schedules Steady CRM is running here, so older automatic messages about the same thing stay quiet. */
export const activeSchedules = (s: ChannelSettings): Set<ScheduleId> => new Set(s.followupMode === "off" ? [] : SCHEDULE_IDS.filter((id) => s.followups[id].on));

export const twilioReady = () => !!(env().TWILIO_ACCOUNT_SID && env().TWILIO_AUTH_TOKEN);
export const resendReady = () => !!env().RESEND_API_KEY;
