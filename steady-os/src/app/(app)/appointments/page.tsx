import Link from "next/link";
import { requirePage } from "@/lib/auth/context";
import { plural, visitKinds } from "@/lib/company/profile";
import { withUser } from "@/lib/db";
import { Badge, Card, EmptyState, PageHeader } from "@/components/ui/basic";
import { Button } from "@/components/ui/button";
import { displayName, inTz } from "@/lib/server/format";
import { team } from "@/lib/backoffice/queries";
import { localDay } from "@/lib/own/slots";
import { VisitDialog, VisitStatus, type Visit } from "./client";
import { cn } from "@/lib/ui/cn";

export const metadata = { title: "Appointments" };

const TONE: Record<string, "success" | "info" | "danger" | "neutral" | "warning"> = {
  confirmed: "success", showed: "success", booked: "warning", noshow: "danger", cancelled: "neutral", invalid: "neutral",
};

export default async function AppointmentsPage({ searchParams }: { searchParams: Promise<{ w?: string; kind?: string }> }) {
  const ctx = await requirePage("appointments.view");
  const sp = await searchParams;
  const week = Math.max(-52, Math.min(52, Number(sp.w ?? 0) || 0));
  const kind = ["water_test", "installation", "service", "other"].includes(sp.kind ?? "") ? sp.kind! : "";
  const tz = ctx.location.timezone;
  const kinds: Record<string, string> = visitKinds(ctx.company);

  const canEdit = ctx.permissions.has("appointments.edit");
  const [rows, people] = await withUser(ctx.userId, async (tx) => [await tx<{ id: string; source: string; owner_id: string | null; starts_at: Date; ends_at: Date | null; status: string; kind: string; title: string | null; address: string | null; contact_id: string | null; full_name: string | null; phone: string | null; email: string | null; owner: string | null; calendar: string | null; day: string }[]>`
    with bounds as (
      select (date_trunc('week', (now() at time zone ${tz})) + make_interval(weeks => ${week})) at time zone ${tz} as start
    )
    select a.id, a.source, a.assigned_ghl_user_id as owner_id, a.starts_at, a.ends_at, a.status, a.kind, a.title, a.address, a.contact_id, c.full_name, c.phone, c.email::text,
      u.name as owner, cal.name as calendar, to_char(a.starts_at at time zone ${tz}, 'YYYY-MM-DD') as day
    from appointments a cross join bounds b
    left join contacts c on c.id = a.contact_id
    left join ghl_users u on u.location_id = a.location_id and u.ghl_id = a.assigned_ghl_user_id
    left join calendars cal on cal.id = a.calendar_id
    where a.location_id = ${ctx.location.id} and a.starts_at >= b.start and a.starts_at < b.start + interval '7 days'
      and (${kind} = '' or a.kind = ${kind})
    order by a.starts_at`, canEdit ? await team(tx, ctx.location.id) : []] as const);

  type Row = (typeof rows)[number];
  const days = new Map<string, Row[]>();
  for (const r of rows) days.set(r.day, [...(days.get(r.day) ?? []), r]);
  const now = new Date();
  const todayKey = localDay(now, tz);
  const asVisit = (r: Row): Visit => ({
    id: r.id, contact: r.contact_id ? { id: r.contact_id, name: displayName(r), detail: r.phone ?? "" } : null, kind: r.kind as Visit["kind"], day: r.day,
    time: inTz(r.starts_at, tz, { hour: "2-digit", minute: "2-digit", hourCycle: "h23" }), minutes: r.ends_at ? Math.round((r.ends_at.getTime() - r.starts_at.getTime()) / 60_000) : 60, address: r.address ?? "", person: r.owner_id ?? "",
  });
  const q = (w: number, k = kind) => `/appointments?w=${w}${k ? `&kind=${k}` : ""}`;
  const counts = { total: rows.length, unconfirmed: rows.filter((r) => r.status === "booked").length, noshow: rows.filter((r) => r.status === "noshow").length };

  return (
    <div>
      <PageHeader
        title="Appointments"
        description={`${counts.total} this week · ${counts.unconfirmed} unconfirmed · ${counts.noshow} no-shows. Times in ${tz.replace("_", " ")}.`}
        actions={<>
          <Button asChild variant="secondary" size="sm"><Link href={q(week - 1)}>← Previous</Link></Button>
          <Button asChild variant="secondary" size="sm"><Link href={q(0)}>This week</Link></Button>
          <Button asChild variant="secondary" size="sm"><Link href={q(week + 1)}>Next →</Link></Button>
          {canEdit && <VisitDialog people={people} today={todayKey} />}
        </>}
      />
      <div className="mb-3 flex gap-1 text-[12.5px]">
        {[["", "All"], ["water_test", plural(kinds.water_test)], ["installation", plural(kinds.installation)], ["service", "Service"]].map(([k, l]) => (
          <Link key={k} href={q(week, k)} className={cn("rounded px-2 py-1", kind === k ? "bg-surface-muted font-medium" : "text-muted hover:text-foreground")}>{l}</Link>
        ))}
      </div>
      {rows.length === 0 ? (
        <EmptyState title="No appointments this week" body={ctx.company.features.gohighlevel ? "Book a visit here, let customers book their own from Settings, or book in GoHighLevel and it appears after the next sync." : "Book a visit here, or let customers book their own from Settings."} />
      ) : (
        <div className="space-y-4">
          {[...days.entries()].map(([day, list]) => (
            <Card key={day}>
              <div className={cn("border-b px-4 py-2 text-[13px] font-semibold", day === todayKey && "text-primary")}>
                {inTz(list[0].starts_at, tz, { weekday: "long", month: "long", day: "numeric" })}{day === todayKey && " · Today"}
              </div>
              <ul>
                {list.map((a) => (
                  <li key={a.id} className="grid grid-cols-[90px_1fr] gap-3 border-b px-4 py-2.5 text-[13px] last:border-0 sm:grid-cols-[110px_1fr_auto]">
                    <div className="tabular text-muted">{inTz(a.starts_at, tz, { hour: "numeric", minute: "2-digit" })}{a.ends_at && <> – {inTz(a.ends_at, tz, { hour: "numeric", minute: "2-digit" })}</>}</div>
                    <div className="min-w-0">
                      <div className="font-medium">
                        {a.contact_id ? <Link href={`/customers/${a.contact_id}`} className="hover:underline">{displayName(a)}</Link> : a.title ?? "Appointment"}
                        <span className="ml-2 font-normal text-muted">{kinds[a.kind]}{a.calendar ? ` · ${a.calendar}` : ""}</span>
                      </div>
                      <div className="truncate text-muted">{[a.address, a.phone].filter(Boolean).join(" · ") || "No address on file"}</div>
                      <div className="text-[12px] text-muted">{a.owner ? `Assigned to ${a.owner}` : "Unassigned"}</div>
                    </div>
                    <div className="max-sm:col-start-2 sm:text-right">{canEdit && a.source === "steady_os" && <span className="mr-2 inline-flex flex-wrap"><VisitStatus id={a.id} status={a.status} past={a.starts_at < now} /><VisitDialog visit={asVisit(a)} people={people} today={todayKey} /></span>}<Badge tone={TONE[a.status] ?? "neutral"}>{a.status === "booked" ? "Unconfirmed" : a.status === "noshow" ? "No-show" : a.status}</Badge></div>
                  </li>
                ))}
              </ul>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
