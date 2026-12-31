import Link from "next/link";
import { ArrowRight, X } from "lucide-react";
import { requirePage } from "@/lib/auth/context";
import { withUser } from "@/lib/db";
import { Card, EmptyState } from "@/components/ui/basic";
import { Button } from "@/components/ui/button";
import { CallButton } from "@/components/crm/contact-actions";
import { TASK_GROUPS, TASK_KINDS, type TaskGroup } from "@/lib/actions/scoring";
import { queue, type QueueTask } from "@/lib/home/data";
import { HOMES, homesFor } from "@/lib/home/kinds";
import { displayName, inTz, money, relative } from "@/lib/server/format";
import { cn } from "@/lib/ui/cn";
import { AfterCall, Outcomes, QuickReply, Snooze } from "./client";

export const metadata = { title: "Next up" };
const UUID = /^[0-9a-f-]{36}$/i;
const MAX_SKIP = 60;

/** Where a to-do that isn't about contacting someone gets done. */
function place(t: QueueTask) {
  const id = t.dedupe_key.split(":")[1] ?? "";
  if (!UUID.test(id)) return null;
  if (t.kind === "job_to_schedule") return { href: `/jobs/${id}?edit=1`, label: "Pick a time" };
  if (t.kind === "invoice_overdue" || t.kind === "invoice_to_send") return { href: `/invoices/${id}`, label: "Open the invoice" };
  return null;
}

