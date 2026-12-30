import Link from "next/link";
import { ArrowRight, Check } from "lucide-react";
import { Badge, Card } from "@/components/ui/basic";
import { cn } from "@/lib/ui/cn";
import type { AgendaItem } from "@/lib/backoffice/schedule";
import type { Need } from "@/lib/home/data";
import { inTz } from "@/lib/server/format";

export function Section({ title, href, link = "View all", children }: { title: string; href?: string; link?: string; children: React.ReactNode }) {
  return (
    <Card>
      <div className="flex items-center justify-between gap-3 px-5 pb-2 pt-4"><h2 className="text-[15px] font-semibold tracking-[-0.01em]">{title}</h2>{href && <Link href={href} className="text-[12.5px] font-medium text-primary hover:underline" aria-label={`${link}: ${title}`}>{link}</Link>}</div>
      {children}
    </Card>
  );
}
export const Quiet = ({ children }: { children: React.ReactNode }) => <p className="px-5 pb-5 pt-1 text-[13.5px] text-muted">{children}</p>;

/** Everything waiting on this person, each with the one button that deals with it. */
export function NeedsYou({ items }: { items: Need[] }) {
  return (
    <Section title="Needs you">
      {items.length === 0 ? <p className="flex items-center gap-2 px-5 pb-5 pt-1 text-[14px]"><Check className="size-4 text-success" aria-hidden /> All clear. Nothing is waiting on you.</p> : (
        <ul className="px-2 pb-2">{items.map((n) => (
          <li key={n.id}><Link href={n.href} className="group flex items-center gap-3 rounded-xl px-3 py-2.5 hover:bg-surface-muted/70">
            <span className={cn("size-2 shrink-0 rounded-full", n.urgent ? "bg-danger" : "bg-warning")} aria-hidden />
            <span className="min-w-0 flex-1"><span className="block text-[14px] font-medium">{n.label}{n.urgent && <span className="sr-only">, urgent</span>}</span>{n.detail && <span className="block truncate text-[12.5px] text-muted">{n.detail}</span>}</span>
            <span className="flex shrink-0 items-center gap-1 text-[13px] font-medium text-primary">{n.action} <ArrowRight className="size-3.5" aria-hidden /></span>
          </Link></li>))}</ul>
      )}
    </Section>
  );
}

/** Today's schedule, grouped by who is doing it. */
export function TeamToday({ items, tz }: { items: AgendaItem[]; tz: string }) {
  const people = [...new Map(items.map((i) => [i.personId ?? "", i.person ?? "Nobody assigned"]))];
  return (
    <Section title="Team today" href="/schedule" link="Open schedule">
      {items.length === 0 ? <Quiet>Nothing is booked today.</Quiet> : (
        <ul className="space-y-3 px-5 pb-5">{people.map(([id, name]) => {
          const mine = items.filter((i) => (i.personId ?? "") === id), done = mine.filter((i) => i.status === "Completed" || i.status === "Showed").length;
          return (
            <li key={id}>
              <div className="flex items-baseline justify-between text-[13.5px]"><span className={cn("font-medium", !id && "text-danger")}>{name}</span><span className="text-[12.5px] text-muted">{done} of {mine.length} done</span></div>
              <ul className="mt-1 divide-y">{mine.map((i) => (
                <li key={i.id}><Link href={i.href} className="grid grid-cols-[4.5rem_minmax(0,1fr)_auto] items-center gap-2 py-1.5 text-[13px] hover:text-primary">
                  <span className="tabular text-muted">{inTz(i.startsAt, tz, { hour: "numeric", minute: "2-digit" })}</span><span className="truncate">{i.who} · {i.title}</span><Badge tone={i.clash ? "danger" : i.tone}>{i.clash ? "Double booked" : i.status}</Badge>
                </Link></li>))}</ul>
            </li>);
        })}</ul>
      )}
    </Section>
  );
}

export function Figures({ items }: { items: { label: string; value: string; hint?: string; href: string; alert?: boolean }[] }) {
  return (
    <dl className="grid grid-cols-2 gap-3 lg:grid-cols-4">{items.map((i) => (
      <Card key={i.label} className="min-w-0 p-4"><dt className="text-[12.5px] text-muted">{i.label}</dt>
        <dd><Link href={i.href} className={cn("tabular block truncate text-[22px] font-semibold tracking-[-0.03em] hover:text-primary", i.alert && "text-danger")}>{i.value}</Link>{i.hint && <span className="block truncate text-[12px] text-muted">{i.hint}</span>}</dd></Card>))}</dl>
  );
}
