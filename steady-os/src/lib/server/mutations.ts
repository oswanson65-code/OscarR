"use server";
/**
 * Server actions shared by the CRM screens. Every action: checks the permission on the server, validates input
 * with Zod, runs as the signed-in user (so RLS applies), writes an audit entry, and queues any GoHighLevel write.
 */
import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { z } from "zod";
import { requireAction, AuthzError } from "@/lib/auth/context";
import { withSystem, withUser } from "@/lib/db";
import { enqueue, enqueueRecompute } from "@/lib/jobs/queue";
import { queueDeal, queueLead } from "@/lib/flyra/push";
import { ensureConversation } from "@/lib/ghl/store";
import { connected } from "@/lib/own/contacts";
import { ownsPipeline } from "@/lib/own/pipeline";
import { loadChannels } from "@/lib/own/settings";
import { normalizePhone } from "@/lib/ghl/mappers";

export type ActionResult = { ok: true; message?: string } | { ok: false; error: string };

async function ip() {
  return (await headers()).get("x-forwarded-for")?.split(",")[0]?.trim() ?? null;
}

function fail(e: unknown): ActionResult {
  if (e instanceof AuthzError) return { ok: false, error: e.message };
  if (e instanceof z.ZodError) return { ok: false, error: e.issues.map((i) => i.message).join(". ") };
  console.error(e);
  return { ok: false, error: "Something went wrong. Nothing was changed." };
}

const leadSchema = z.object({
  firstName: z.string().trim().min(1, "First name is required").max(80),
  lastName: z.string().trim().max(80).optional().default(""),
  email: z.string().trim().email("Enter a valid email").max(200).optional().or(z.literal("")),
  phone: z.string().trim().max(30).optional().default(""),
  postalCode: z.string().trim().max(10).optional().default(""),
  source: z.string().trim().max(80).optional().default("Manual entry"),
  concerns: z.string().trim().max(2000).optional().default(""),
  smsConsent: z.enum(["on"]).optional(),
}).refine((v) => v.email || v.phone, { message: "Enter a phone number or an email" });

export async function createLead(_: ActionResult | null, form: FormData): Promise<ActionResult> {
  try {
    const ctx = await requireAction("leads.edit");
    const v = leadSchema.parse(Object.fromEntries(form));
    const phone = normalizePhone(v.phone || null);
    const email = v.email ? v.email.toLowerCase() : null;
    const push = !ctx.location.isDemo && await withSystem((tx) => connected(tx, ctx.location.id));
    const id = await withUser(ctx.userId, async (tx) => {
      const [dupe] = await tx<{ id: string }[]>`
        select id from contacts where location_id = ${ctx.location.id}
          and ((${email}::text is not null and email = ${email}) or (${phone}::text is not null and phone = ${phone})) limit 1`;
      if (dupe) return { dupe: dupe.id };
      const [c] = await tx<{ id: string }[]>`
        insert into contacts (organization_id, location_id, first_name, last_name, email, phone, postal_code, source, customer_concerns, sync_state, ghl_created_at)
        values (${ctx.location.organizationId}, ${ctx.location.id}, ${v.firstName}, ${v.lastName || null}, ${email}, ${phone},
          ${v.postalCode || null}, ${v.source || "Manual entry"}, ${v.concerns || null}, ${push ? "pending_push" : "local_only"}, now())
        returning id`;
      if (v.smsConsent) {
        await tx`insert into consent_records (contact_id, location_id, channel, status, method, recorded_by, evidence)
          values (${c.id}, ${ctx.location.id}, 'sms', 'granted', 'manual', ${ctx.userId}, ${tx.json({ note: "Recorded by staff when creating the lead" })})`;
      }
      await tx`select write_audit(${ctx.location.id}, 'contact.create', 'contact', ${c.id}, null, ${tx.json({ firstName: v.firstName, source: v.source })}, ${await ip()})`;
      return { id: c.id };
    });
    if ("dupe" in id) return { ok: false, error: "A contact with that phone or email already exists. Open it from search instead." };
    if (push) await enqueue("ghl.push.contact", { contactId: id.id }, { locationId: ctx.location.id, idempotencyKey: `push.contact:${id.id}` });
    if (!ctx.location.isDemo) await withSystem((tx) => queueLead(tx, ctx.location.id, id.id));
    await enqueueRecompute(ctx.location.id);
    revalidatePath("/leads");
    return { ok: true, message: "Lead created" + (ctx.location.isDemo ? " (demo location, not sent to GoHighLevel)" : push ? " and queued for GoHighLevel" : "") };
  } catch (e) {
    return fail(e);
  }
}

