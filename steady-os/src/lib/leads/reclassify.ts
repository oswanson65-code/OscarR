import "server-only";
import { withSystem } from "@/lib/db";
import { notLeadReason } from "@/lib/leads/classify";

type Row = {
  id: string; full_name: string | null; email: string | null; phone: string | null; lifecycle: string; lifecycle_source: string | null;
  has_deal: boolean; won: boolean; bought: boolean; has_appointment: boolean; is_team: boolean;
};

/** Moves contacts between lead, customer and "not a lead" from current records. A person's own choice is kept. */
export async function reclassifyContacts(locationId: string) {
  return withSystem(async (tx) => {
    const rows = await tx<Row[]>`
      select c.id, c.full_name, c.email::text, c.phone, c.lifecycle, c.lifecycle_source,
        exists (select 1 from opportunities o where o.contact_id = c.id) as has_deal,
        exists (select 1 from opportunities o where o.contact_id = c.id and o.status = 'won') as won,
        (c.flyra_customer_id is not null and not exists (select 1 from opportunities o where o.contact_id = c.id and o.status = 'open')) as bought,
        exists (select 1 from appointments a where a.contact_id = c.id and a.status <> 'invalid') as has_appointment,
        (exists (select 1 from ghl_users u where u.location_id = c.location_id and lower(u.email) = lower(c.email::text))
          or exists (select 1 from profiles p join memberships m on m.profile_id = p.id and m.active
                     where p.email = c.email and m.organization_id = c.organization_id)) as is_team
      from contacts c where c.location_id = ${locationId} and c.lifecycle <> 'archived'`;
    let changed = 0;
    for (const r of rows) {
      const manual = r.lifecycle_source === "manual";
      if (manual && r.lifecycle === "not_lead") continue;
      let next = r.lifecycle;
      let reason: string | null = null;
      if (r.won) next = "customer";
      else if (manual) continue;
      else if (r.bought) next = "customer"; // on Flyra's customer list, with no sale still open
      else if (r.lifecycle === "customer" && r.lifecycle_source !== "auto") continue; // set before this rule existed
      else {
        reason = notLeadReason({ name: r.full_name, email: r.email, phone: r.phone, hasDeal: r.has_deal, hasAppointment: r.has_appointment, isTeam: r.is_team });
        next = reason ? "not_lead" : "lead";
      }
      if (next === r.lifecycle) continue;
      await tx`update contacts set lifecycle = ${next}, lifecycle_source = 'auto', lifecycle_reason = ${reason} where id = ${r.id}`;
      changed++;
    }
    return changed;
  });
}
