import "server-only";
import { withSystem, type Tx } from "@/lib/db";
import { loadSettings } from "@/lib/backoffice/settings";
import { localToday } from "@/lib/backoffice/flow";
import { flyraOn } from "@/lib/flyra/client";
import type { ContactHit } from "@/lib/backoffice/mutations";

export type PriceItem = { id: string; name: string; description: string; category: string; price: number; cost: number | null; taxable: boolean; active: boolean };
export type Person = { id: string; name: string };

export const priceBook = async (tx: Tx, loc: string, all = false) => [...await tx<PriceItem[]>`
  select id, name, description, category, price::float as price, cost::float as cost, taxable, active from price_book_items
  where location_id = ${loc} and (active or ${all}) order by active desc, category, name`];
export const team = async (tx: Tx, loc: string) => [...await tx<Person[]>`select ghl_id as id, coalesce(name, email::text, 'Team member') as name from ghl_users where location_id = ${loc} and active order by name`];

/** Everything the estimate, job and invoice forms need to open. */
export async function formData(tx: Tx, loc: string, contactId?: string | null) {
  const contact = contactId && /^[0-9a-f-]{36}$/i.test(contactId)
    ? (await tx<ContactHit[]>`select id, coalesce(full_name, email::text, phone, 'Unnamed contact') as name, concat_ws(' · ', phone, city) as detail from contacts where id = ${contactId} and location_id = ${loc}`)[0] ?? null
    : null;
  return { contact: contact && { ...contact }, items: await priceBook(tx, loc), people: await team(tx, loc), settings: await loadSettings(tx, loc), today: await localToday(tx, loc), flyra: await withSystem((sys) => flyraOn(sys, loc)) };
}