export async function logContactAttempt(contactId: string, outcome: "no_answer" | "left_voicemail" | "reached"): Promise<ActionResult> {
  try {
    const ctx = await requireAction("leads.edit");
    const id = z.string().uuid().parse(contactId);
    z.enum(["no_answer", "left_voicemail", "reached"]).parse(outcome);
    const label = { no_answer: "Call attempt: no answer", left_voicemail: "Call attempt: left voicemail", reached: "Call: reached the customer" }[outcome];
    await withUser(ctx.userId, async (tx) => {
      const [c] = await tx<{ location_id: string }[]>`select location_id from contacts where id = ${id} and location_id = ${ctx.location.id}`;
      if (!c) throw new AuthzError("Contact not found.");
      await tx`insert into internal_notes (location_id, contact_id, body, author_id) values (${c.location_id}, ${id}, ${label}, ${ctx.userId})`;
      await tx`insert into contact_attempts (location_id, contact_id, outcome, author_id) values (${c.location_id}, ${id}, ${outcome}, ${ctx.userId})`;
      await tx`update contacts set first_contacted_at = coalesce(first_contacted_at, now()) where id = ${id}`;
      // The call this contact was on the list for has been made.
      await tx`update tasks set status = 'done', completed_by = ${ctx.userId}, completed_at = now()
        where contact_id = ${id} and status in ('open', 'snoozed') and kind in ('new_lead', 'call_again', 'missed_call', 'hot_lead')`;
      await tx`select write_audit(${c.location_id}, 'contact.attempt', 'contact', ${id}, null, ${tx.json({ outcome })}, ${await ip()})`;
    });
    await enqueueRecompute(ctx.location.id);
    revalidatePath("/leads");
    revalidatePath("/actions");
    revalidatePath(`/customers/${id}`);
    return { ok: true, message: outcome === "reached" ? "Logged: reached" : "Logged. They come back on the list for the next call." };
  } catch (e) {
    return fail(e);
  }
}

/** Sets a contact aside as "not a lead" (or brings it back). Nothing changes in GoHighLevel. */
export async function setLeadStatus(contactId: string, isLead: boolean): Promise<ActionResult> {
  try {
    const ctx = await requireAction("leads.edit");
    const id = z.string().uuid().parse(contactId);
    const next = z.boolean().parse(isLead) ? "lead" : "not_lead";
    await withUser(ctx.userId, async (tx) => {
      const [c] = await tx<{ location_id: string; lifecycle: string }[]>`select location_id, lifecycle from contacts where id = ${id} and location_id = ${ctx.location.id} for update`;
      if (!c) throw new AuthzError("Contact not found.");
      if (c.lifecycle === "archived") throw new AuthzError("This contact was deleted in GoHighLevel.");
      await tx`update contacts set lifecycle = ${next}, lifecycle_source = 'manual', lifecycle_reason = ${isLead ? null : "Set by your team"} where id = ${id}`;
      if (!isLead) {
        await tx`update tasks set status = 'dismissed', completed_at = now() where contact_id = ${id} and status in ('open', 'snoozed')`;
      }
      await tx`select write_audit(${c.location_id}, 'contact.lifecycle', 'contact', ${id}, ${tx.json({ lifecycle: c.lifecycle })}, ${tx.json({ lifecycle: next })}, ${await ip()})`;
    });
    await enqueueRecompute(ctx.location.id);
    for (const p of ["/leads", "/actions", "/dashboard", "/conversations", `/customers/${id}`]) revalidatePath(p);
    return { ok: true, message: isLead ? "Moved back to leads" : "Set aside. It no longer counts as a lead." };
  } catch (e) {
    return fail(e);
  }
}

