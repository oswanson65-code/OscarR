/**
 * Pure mapping from GoHighLevel API / webhook payloads to Steady OS rows.
 * Kept free of I/O so it can be unit tested against recorded payloads.
 */
import { createHash } from "node:crypto";

type Any = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const str = (v: unknown) => (typeof v === "string" && v.trim() !== "" ? v.trim() : null);
const date = (v: unknown): Date | null => {
  if (v === null || v === undefined || v === "") return null;
  const d = typeof v === "number" ? new Date(v) : new Date(String(v));
  return Number.isNaN(d.getTime()) ? null : d;
};
const num = (v: unknown) => {
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) ? n : 0;
};

export type ContactRow = {
  ghl_id: string;
  first_name: string | null;
  last_name: string | null;
  email: string | null;
  phone: string | null;
  address1: string | null;
  city: string | null;
  state: string | null;
  postal_code: string | null;
  source: string | null;
  tags: string[];
  dnd: boolean;
  dnd_settings: Any | null;
  assigned_ghl_user_id: string | null;
  custom_fields: Any | null;
  ghl_created_at: Date | null;
  ghl_updated_at: Date | null;
  raw: Any;
};

export function mapContact(c: Any): ContactRow {
  return {
    ghl_id: String(c.id),
    first_name: str(c.firstName ?? c.firstNameLowerCase),
    last_name: str(c.lastName ?? c.lastNameLowerCase),
    email: str(c.email)?.toLowerCase() ?? null,
    phone: normalizePhone(str(c.phone)),
    address1: str(c.address1),
    city: str(c.city),
    state: str(c.state),
    postal_code: str(c.postalCode),
    source: str(c.source),
    tags: Array.isArray(c.tags) ? c.tags.map(String) : [],
    dnd: Boolean(c.dnd),
    dnd_settings: c.dndSettings ?? null,
    assigned_ghl_user_id: str(c.assignedTo),
    custom_fields: Array.isArray(c.customFields) || c.customFields ? c.customFields : null,
    ghl_created_at: date(c.dateAdded ?? c.createdAt),
    ghl_updated_at: date(c.dateUpdated ?? c.updatedAt),
    raw: c,
  };
}

export function normalizePhone(p: string | null): string | null {
  if (!p) return null;
  const digits = p.replace(/[^\d+]/g, "");
  if (/^\d{10}$/.test(digits)) return `+1${digits}`;
  if (/^1\d{10}$/.test(digits)) return `+${digits}`;
  return digits || null;
}

export type AttributionRow = {
  first_source: string | null; first_medium: string | null; first_campaign: string | null; first_ad_set: string | null;
  first_ad: string | null; first_landing_page: string | null; first_referrer: string | null; first_touch_at: Date | null;
  last_source: string | null; last_medium: string | null; last_campaign: string | null; last_ad: string | null;
  last_landing_page: string | null; last_touch_at: Date | null; utm: Any | null; click_ids: Any | null;
};

/** First touch comes from attributionSource, last touch from lastAttributionSource (falls back to first). */
export function mapAttribution(c: Any): AttributionRow | null {
  const first = c.attributionSource as Any | undefined;
  const last = (c.lastAttributionSource as Any | undefined) ?? first;
  if (!first && !last && !c.source) return null;
  const clickIds: Any = {};
  for (const k of ["gclid", "fbclid", "wbraid", "gbraid", "msclkid", "fbc", "fbp"]) {
    const v = first?.[k] ?? last?.[k];
    if (v) clickIds[k] = v;
  }
  const utm: Any = {};
  for (const k of ["utmSource", "utmMedium", "utmCampaign", "utmContent", "utmTerm", "utmKeyword", "utmMatchtype", "utmAdPosition"]) {
    const v = first?.[k];
    if (v) utm[k] = v;
  }
  return {
    first_source: str(first?.sessionSource ?? first?.utmSource ?? c.source),
    first_medium: str(first?.medium ?? first?.utmMedium),
    first_campaign: str(first?.campaign ?? first?.utmCampaign),
    first_ad_set: str(first?.adGroupId ?? first?.adSetId),
    first_ad: str(first?.adName ?? first?.adId ?? first?.utmContent),
    first_landing_page: str(first?.url),
    first_referrer: str(first?.referrer),
    first_touch_at: date(c.dateAdded),
    last_source: str(last?.sessionSource ?? last?.utmSource),
    last_medium: str(last?.medium ?? last?.utmMedium),
    last_campaign: str(last?.campaign ?? last?.utmCampaign),
    last_ad: str(last?.adName ?? last?.adId ?? last?.utmContent),
    last_landing_page: str(last?.url),
    last_touch_at: date(c.dateUpdated ?? c.dateAdded),
    utm: Object.keys(utm).length ? utm : null,
    click_ids: Object.keys(clickIds).length ? clickIds : null,
  };
}

