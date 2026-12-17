import Link from "next/link";
import { requirePage } from "@/lib/auth/context";
import { withUser } from "@/lib/db";
import { Badge, Card, EmptyState, PageHeader } from "@/components/ui/basic";
import { ago, displayName, inTz } from "@/lib/server/format";
import { cn } from "@/lib/ui/cn";
import { ConversationActions, NoteBox, ReplyBox } from "./client";

export const metadata = { title: "Conversations" };

type ListRow = { id: string; contact_id: string | null; full_name: string | null; email: string | null; phone: string | null; last_message_at: Date | null; last_message_preview: string | null; last_message_direction: string | null; unread_count: number; status: string; assigned_name: string | null };

export default async function ConversationsPage({ searchParams }: { searchParams: Promise<{ c?: string; f?: string }> }) {
  const ctx = await requirePage("conversations.view");
  const { c, f = "open" } = await searchParams;
  const filter = ["open", "unread", "mine", "resolved", "all"].includes(f) ? f : "open";

  const data = await withUser(ctx.userId, async (tx) => {
    const list = await tx<ListRow[]>`
      select cv.id, cv.contact_id, ct.full_name, ct.email::text, ct.phone, cv.last_message_at, cv.last_message_preview,
        cv.last_message_direction, cv.unread_count, cv.status, p.full_name as assigned_name
      from conversations cv left join contacts ct on ct.id = cv.contact_id left join profiles p on p.id = cv.assigned_to
      where cv.location_id = ${ctx.location.id} and cv.last_message_at is not null
        and (${filter} = 'all'
          or (${filter} = 'open' and cv.status = 'open')
          or (${filter} = 'resolved' and cv.status = 'resolved')
          or (${filter} = 'unread' and cv.unread_count > 0)
          or (${filter} = 'mine' and cv.assigned_to = ${ctx.userId}))
      order by cv.last_message_at desc limit 200`;
    const activeId = c && /^[0-9a-f-]{36}$/i.test(c) ? c : list[0]?.id;
    if (!activeId) return { list, active: null };
    const [conv] = await tx<(ListRow & { dnd: boolean; assigned_to: string | null })[]>`
      select cv.id, cv.contact_id, ct.full_name, ct.email::text, ct.phone, cv.status, cv.assigned_to, ct.dnd
      from conversations cv left join contacts ct on ct.id = cv.contact_id where cv.id = ${activeId}`;
    if (!conv) return { list, active: null };
    const messages = await tx<{ id: string; kind: string; channel: string; direction: string; body: string | null; subject: string | null; status: string | null; at: Date; author: string | null; duration: number | null }[]>`
      select m.id, 'message' as kind, m.channel, m.direction, m.body, m.subject, m.status, m.sent_at as at, p.full_name as author, m.call_duration_seconds as duration
      from messages m left join profiles p on p.id = m.sent_by where m.conversation_id = ${activeId}
      union all
      select n.id, 'note', 'note', 'internal', n.body, null, null, n.created_at, p.full_name, null
      from internal_notes n left join profiles p on p.id = n.author_id where n.contact_id = ${conv.contact_id}
      order by at asc limit 500`;
    const team = await tx<{ id: string; full_name: string | null; email: string }[]>`
      select distinct p.id, p.full_name, p.email::text from profiles p join memberships m on m.profile_id = p.id
      join role_permissions rp on rp.role = m.role and rp.permission = 'conversations.reply'
      where m.active and m.organization_id = ${ctx.location.organizationId} and (m.location_id is null or m.location_id = ${ctx.location.id})
      order by p.full_name`;
    const [nextAppt] = await tx<{ starts_at: Date; status: string; kind: string }[]>`
      select starts_at, status, kind from appointments where contact_id = ${conv.contact_id} and starts_at > now() and status in ('booked', 'confirmed') order by starts_at limit 1`;
    if (conv.contact_id) await tx`update conversations set unread_count = 0 where id = ${activeId} and unread_count > 0`;
    return { list, active: { conv, messages, team, nextAppt } };
  });

  const canReply = ctx.permissions.has("conversations.reply");
  const filters: [string, string][] = [["open", "Open"], ["unread", "Unread"], ["mine", "Assigned to me"], ["resolved", "Resolved"], ["all", "All"]];

  return (
    <div>
      <PageHeader title="Conversations" description="SMS, email and call history synced from GoHighLevel. Replies are sent through GoHighLevel." />
      <Card className="grid h-[calc(100vh-190px)] min-h-[520px] grid-cols-1 overflow-hidden md:grid-cols-[320px_1fr] xl:grid-cols-[320px_1fr_280px]">
        <aside className={cn("flex min-h-0 flex-col border-r", data.active && "hidden md:flex")}>
          <nav className="flex gap-1 overflow-x-auto border-b p-2 text-[12.5px]" aria-label="Conversation filters">
            {filters.map(([k, l]) => (
              <Link key={k} href={`/conversations?f=${k}`} className={cn("whitespace-nowrap rounded px-2 py-1", filter === k ? "bg-surface-muted font-medium" : "text-muted hover:text-foreground")}>{l}</Link>
            ))}
          </nav>
          <ul className="min-h-0 flex-1 overflow-y-auto">
            {data.list.length === 0 && <li className="p-4 text-[13px] text-muted">No conversations here.</li>}
            {data.list.map((r) => (
              <li key={r.id}>
                <Link href={`/conversations?f=${filter}&c=${r.id}`}
                  className={cn("block border-b px-3 py-2.5 hover:bg-surface-muted", data.active?.conv.id === r.id && "bg-accent/10")}>
                  <div className="flex items-center justify-between gap-2">
                    <span className={cn("truncate text-[13px]", r.unread_count > 0 && "font-semibold")}>{displayName(r)}</span>
                    <span className="shrink-0 text-[11.5px] text-muted">{ago(r.last_message_at)}</span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    {r.last_message_direction === "inbound" && r.status === "open" && <span className="size-1.5 shrink-0 rounded-full bg-accent" aria-label="Awaiting reply" />}
                    <span className="truncate text-[12.5px] text-muted">{r.last_message_preview}</span>
                  </div>
                </Link>
              </li>
            ))}
          </ul>
        </aside>
        {data.active ? (
          <>
            <section className="flex min-h-0 flex-col">
              <header className="flex items-center justify-between gap-2 border-b px-4 py-2.5">
                <div className="min-w-0">
                  <Link href={`/conversations?f=${filter}`} className="mr-2 text-[12px] text-primary md:hidden">← Back</Link>
                  <span className="font-medium">{displayName(data.active.conv)}</span>
                  {data.active.conv.dnd && <Badge tone="danger" className="ml-2">Opted out</Badge>}
                </div>
                {canReply && <ConversationActions id={data.active.conv.id} status={data.active.conv.status} assignedTo={data.active.conv.assigned_to} team={data.active.team} />}
              </header>
              <ol className="min-h-0 flex-1 space-y-2 overflow-y-auto bg-background/50 p-4">
                {data.active.messages.map((m) => (
                  <li key={m.id} className={cn("flex", m.direction === "outbound" ? "justify-end" : m.kind === "note" ? "justify-center" : "justify-start")}>
                    <div className={cn("max-w-[78%] rounded-lg px-3 py-2 text-[13px]",
                      m.kind === "note" ? "border border-warning/40 bg-warning/10" :
                      m.direction === "outbound" ? "bg-primary text-primary-foreground" : "border bg-surface")}>
                      {m.kind === "note" && <div className="mb-0.5 text-[11px] font-medium text-warning">Internal note · {m.author ?? "Team"}</div>}
                      {m.channel === "call" || m.channel === "voicemail" ? (
                        <div>{m.direction === "inbound" ? "Inbound" : "Outbound"} {m.channel}{m.duration ? ` · ${Math.round(m.duration / 60)} min` : ""}{m.status ? ` · ${m.status}` : ""}</div>
                      ) : (
                        <>
                          {m.subject && <div className="font-medium">{m.subject}</div>}
                          <div className="whitespace-pre-wrap break-words">{m.body}</div>
                        </>
                      )}
                      <div className={cn("mt-1 text-[10.5px]", m.direction === "outbound" ? "opacity-75" : "text-muted")}>
                        {m.kind === "message" && `${m.channel.toUpperCase()} · `}{inTz(m.at, ctx.location.timezone, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}
                        {m.status && ["pending", "failed", "blocked_dnd", "demo_not_sent"].includes(m.status) && ` · ${m.status.replace(/_/g, " ")}`}
                      </div>
                    </div>
                  </li>
                ))}
              </ol>
              {canReply && data.active.conv.contact_id && (
                <ReplyBox conversationId={data.active.conv.id} hasPhone={!!data.active.conv.phone} hasEmail={!!data.active.conv.email} optedOut={data.active.conv.dnd} />
              )}
            </section>
            <aside className="hidden min-h-0 overflow-y-auto border-l p-4 text-[13px] xl:block">
              <h2 className="mb-2 text-[12px] font-medium uppercase tracking-wide text-muted">Customer</h2>
              <div className="font-medium">{displayName(data.active.conv)}</div>
              <div className="text-muted">{data.active.conv.phone}</div>
              <div className="text-muted">{data.active.conv.email}</div>
              {data.active.conv.contact_id && <Link href={`/customers/${data.active.conv.contact_id}`} className="mt-2 inline-block text-primary hover:underline">Open full profile</Link>}
              <h2 className="mb-1 mt-5 text-[12px] font-medium uppercase tracking-wide text-muted">Next appointment</h2>
              {data.active.nextAppt ? (
                <div>{inTz(data.active.nextAppt.starts_at, ctx.location.timezone, { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })} · {data.active.nextAppt.status}</div>
              ) : <div className="text-muted">None scheduled. Book from the GoHighLevel calendar.</div>}
              {data.active.conv.contact_id && <div className="mt-5"><NoteBox contactId={data.active.conv.contact_id} /></div>}
            </aside>
          </>
        ) : (
          <div className="grid place-items-center p-6"><EmptyState title="No conversation selected" body="Conversations appear once GoHighLevel is connected and messages sync." /></div>
        )}
      </Card>
    </div>
  );
}