const spendSchema = z.object({
  month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, "Pick a month"),
  source: z.string().trim().min(1, "Pick a source").max(80),
  campaign: z.string().trim().max(120).default(""),
  amount: z.coerce.number({ message: "Enter an amount" }).min(0, "Spend can't be negative").max(10_000_000),
});

/** Saves what a lead source cost in one month. Saving the same source, campaign and month again replaces it. */
export async function saveSpend(input: z.input<typeof spendSchema>): Promise<ActionResult> {
  try {
    const ctx = await requireAction("marketing.view");
    const v = spendSchema.parse(input);
    await withUser(ctx.userId, async (tx) => {
      await tx`insert into marketing_spend (location_id, month, source, campaign, amount, updated_by)
        values (${ctx.location.id}, ${`${v.month}-01`}, ${v.source}, ${v.campaign}, ${v.amount}, ${ctx.userId})
        on conflict (location_id, month, source, campaign) do update set amount = excluded.amount, updated_by = excluded.updated_by, updated_at = now()`;
      await tx`select write_audit(${ctx.location.id}, 'marketing.spend', 'marketing_spend', ${v.source}, null, ${tx.json(v)}, ${await ip()})`;
    });
    revalidatePath("/sources");
    revalidatePath("/dashboard");
    return { ok: true, message: "Spend saved" };
  } catch (e) {
    return fail(e);
  }
}

export async function deleteSpend(id: string): Promise<ActionResult> {
  try {
    const ctx = await requireAction("marketing.view");
    const rid = z.string().uuid().parse(id);
    await withUser(ctx.userId, async (tx) => {
      const [r] = await tx<{ source: string; month: string; amount: number }[]>`
        delete from marketing_spend where id = ${rid} and location_id = ${ctx.location.id} returning source, month::text, amount::float`;
      if (!r) throw new AuthzError("That entry is already gone.");
      await tx`select write_audit(${ctx.location.id}, 'marketing.spend_delete', 'marketing_spend', ${rid}, ${tx.json(r)}, null, ${await ip()})`;
    });
    revalidatePath("/sources");
    revalidatePath("/dashboard");
    return { ok: true, message: "Entry removed" };
  } catch (e) {
    return fail(e);
  }
}

export async function assignContact(contactId: string, ghlUserId: string | null): Promise<ActionResult> {
  try {
    const ctx = await requireAction("leads.edit");
    const id = z.string().uuid().parse(contactId);
    const owner = ghlUserId ? z.string().max(64).parse(ghlUserId) : null;
    const pushed = await withUser(ctx.userId, async (tx) => {
      const [before] = await tx<{ assigned_ghl_user_id: string | null; ghl_id: string | null; location_id: string }[]>`
        select assigned_ghl_user_id, ghl_id, location_id from contacts where id = ${id} and location_id = ${ctx.location.id}`;
      if (!before) throw new AuthzError("Contact not found.");
      if (owner) {
        const [u] = await tx`select 1 from ghl_users where location_id = ${before.location_id} and ghl_id = ${owner} and active`;
        if (!u) throw new AuthzError("That team member is not in this location.");
      }
      await tx`update contacts set assigned_ghl_user_id = ${owner} where id = ${id}`;
      await tx`select write_audit(${before.location_id}, 'contact.assign', 'contact', ${id}, ${tx.json({ owner: before.assigned_ghl_user_id })}, ${tx.json({ owner })}, ${await ip()})`;
      return !!before.ghl_id;
    });
    if (pushed && !ctx.location.isDemo) await enqueue("ghl.push.contact_assignment", { contactId: id }, { locationId: ctx.location.id });
    revalidatePath("/leads");
    return { ok: true, message: "Owner updated" };
  } catch (e) {
    return fail(e);
  }
}

