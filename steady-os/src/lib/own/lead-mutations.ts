"use server";
/** Website form, Facebook page and owner alert settings, and the public question form. */
import { z } from "zod";
import { requireAction } from "@/lib/auth/context";
import { encrypt } from "@/lib/crypto";
import { withSystem, withUser } from "@/lib/db";
import { audit, fail, refresh, visitor, type Result } from "@/lib/backoffice/action";
import { FlowError, newToken } from "@/lib/backoffice/flow";
import { normalizePhone } from "@/lib/ghl/mappers";
import { SendError } from "@/lib/messaging/send";
import { ALERT_KINDS } from "@/lib/own/alert-kinds";
import { parseLead } from "@/lib/own/lead-form";
import { receiveWebsiteLead } from "@/lib/own/leads";
import { graph, metaReady } from "@/lib/own/meta";
import { loadChannels } from "@/lib/own/settings";

const leadsSchema = z.object({
  leadOn: z.boolean(), leadTitle: z.string().trim().min(1, "Give the button a title").max(80), alerts: z.array(z.enum(ALERT_KINDS as [string, ...string[]])),
  alertPhone: z.string().trim().transform((v) => (v ? normalizePhone(v) : null)).refine((v) => v === null || /^\+1[2-9]\d{9}$/.test(v), "Enter the cell number with its area code"),
});
export async function saveLeadSettings(input: z.input<typeof leadsSchema>): Promise<Result> {
  try {
    const ctx = await requireAction("settings.manage");
    const v = leadsSchema.parse(input);
    if (v.alerts.length && !v.alertPhone) throw new FlowError("Enter the cell number alerts should go to.");
    await withUser(ctx.userId, async (tx) => {
      const s = await loadChannels(tx, ctx.location.id);
      const row = { lead_on: v.leadOn, lead_title: v.leadTitle, lead_key: s.leadKey ?? (v.leadOn ? newToken() : null), alert_phone: v.alertPhone, alerts: v.alerts, updated_by: ctx.userId, updated_at: new Date() };
      await tx`insert into channel_settings ${tx({ location_id: ctx.location.id, ...row })} on conflict (location_id) do update set ${tx(row)}`;
      await audit(tx, ctx, "settings.leads", "location", ctx.location.id, v);
    });
    await refresh(ctx);
    return { ok: true, message: "Settings saved" };
  } catch (e) { return fail(e); }
}

const pageSchema = z.object({ pageId: z.string().trim().regex(/^\d{5,30}$/, "The page ID is a long number"), token: z.string().trim().min(20, "Paste the page access token").max(1000) });
/** Checks the page and its token with Facebook, asks Facebook to send its leads here, and only then saves them. */
export async function connectPage(input: z.input<typeof pageSchema>): Promise<Result> {
  try {
    const ctx = await requireAction("settings.manage");
    const v = pageSchema.parse(input);
    if (!metaReady()) throw new FlowError("Facebook can't be connected until the Facebook app secret is added.");
    if (ctx.location.isDemo) throw new FlowError("The demo location can't be connected to a real Facebook page.");
    let name: string;
    try {
      name = String((await graph("GET", v.pageId, { fields: "name", access_token: v.token })).name ?? "Facebook page");
      await graph("POST", `${v.pageId}/subscribed_apps`, { subscribed_fields: "leadgen", access_token: v.token });
    } catch (e) {
      throw e instanceof SendError ? new FlowError(`${e.message} Nothing was changed.`) : e;
    }
    await withSystem((tx) => {
      const row = { page_id: v.pageId, page_name: name.slice(0, 200), token_enc: encrypt(v.token), connected_at: new Date(), last_error: null };
      return tx`insert into meta_pages ${tx({ location_id: ctx.location.id, ...row })} on conflict (location_id) do update set ${tx(row)}`;
    }).catch((e: { code?: string }) => { throw e.code === "23505" ? new FlowError("Another company here already uses that Facebook page.") : e; });
    await withUser(ctx.userId, (tx) => audit(tx, ctx, "settings.meta_connect", "location", ctx.location.id, { pageId: v.pageId }));
    await refresh(ctx);
    return { ok: true, message: `${name} is connected` };
  } catch (e) { return fail(e); }
}
export async function disconnectPage(): Promise<Result> {
  try {
    const ctx = await requireAction("settings.manage");
    await withSystem((tx) => tx`delete from meta_pages where location_id = ${ctx.location.id}`);
    await withUser(ctx.userId, (tx) => audit(tx, ctx, "settings.meta_disconnect", "location", ctx.location.id, {}));
    await refresh(ctx);
    return { ok: true, message: "Facebook page removed. Its leads no longer come here." };
  } catch (e) { return fail(e); }
}

// ---------------------------------------------------------------- website visitors (no sign-in)
const askSchema = z.object({ key: z.string().regex(/^[\w-]{20,64}$/), name: z.string().trim().min(1, "Enter your name").max(160), phone: z.string().trim().max(40), email: z.string().trim().max(200), message: z.string().trim().min(1, "Write your question").max(2000), smsConsent: z.boolean(), page: z.string().max(1500), referrer: z.string().max(1500), website: z.string().max(200) });
export async function askPublic(input: z.input<typeof askSchema>): Promise<Result> {
  try {
    const ip = await visitor(6, "ask");
    const { key, smsConsent, ...v } = askSchema.parse(input);
    const lead = parseLead({ ...v, smsConsent: smsConsent ? "yes" : "no", wording: "ask" }, { ip, referer: null });
    if (lead) await receiveWebsiteLead(key, lead);
    return { ok: true, message: "Sent" };
  } catch (e) { return fail(e); }
}