export type OpportunityRow = {
  ghl_id: string;
  name: string | null;
  status: "open" | "won" | "lost" | "abandoned";
  monetary_value: number;
  ghl_pipeline_id: string | null;
  ghl_stage_id: string | null;
  ghl_contact_id: string | null;
  assigned_ghl_user_id: string | null;
  source: string | null;
  lost_reason: string | null;
  stage_entered_at: Date | null;
  ghl_created_at: Date | null;
  ghl_updated_at: Date | null;
  raw: Any;
};

export function mapOpportunity(o: Any): OpportunityRow {
  const status = ["open", "won", "lost", "abandoned"].includes(o.status) ? o.status : "open";
  return {
    ghl_id: String(o.id),
    name: str(o.name),
    status,
    monetary_value: num(o.monetaryValue),
    ghl_pipeline_id: str(o.pipelineId),
    ghl_stage_id: str(o.pipelineStageId),
    ghl_contact_id: str(o.contactId ?? o.contact?.id),
    assigned_ghl_user_id: str(o.assignedTo),
    source: str(o.source),
    lost_reason: str(o.lostReasonId),
    stage_entered_at: date(o.lastStageChangeAt ?? o.createdAt ?? o.dateAdded),
    ghl_created_at: date(o.createdAt ?? o.dateAdded),
    ghl_updated_at: date(o.updatedAt ?? o.dateUpdated),
    raw: o,
  };
}

/** Fields Steady OS writes back for an opportunity. The hash lets the webhook handler recognise our own echo. */
export function opportunityFieldsHash(f: { stageId?: string | null; status?: string | null; value?: number | null; assignedTo?: string | null }) {
  return createHash("sha256")
    .update(JSON.stringify([f.stageId ?? null, f.status ?? null, f.value ?? null, f.assignedTo ?? null]))
    .digest("hex");
}

export type AppointmentRow = {
  ghl_id: string;
  ghl_calendar_id: string | null;
  ghl_contact_id: string | null;
  title: string | null;
  status: "booked" | "confirmed" | "showed" | "noshow" | "cancelled" | "invalid";
  starts_at: Date;
  ends_at: Date | null;
  address: string | null;
  assigned_ghl_user_id: string | null;
  ghl_created_at: Date | null;
  ghl_updated_at: Date | null;
  deleted: boolean;
  raw: Any;
};

const APPT_STATUS: Record<string, AppointmentRow["status"]> = {
  new: "booked", booked: "booked", confirmed: "confirmed", showed: "showed", noshow: "noshow",
  cancelled: "cancelled", canceled: "cancelled", invalid: "invalid",
};

export function mapAppointment(a: Any): AppointmentRow | null {
  const starts = date(a.startTime);
  if (!a.id || !starts) return null;
  return {
    ghl_id: String(a.id),
    ghl_calendar_id: str(a.calendarId),
    ghl_contact_id: str(a.contactId),
    title: str(a.title),
    status: APPT_STATUS[String(a.appointmentStatus ?? a.status ?? "booked").toLowerCase()] ?? "booked",
    starts_at: starts,
    ends_at: date(a.endTime),
    address: str(a.address),
    assigned_ghl_user_id: str(a.assignedUserId),
    ghl_created_at: date(a.dateAdded),
    ghl_updated_at: date(a.dateUpdated),
    deleted: Boolean(a.deleted),
    raw: a,
  };
}

export type MessageRow = {
  ghl_id: string;
  ghl_conversation_id: string | null;
  ghl_contact_id: string | null;
  channel: string;
  direction: "inbound" | "outbound";
  body: string | null;
  subject: string | null;
  status: string | null;
  call_duration_seconds: number | null;
  sent_at: Date;
  raw: Any;
};