export async function addNote(contactId: string, body: string): Promise<ActionResult> {
  try {
    const ctx = await requireAction("customers.view");
    const id = z.string().uuid().parse(contactId);
    const text = z.string().trim().min(1, "Write a note first").max(10000).parse(body);
    await withUser(ctx.userId, async (tx) => {
      const [c] = await tx<{ location_id: string }[]>`select location_id from contacts where id = ${id} and location_id = ${ctx.location.id}`;
      if (!c) throw new AuthzError("Contact not found.");
      await tx`insert into internal_notes (location_id, contact_id, body, author_id) values (${c.location_id}, ${id}, ${text}, ${ctx.userId})`;
    });
    revalidatePath(`/customers/${id}`);
    revalidatePath("/conversations");
    return { ok: true, message: "Note added" };
  } catch (e) {
    return fail(e);
  }
}

export async function moveOpportunity(opportunityId: string, stageId: string): Promise<ActionResult> {
  try {
    const ctx = await requireAction("pipeline.edit");
    const id = z.string().uuid().parse(opportunityId);
    const to = z.string().uuid().parse(stageId);
    const out = await withUser(ctx.userId, async (tx) => {
      const [o] = await tx<{ stage_id: string | null; status: string; location_id: string; pipeline_id: string | null; ghl_id: string | null }[]>`
        select stage_id, status, location_id, pipeline_id, ghl_id from opportunities where id = ${id} and location_id = ${ctx.location.id} for update`;
      if (!o) throw new AuthzError("Opportunity not found.");
      const [s] = await tx<{ pipeline_id: string; steady_stage: string | null }[]>`select pipeline_id, steady_stage from pipeline_stages where id = ${to} and location_id = ${o.location_id}`;
      if (!s) throw new AuthzError("That stage is not in this pipeline.");
      const ghl = !!o.ghl_id && !ctx.location.isDemo && !(await ownsPipeline(tx, o.location_id));
      if (o.stage_id === to) return { changed: false, ghl };
      const status = s.steady_stage === "closed_won" ? "won" : s.steady_stage === "closed_lost" ? "lost" : "open";
      await tx`update opportunities set stage_id = ${to}, pipeline_id = ${s.pipeline_id}, status = ${status}, stage_entered_at = now(),
        won_at = case when ${status} = 'won' then coalesce(won_at, now()) else null end,
        lost_reason = case when ${status} = 'lost' then lost_reason end, sync_state = case when ${ghl} or flyra_id is not null then 'pending_push' else 'local_only' end where id = ${id}`;
      await tx`insert into opportunity_stage_history (opportunity_id, location_id, from_stage_id, to_stage_id, from_status, to_status, changed_by, source)
        values (${id}, ${o.location_id}, ${o.stage_id}, ${to}, ${o.status}, ${status}, ${ctx.userId}, 'steady_os')`;
      await tx`select write_audit(${o.location_id}, 'opportunity.move', 'opportunity', ${id}, ${tx.json({ stageId: o.stage_id, status: o.status })}, ${tx.json({ stageId: to, status })}, ${await ip()})`;
      return { changed: true, ghl };
    });
    if (out.changed && out.ghl) {
      await enqueue("ghl.push.opportunity", { opportunityId: id }, { locationId: ctx.location.id });
    }
    if (out.changed) {
      await withSystem((tx) => queueDeal(tx, ctx.location.id, id));
      await enqueueRecompute(ctx.location.id);
    }
    revalidatePath("/pipeline");
    return { ok: true };
  } catch (e) {
    return fail(e);
  }
}

