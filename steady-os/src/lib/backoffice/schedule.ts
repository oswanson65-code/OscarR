import "server-only";
import { loadCompany } from "@/lib/company/load";
import { visitKinds } from "@/lib/company/profile";
import type { Tx } from "@/lib/db";
import { JOB_STATUS, type JobStatus } from "@/lib/backoffice/types";
import { displayName } from "@/lib/server/format";

type Tone = "neutral" | "info" | "success" | "warning" | "danger";
export type AgendaItem = {
  id: string; day: string; startsAt: Date; endsAt: Date | null; title: string; who: string; person: string | null; personId: string | null;
  address: string | null; status: string; tone: Tone; job: boolean; href: string; clash: boolean;
};

const APPT: Record<string, [string, Tone]> = { confirmed: ["Confirmed", "success"], showed: ["Showed", "success"], booked: ["Not confirmed", "warning"], noshow: ["No-show", "danger"] };

/** Jobs and GoHighLevel appointments from `from` (a local date) for a number of days, in time order. Row-level security decides what the user sees. */
export async function agenda(tx: Tx, loc: string, tz: string, from: string, days: number, personId = ""): Promise<AgendaItem[]> {
  type Row = { id: string; job: boolean; day: string; starts_at: Date; ends_at: Date | null; title: string | null; status: string; address: string | null; person_id: string | null; person: string | null; contact_id: string | null; full_name: string | null; email: string | null; phone: string | null };
  const kinds = visitKinds(await loadCompany(tx, loc));
  const rows = await tx<Row[]>`
    with b as (select (${from}::date)::timestamp at time zone ${tz} as f, (${from}::date + ${days}::int)::timestamp at time zone ${tz} as t),
    x as (
      select w.id, true as job, w.starts_at, w.ends_at, w.title, w.status, w.address, w.assigned_ghl_user_id as person_id, w.contact_id
      from work_orders w, b where w.location_id = ${loc} and w.status <> 'cancelled' and w.starts_at >= b.f and w.starts_at < b.t
      union all
      select a.id, false, a.starts_at, a.ends_at, case a.kind when 'water_test' then ${kinds.water_test} when 'installation' then ${kinds.installation} when 'service' then 'Service' else coalesce(a.title, 'Appointment') end,
        a.status, a.address, a.assigned_ghl_user_id, a.contact_id
      from appointments a, b where a.location_id = ${loc} and a.status not in ('cancelled', 'invalid') and a.starts_at >= b.f and a.starts_at < b.t)
    select x.*, to_char(x.starts_at at time zone ${tz}, 'YYYY-MM-DD') as day, u.name as person, c.full_name, c.email::text, c.phone
    from x left join contacts c on c.id = x.contact_id left join ghl_users u on u.location_id = ${loc} and u.ghl_id = x.person_id
    where ${personId} = '' or x.person_id = ${personId} order by x.starts_at limit 1000`;
  const end = (r: Row) => r.ends_at?.getTime() ?? r.starts_at.getTime() + 3600_000;
  return rows.map((r) => {
    const [status, tone] = r.job ? [JOB_STATUS[r.status as JobStatus].label, JOB_STATUS[r.status as JobStatus].tone as Tone] : APPT[r.status] ?? [r.status, "neutral" as Tone];
    return {
      id: r.id, day: r.day, startsAt: r.starts_at, endsAt: r.ends_at, title: r.title ?? "Appointment", who: r.contact_id ? displayName(r) : "No customer", person: r.person, personId: r.person_id, address: r.address, status, tone, job: r.job,
      href: r.job ? `/jobs/${r.id}` : r.contact_id ? `/customers/${r.contact_id}` : "/appointments",
      // The same person is booked twice at once.
      clash: !!r.person_id && r.status !== "completed" && r.status !== "noshow" && rows.some((o) => o.id !== r.id && o.person_id === r.person_id && o.starts_at.getTime() < end(r) && end(o) > r.starts_at.getTime()),
    };
  });
}

export const addDays = (iso: string, n: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86400_000).toISOString().slice(0, 10);
export const dayName = (iso: string, opts: Intl.DateTimeFormatOptions) => new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC", ...opts });