export function messageChannel(type: unknown): string {
  const t = String(type ?? "").toUpperCase().replace(/^TYPE_/, "");
  if (t.includes("SMS")) return "sms";
  if (t.includes("EMAIL")) return "email";
  if (t.includes("VOICEMAIL")) return "voicemail";
  if (t.includes("CALL")) return "call";
  if (t.includes("WEBCHAT") || t.includes("LIVE_CHAT")) return "webchat";
  if (t.includes("FACEBOOK") || t === "FB") return "facebook";
  if (t.includes("INSTAGRAM") || t === "IG") return "instagram";
  if (t.includes("GMB")) return "gmb";
  if (t.includes("WHATSAPP")) return "whatsapp";
  return "other";
}

export function mapMessage(m: Any): MessageRow | null {
  const id = m.id ?? m.messageId;
  if (!id) return null;
  const direction = String(m.direction ?? "").toLowerCase() === "inbound" ? "inbound" : "outbound";
  return {
    ghl_id: String(id),
    ghl_conversation_id: str(m.conversationId),
    ghl_contact_id: str(m.contactId),
    channel: messageChannel(m.messageType ?? m.type),
    direction,
    body: typeof m.body === "string" ? m.body : null,
    subject: str(m.meta?.email?.subject ?? m.subject),
    status: str(m.status),
    call_duration_seconds: m.callDuration ? Number(m.callDuration) : (m.meta?.call?.duration ? Number(m.meta.call.duration) : null),
    sent_at: date(m.dateAdded) ?? new Date(),
    raw: m,
  };
}

/** Best-effort mapping of a GoHighLevel stage name onto the 16 Steady OS reporting stages. Owners can override it in Settings. */
export const STEADY_STAGES = [
  ["new_lead", "New lead"],
  ["attempting_contact", "Attempting contact"],
  ["contacted", "Contacted"],
  ["qualified", "Qualified"],
  ["water_test_booked", "Water test booked"],
  ["appointment_confirmed", "Appointment confirmed"],
  ["water_test_completed", "Water test completed"],
  ["estimate_sent", "Estimate sent"],
  ["follow_up_required", "Follow-up required"],
  ["financing_pending", "Financing pending"],
  ["closed_won", "Closed won"],
  ["installation_scheduled", "Installation scheduled"],
  ["installation_completed", "Installation completed"],
  ["active_customer", "Active customer"],
  ["closed_lost", "Closed lost"],
  ["long_term_nurture", "Long-term nurture"],
] as const;
export type SteadyStage = (typeof STEADY_STAGES)[number][0];

export function guessSteadyStage(name: string): SteadyStage | null {
  const n = name.toLowerCase().replace(/[^a-z ]/g, " ").replace(/\s+/g, " ").trim();
  const rules: [RegExp, SteadyStage][] = [
    [/^new( lead)?$|new lead|^lead$/, "new_lead"],
    // Installation stages first, so "Installation booked" is not read as a booked water test.
    [/install.*(scheduled|booked|set)/, "installation_scheduled"],
    [/install.*(complete|done)/, "installation_completed"],
    [/attempt/, "attempting_contact"],
    [/^contacted|^contact made/, "contacted"],
    [/qualif/, "qualified"],
    [/confirm/, "appointment_confirmed"],
    [/(test|appointment|consult).*(booked|scheduled|set)|booked/, "water_test_booked"],
    [/(test|appointment|consult).*(complete|done|held)/, "water_test_completed"],
    [/estimate|proposal|quote/, "estimate_sent"],
    [/follow/, "follow_up_required"],
    [/financ/, "financing_pending"],
    [/past customer|cold lead|win ?back|reactivat/, "long_term_nurture"],
    [/active customer|customer/, "active_customer"],
    [/won|sold|closed won/, "closed_won"],
    [/lost|closed lost|dead/, "closed_lost"],
    [/nurture|long term/, "long_term_nurture"],
  ];
  for (const [re, stage] of rules) if (re.test(n)) return stage;
  return null;
}

/** How well a pipeline covers the sale from new lead to won. The highest score becomes the main pipeline. */
export function mainPipelineScore(name: string, stages: string[]): number {
  const steps = new Set(stages.map(guessSteadyStage));
  const core: SteadyStage[] = ["new_lead", "contacted", "water_test_booked", "water_test_completed", "estimate_sent", "closed_won"];
  const score = core.filter((s) => steps.has(s)).length;
  return /example|reactivat|win ?back|marketing/i.test(name) ? score - 6 : score;
}