export async function setNextAction(opportunityId: string, text: string, due: string | null): Promise<ActionResult> {
  try {
    const ctx = await requireAction("pipeline.edit");
    const id = z.string().uuid().parse(opportunityId);
    const t = z.string().trim().max(300).parse(text);
    const d = due ? z.coerce.date().parse(due) : null;
    await withUser(ctx.userId, (tx) => tx`update opportunities set next_action = ${t || null}, next_action_due = ${d} where id = ${id} and location_id = ${ctx.location.id}`);
    await enqueueRecompute(ctx.location.id);
    revalidatePath("/pipeline");
    return { ok: true, message: "Next action saved" };
  } catch (e) {
    return fail(e);
  }
}

/** Finds the contact's conversation, or starts an empty one so a first text can be sent from here. */
export async function openConversation(contactId: string): Promise<{ ok: true; id: string } | { ok: false; error: string }> {
  try {
    const ctx = await requireAction("conversations.reply");
    const id = z.string().uuid().parse(contactId);
    // Read as the user first: row-level security decides whether they may see this contact at all.
    const [c] = await withUser(ctx.userId, (tx) => tx<{ location_id: string }[]>`select location_id from contacts where id = ${id} and location_id = ${ctx.location.id}`);
    if (!c) throw new AuthzError("Contact not found.");
    return { ok: true, id: await withSystem((tx) => ensureConversation(tx, c.location_id, null, id)) };
  } catch (e) {
    const r = fail(e);
    return r.ok ? { ok: false, error: "Something went wrong." } : r;
  }
}

const replySchema = z.object({
  conversationId: z.string().uuid(),
  channel: z.enum(["sms", "email"]),
  body: z.string().trim().min(1, "Write a message first").max(1600),
  subject: z.string().trim().max(200).optional(),
});

/** Sends a reply typed by a person. Blocked when the contact has opted out (DND) or revoked consent for the channel. */
export async function sendReply(input: z.input<typeof replySchema>): Promise<ActionResult> {
  try {
    const ctx = await requireAction("conversations.reply");
    const v = replySchema.parse(input);
    if (!ctx.company.features.gohighlevel) {
      const s = await withSystem((tx) => loadChannels(tx, ctx.location.id));
      if ((v.channel === "sms" ? s.smsVia : s.emailVia) === "gohighlevel" && !(v.channel === "sms" && (await withSystem((tx) => tx`select 1 from conversations where id = ${v.conversationId} and flyra_id is not null`)).length)) return { ok: false, error: `${v.channel === "sms" ? "Texting" : "Email"} isn't set up for ${ctx.company.name} yet. Nothing was sent. An owner can set it up in Settings, Booking and messages.` };
    }
    const res = await withUser(ctx.userId, async (tx) => {
      const [c] = await tx<{ location_id: string; contact_id: string; dnd: boolean; email: string | null; phone: string | null; revoked: boolean }[]>`
        select cv.location_id, cv.contact_id, ct.dnd, ct.email::text, ct.phone,
          coalesce((select status = 'revoked' from consent_records r where r.contact_id = ct.id and r.channel in (${v.channel}, 'all')
                    order by recorded_at desc limit 1), false) as revoked
        from conversations cv join contacts ct on ct.id = cv.contact_id where cv.id = ${v.conversationId} and cv.location_id = ${ctx.location.id}`;
      if (!c) throw new AuthzError("Conversation not found.");
      if (c.dnd || c.revoked) return { blocked: "This customer has opted out of messages. Nothing was sent." };
      if (v.channel === "sms" && !c.phone) return { blocked: "This contact has no phone number." };
      if (v.channel === "email" && !c.email) return { blocked: "This contact has no email address." };
      const [m] = await tx<{ id: string }[]>`
        insert into messages (location_id, conversation_id, contact_id, channel, direction, body, subject, status, sent_by, sent_at)
        values (${c.location_id}, ${v.conversationId}, ${c.contact_id}, ${v.channel}, 'outbound', ${v.body}, ${v.subject ?? null},
          ${ctx.location.isDemo ? "demo_not_sent" : "pending"}, ${ctx.userId}, now())
        returning id`;
      await tx`update conversations set last_message_at = now(), last_message_preview = left(${v.body}, 200), last_message_direction = 'outbound', unread_count = 0 where id = ${v.conversationId}`;
      await tx`update contacts set first_contacted_at = coalesce(first_contacted_at, now()) where id = ${c.contact_id}`;
      await tx`select write_audit(${c.location_id}, 'message.send', 'message', ${m.id}, null, ${tx.json({ channel: v.channel, length: v.body.length })}, ${await ip()})`;
      return { id: m.id };
    });
    if ("blocked" in res) return { ok: false, error: res.blocked! };
    if (!ctx.location.isDemo) await enqueue("ghl.send.message", { messageId: res.id }, { locationId: ctx.location.id, idempotencyKey: `send:${res.id}` });
    await enqueueRecompute(ctx.location.id);
    revalidatePath("/conversations");
    return { ok: true, message: ctx.location.isDemo ? "Saved (demo location: not sent)" : "Sending" };
  } catch (e) {
    return fail(e);
  }
}