/** One thing at a time: everything needed to deal with it on one screen, then straight on to the next. */
export default async function NextUp({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const ctx = await requirePage("actions.view");
  const sp = await searchParams;
  const mine = homesFor(ctx.roles);
  const kind = mine.find((k) => k === sp.for) ?? mine.find((k) => HOMES[k].queue) ?? "lead";
  const groups: readonly TaskGroup[] = HOMES[kind].queue ?? (Object.keys(TASK_GROUPS) as TaskGroup[]);
  const skipped = (sp.skip ?? "").split(",").filter((s) => UUID.test(s)).slice(-MAX_SKIP);
  const url = (p: { skip?: string[]; reached?: string }) => {
    const q = new URLSearchParams({ for: kind });
    if (p.skip?.length) q.set("skip", p.skip.slice(-MAX_SKIP).join(","));
    if (p.reached) q.set("reached", p.reached);
    return `/next?${q}`;
  };
  const can = (p: Parameters<typeof ctx.permissions.has>[0]) => ctx.permissions.has(p);
  const loc = ctx.location.id, tz = ctx.location.timezone;

  const d = await withUser(ctx.userId, async (tx) => {
    if (sp.reached && UUID.test(sp.reached)) {
      const [c] = await tx<{ id: string; full_name: string | null; email: string | null; phone: string | null }[]>`select id, full_name, email::text, phone from contacts where id = ${sp.reached} and location_id = ${loc}`;
      if (c) return { reached: { ...c } };
    }
    const all = await queue(tx, ctx, groups);
    const left = all.filter((t) => !skipped.includes(t.id));
    const task = left[0];
    if (!task) return { left: 0, skipped: all.length };
    const [c] = task.contact_id ? await tx<{ id: string; full_name: string | null; email: string | null; phone: string | null; city: string | null; source: string | null; dnd: boolean; concerns: string | null; tries: number }[]>`
      select id, full_name, email::text, phone, city, source, dnd, customer_concerns as concerns, (select count(*) from contact_attempts a where a.contact_id = contacts.id)::int as tries from contacts where id = ${task.contact_id} and location_id = ${loc}` : [];
    const [messages, notes, deals, visits] = c ? await Promise.all([
      can("conversations.view") ? tx<{ id: string; conversation_id: string; channel: string; direction: string; body: string | null; sent_at: Date }[]>`select id, conversation_id, channel, direction, body, sent_at from messages where contact_id = ${c.id} order by sent_at desc limit 5` : [],
      tx<{ id: string; body: string; created_at: Date; author: string | null }[]>`select n.id, n.body, n.created_at, p.full_name as author from internal_notes n left join profiles p on p.id = n.author_id where n.contact_id = ${c.id} order by n.created_at desc limit 3`,
      can("pipeline.view") ? tx<{ id: string; name: string | null; value: number | null; stage: string | null }[]>`select o.id, o.name, o.monetary_value::float as value, s.name as stage from opportunities o left join pipeline_stages s on s.id = o.stage_id where o.contact_id = ${c.id} and o.status = 'open' order by o.updated_at desc limit 1` : [],
      can("appointments.view") ? tx<{ starts_at: Date; status: string }[]>`select starts_at, status from appointments where contact_id = ${c.id} and status in ('booked', 'confirmed') and starts_at > now() order by starts_at limit 1` : [],
    ]) : [[], [], [], []];
    return { left: left.length, task, c: c ? { ...c } : null, messages: [...messages].reverse(), notes: [...notes], deal: deals[0], visit: visits[0] };
  });

  const head = (text: string) => (
    <div className="mb-4 flex items-center justify-between gap-3"><h1 className="text-[15px] font-semibold">{text}</h1><Button asChild variant="ghost" size="sm"><Link href="/today"><X /> Stop for now</Link></Button></div>
  );
  if ("reached" in d && d.reached) {
    const c = d.reached, name = displayName(c);
    const steps = [
      can("jobs.book") && { href: `/jobs/new?contact=${c.id}`, label: "Book a visit or job" },
      can("billing.edit") && { href: `/estimates/new?contact=${c.id}`, label: "Write an estimate" },
    ].filter((s) => s !== false);
    return <div className="mx-auto max-w-2xl">{head("Call logged")}<Card className="space-y-4 p-6"><h2 className="text-[22px] font-semibold tracking-[-0.02em]">What did you and {name} decide?</h2>
      <AfterCall contactId={c.id} steps={steps} next={url({ skip: skipped })} canSetAside={can("leads.edit")} /></Card></div>;
  }
  if (!("task" in d) || !d.task) return (
    <div className="mx-auto max-w-2xl">{head("Next up")}
      <EmptyState title={d.skipped ? "That's the end of your list" : "You're all caught up"} body={d.skipped ? `You skipped ${d.skipped}. They are still waiting.` : "New calls, messages and follow-ups show up here as they come in."}
        action={<div className="flex gap-2">{!!d.skipped && <Button asChild><Link href={url({})}>Go back to the skipped ones</Link></Button>}<Button asChild variant="secondary"><Link href="/today">Go back</Link></Button></div>} /></div>
  );

  const { task: t, c, messages, notes, deal, visit, left } = d;
  const group = TASK_KINDS[t.kind].group, to = place(t);
  const isCall = group === "calls" || (!to && group !== "replies" && !!c?.phone);
  const incoming = messages.findLast((m) => m.direction === "inbound" && m.channel !== "call");
  const lastIn = messages.findLast((m) => m.direction === "inbound" && (m.channel === "sms" || m.channel === "email"));
  const via = lastIn?.channel === "email" && c?.email ? "email" as const : c?.phone ? "sms" as const : c?.email ? "email" as const : null;
  const elsewhere = incoming && !["sms", "email", "voicemail"].includes(incoming.channel);
  const go = url({ skip: skipped });
  return (
    <div className="mx-auto max-w-2xl">
      {head(`${left === 200 ? "200 or more" : left} to go`)}
      <Card className="overflow-hidden">
        <div className={cn("px-5 py-2.5 text-[13px] font-medium", t.due_at && t.due_at.getTime() < new Date().getTime() ? "bg-danger/10 text-danger" : "bg-primary-soft text-primary")}>{TASK_KINDS[t.kind].label}{t.due_at && ` · due ${relative(t.due_at)}`}</div>
        <div className="space-y-4 p-5">
          <div>
            <h2 className="text-[22px] font-semibold leading-tight tracking-[-0.02em]">{c ? <Link href={`/customers/${c.id}`} className="hover:text-primary">{displayName(c)}</Link> : t.title}</h2>
            <p className="mt-1 text-[15px]">{t.recommended_action}</p>
            {c && <p className="mt-1 text-[13px] text-muted">{[c.phone, c.city, c.source && `from ${c.source}`, c.tries > 0 && `called ${c.tries} time${c.tries === 1 ? "" : "s"} so far`].filter(Boolean).join(" · ")}</p>}
          </div>
          {(deal || visit || c?.concerns) && <ul className="space-y-0.5 rounded-xl bg-surface-muted/60 px-4 py-3 text-[13.5px]">
            {c?.concerns && <li><span className="text-muted">Asked about: </span>{c.concerns}</li>}
            {deal && <li><span className="text-muted">Open deal: </span>{[deal.name, deal.stage, Number(deal.value) > 0 && money(deal.value)].filter(Boolean).join(" · ")}</li>}
            {visit && <li><span className="text-muted">Next visit: </span>{inTz(visit.starts_at, tz, { weekday: "long", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}{visit.status === "booked" && ", not confirmed"}</li>}
          </ul>}
          {messages.length > 0 && <ol aria-label="Latest messages" className="space-y-2">{messages.map((m) => (
            <li key={m.id} className={cn("max-w-[85%] rounded-2xl px-3.5 py-2 text-[14px]", m.direction === "inbound" ? "bg-surface-muted" : "ml-auto bg-primary-soft")}>
              <p className="line-clamp-6 whitespace-pre-wrap break-words">{m.body || (m.channel === "call" ? (m.direction === "inbound" ? "Called you" : "You called") : "Sent something that can't be shown here")}</p><p className="mt-0.5 text-[11.5px] text-muted">{relative(m.sent_at)}</p></li>))}</ol>}
          {notes.length > 0 && <div className="text-[13.5px]"><div className="text-[12.5px] text-muted">Notes</div><ul className="space-y-1">{notes.map((n) => <li key={n.id} className="line-clamp-3">{n.body} <span className="text-[12px] text-muted">{n.author ? `${n.author}, ` : ""}{relative(n.created_at)}</span></li>)}</ul></div>}
          {c?.dnd && <p className="rounded-xl bg-warning/10 px-3.5 py-2.5 text-[13.5px]">This customer asked not to be messaged.</p>}
          {to && <Button asChild className="h-12 w-full text-[15px]"><Link href={to.href}>{to.label} <ArrowRight /></Link></Button>}
          {c && isCall && c.phone && <div className="space-y-3"><CallButton phone={c.phone} name={displayName(c)} size="md" className="h-12 w-full text-[15px]" />
            {can("leads.edit") && <Outcomes contactId={c.id} taskId={t.id} reached={url({ skip: skipped, reached: c.id })} next={go} />}</div>}
          {c && !c.dnd && can("conversations.reply") && !to && (elsewhere
            ? <Button asChild variant="secondary" className="w-full"><Link href={`/conversations?c=${incoming.conversation_id}`}>Answer in the inbox</Link></Button>
            : via && <QuickReply key={t.id} contactId={c.id} conversationId={lastIn?.conversation_id ?? null} channel={via} taskId={t.id} name={displayName(c)} open={group === "replies"} next={go} />)}
          <Snooze taskId={t.id} next={go} skip={url({ skip: [...skipped, t.id] })} done={!isCall || !can("leads.edit")} />
        </div>
      </Card>
    </div>
  );
}
