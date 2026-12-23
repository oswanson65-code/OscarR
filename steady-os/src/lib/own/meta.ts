import "server-only";
import { createHmac, timingSafeEqual } from "node:crypto";
import { decrypt } from "@/lib/crypto";
import { withSystem } from "@/lib/db";
import { env } from "@/lib/env";
import { normalizePhone } from "@/lib/ghl/mappers";
import { enqueue, enqueueRecompute } from "@/lib/jobs/queue";
import { SendError } from "@/lib/messaging/send";
import { receiveLead } from "@/lib/own/leads";
import { encryptionKey } from "@/lib/secrets";

/** Facebook and Instagram lead forms, straight from Meta: a webhook says a lead came in, and the page's token reads it. */
export const metaReady = () => !!env().META_APP_SECRET;

/** The word Meta sends back to prove the webhook address is ours. Made from our own key, so nobody has to invent one. */
export const metaVerifyToken = () => createHmac("sha256", encryptionKey()).update("meta-webhook-verify").digest("base64url").slice(0, 32);

export function fromMeta(raw: string, header: string | null): boolean {
  const secret = env().META_APP_SECRET;
  if (!secret || !header) return false;
  const a = Buffer.from(header), b = Buffer.from(`sha256=${createHmac("sha256", secret).update(raw, "utf8").digest("hex")}`);
  return a.length === b.length && timingSafeEqual(a, b);
}

type Any = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

/** Calls Meta with a page token. Only Meta's own reason ends up in the error, never the address, which holds the token. */
export async function graph(method: "GET" | "POST", path: string, params: Record<string, string>): Promise<Any> {
  const q = new URLSearchParams(params);
  let res: Response;
  try {
    res = await fetch(`${env().META_API_BASE}/${path}${method === "GET" ? `?${q}` : ""}`, { method, body: method === "POST" ? q : undefined, signal: AbortSignal.timeout(15_000) });
  } catch {
    throw new SendError("Facebook did not answer.", true);
  }
  const j = (await res.json().catch(() => ({}))) as Any;
  if (res.ok && !j.error) return j;
  if (j.error?.code === 190) throw new SendError("Facebook no longer accepts the page's access token. Add a new one in Settings.", false);
  throw new SendError(`Facebook refused: ${String(j.error?.message ?? res.status).slice(0, 200)}`, res.status >= 500 || res.status === 429 || j.error?.is_transient === true);
}

/** Queues every lead in a webhook. Meta repeats webhooks, so each lead is queued once. */
export async function receiveMetaWebhook(body: Any) {
  if (body?.object !== "page") return;
  const leads = ((body.entry ?? []) as Any[]).flatMap((e) => ((e.changes ?? []) as Any[]).filter((c) => c.field === "leadgen").map((c) => c.value as Any));
  for (const v of leads) {
    const leadId = String(v?.leadgen_id ?? ""), pageId = String(v?.page_id ?? "");
    if (!/^\d{5,30}$/.test(leadId)) continue;
    const [p] = await withSystem((tx) => tx<{ location_id: string }[]>`select location_id from meta_pages where page_id = ${pageId}`);
    if (p) await enqueue("meta.lead", { leadId, formId: v.form_id ? String(v.form_id) : null, adId: v.ad_id ? String(v.ad_id) : null }, { locationId: p.location_id, idempotencyKey: `meta.lead:${leadId}` });
  }
}

const KNOWN = new Set(["full_name", "first_name", "last_name", "email", "phone_number", "street_address", "city", "zip_code", "post_code"]);

/** Turns a lead form's answers into a person and a readable message. */
export function readMetaLead(fields: { name?: string; values?: unknown[] }[]) {
  const a = new Map(fields.map((f) => [String(f.name ?? ""), (f.values ?? []).map(String).join(", ").trim().slice(0, 500)]));
  const get = (...k: string[]) => k.map((x) => a.get(x)).find(Boolean) ?? null;
  const [first, ...rest] = (get("full_name") ?? "").split(/\s+/).filter(Boolean);
  const phone = normalizePhone(get("phone_number")), email = get("email")?.toLowerCase() ?? null;
  const extra = [...a].filter(([k, v]) => v && !KNOWN.has(k)).map(([k, v]) => `${k.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase())}: ${v}`);
  return {
    firstName: get("first_name") ?? first ?? null, lastName: get("last_name") ?? (rest.join(" ") || null), phone: phone && /^\+\d{8,15}$/.test(phone) ? phone : null, email: email && /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(email) ? email : null,
    address: get("street_address"), city: get("city"), postalCode: get("zip_code", "post_code")?.slice(0, 10) ?? null, message: ["Filled in a Facebook lead form.", ...extra].join("\n").slice(0, 3000),
  };
}

export async function fetchMetaLead(locationId: string, j: { leadId: string; formId: string | null; adId: string | null }) {
  const [p] = await withSystem((tx) => tx<{ token_enc: string }[]>`select token_enc from meta_pages where location_id = ${locationId}`);
  if (!p) return; // disconnected since
  try {
    const lead = await graph("GET", encodeURIComponent(j.leadId), { access_token: decrypt(p.token_enc) });
    const at = new Date(lead.created_time ?? NaN), adId = lead.ad_id ? String(lead.ad_id) : j.adId;
    await withSystem(async (tx) => {
      await receiveLead(tx, locationId, {
        ...readMetaLead(lead.field_data ?? []), source: "Facebook lead form", provider: "meta", providerId: j.leadId,
        touch: { source: "Facebook", medium: "lead form", campaign: null, adSet: null, ad: adId, page: null, referrer: null, utm: {}, clicks: {} },
      }, Number.isNaN(at.getTime()) || at.getTime() > Date.now() ? new Date() : at);
      await tx`update meta_pages set last_lead_at = now(), last_error = null where location_id = ${locationId}`;
    });
  } catch (e) {
    if (e instanceof SendError) await withSystem((tx) => tx`update meta_pages set last_error = ${e.message} where location_id = ${locationId}`);
    throw e;
  }
  await enqueueRecompute(locationId);
}