export async function updateConversation(conversationId: string, patch: { status?: "open" | "resolved"; assignedTo?: string | null }): Promise<ActionResult> {
  try {
    const ctx = await requireAction("conversations.reply");
    const id = z.string().uuid().parse(conversationId);
    const p = z.object({ status: z.enum(["open", "resolved"]).optional(), assignedTo: z.string().uuid().nullable().optional() }).parse(patch);
    await withUser(ctx.userId, async (tx) => {
      if (p.status) await tx`update conversations set status = ${p.status}, unread_count = case when ${p.status} = 'resolved' then 0 else unread_count end where id = ${id} and location_id = ${ctx.location.id}`;
      if (p.assignedTo !== undefined) await tx`update conversations set assigned_to = ${p.assignedTo} where id = ${id} and location_id = ${ctx.location.id}`;
    });
    await enqueueRecompute(ctx.location.id);
    revalidatePath("/conversations");
    return { ok: true };
  } catch (e) {
    return fail(e);
  }
}

export async function updateTask(taskId: string, action: "done" | "snooze" | "dismiss" | "reopen"): Promise<ActionResult> {
  try {
    const ctx = await requireAction("actions.view");
    const id = z.string().uuid().parse(taskId);
    const rows = await withUser(ctx.userId, (tx) => tx`
      update tasks set
        status = ${action === "done" ? "done" : action === "snooze" ? "snoozed" : action === "dismiss" ? "dismissed" : "open"},
        snoozed_until = ${action === "snooze" ? new Date(Date.now() + 24 * 3600_000) : null},
        completed_by = ${action === "done" ? ctx.userId : null},
        completed_at = ${action === "done" || action === "dismiss" ? new Date() : null}
      where id = ${id} and location_id = ${ctx.location.id} returning id`);
    if (rows.length === 0) return { ok: false, error: "Task not found or not yours to change." };
    revalidatePath("/actions");
    return { ok: true };
  } catch (e) {
    return fail(e);
  }
}

export async function refreshActions(): Promise<ActionResult> {
  try {
    const ctx = await requireAction("actions.view");
    const { recomputeActions } = await import("@/lib/actions/engine");
    const { reclassifyContacts } = await import("@/lib/leads/reclassify");
    await reclassifyContacts(ctx.location.id);
    await recomputeActions(ctx.location.id);
    revalidatePath("/actions");
    return { ok: true, message: "Action list refreshed" };
  } catch (e) {
    return fail(e);
  }
}
