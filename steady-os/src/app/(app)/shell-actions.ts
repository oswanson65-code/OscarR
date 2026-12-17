"use server";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { z } from "zod";
import { withUser } from "@/lib/db";
import { getAppContext, LOCATION_COOKIE } from "@/lib/auth/context";
import { DEV_SESSION_COOKIE } from "@/lib/auth/session";
import { env } from "@/lib/env";
import { supabaseServer } from "@/lib/supabase/server";

export async function switchLocation(locationId: string) {
  const id = z.string().uuid().parse(locationId);
  const ctx = await getAppContext();
  if (!ctx || !ctx.locations.some((l) => l.id === id)) throw new Error("You do not have access to that location.");
  (await cookies()).set(LOCATION_COOKIE, id, { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/" });
}

export async function signOut() {
  if (env().AUTH_MODE === "dev") (await cookies()).delete(DEV_SESSION_COOKIE);
  else await (await supabaseServer()).auth.signOut();
  redirect("/login");
}

export type NotificationItem = { id: string; title: string; body: string | null; link: string | null; createdAt: string; read: boolean };

export async function listNotifications(): Promise<NotificationItem[]> {
  const ctx = await getAppContext();
  if (!ctx) return [];
  const rows = await withUser(ctx.userId, (tx) => tx<{ id: string; title: string; body: string | null; link: string | null; created_at: Date; read_at: Date | null }[]>`
    select id, title, body, link, created_at, read_at from notifications order by created_at desc limit 30`);
  return rows.map((r) => ({ id: r.id, title: r.title, body: r.body, link: r.link, createdAt: r.created_at.toISOString(), read: !!r.read_at }));
}

export async function markAllNotificationsRead() {
  const ctx = await getAppContext();
  if (!ctx) return;
  await withUser(ctx.userId, (tx) => tx`update notifications set read_at = now() where read_at is null`);
}

export type SearchHit = { kind: "contact" | "opportunity" | "conversation"; id: string; label: string; detail: string; href: string };

/** Global search across contacts, opportunities and conversations in the active location (RLS applies). */
export async function globalSearch(q: string): Promise<SearchHit[]> {
  const query = z.string().trim().min(2).max(80).safeParse(q);
  if (!query.success) return [];
  const ctx = await getAppContext();
  if (!ctx) return [];
  const like = `%${query.data.replace(/[%_\\]/g, (m) => "\\" + m)}%`;
  const loc = ctx.location.id;
  return withUser(ctx.userId, async (tx) => {
    const hits: SearchHit[] = [];
    if (ctx.permissions.has("customers.view") || ctx.permissions.has("leads.view")) {
      for (const r of await tx<{ id: string; full_name: string | null; email: string | null; phone: string | null; lifecycle: string }[]>`
        select id, full_name, email::text, phone, lifecycle from contacts
        where location_id = ${loc} and (full_name ilike ${like} or email::text ilike ${like} or phone ilike ${like})
        order by updated_at desc limit 8`) {
        hits.push({ kind: "contact", id: r.id, label: r.full_name ?? r.email ?? r.phone ?? "Unnamed", detail: [r.lifecycle, r.email, r.phone].filter(Boolean).join(" · "), href: `/customers/${r.id}` });
      }
    }
    if (ctx.permissions.has("pipeline.view")) {
      for (const r of await tx<{ id: string; name: string | null; contact_id: string | null; status: string }[]>`
        select id, name, contact_id, status from opportunities where location_id = ${loc} and name ilike ${like} order by updated_at desc limit 5`) {
        hits.push({ kind: "opportunity", id: r.id, label: r.name ?? "Opportunity", detail: r.status, href: r.contact_id ? `/customers/${r.contact_id}` : "/pipeline" });
      }
    }
    if (ctx.permissions.has("conversations.view")) {
      for (const r of await tx<{ id: string; last_message_preview: string | null; full_name: string | null }[]>`
        select cv.id, cv.last_message_preview, ct.full_name from conversations cv left join contacts ct on ct.id = cv.contact_id
        where cv.location_id = ${loc} and cv.last_message_preview ilike ${like} order by cv.last_message_at desc limit 5`) {
        hits.push({ kind: "conversation", id: r.id, label: r.full_name ?? "Conversation", detail: r.last_message_preview ?? "", href: `/conversations?c=${r.id}` });
      }
    }
    return hits;
  });
}
