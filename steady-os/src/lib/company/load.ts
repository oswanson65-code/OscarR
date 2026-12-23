import "server-only";
import type { Tx } from "@/lib/db";
import { toCompany, type Company, type CompanyRow } from "@/lib/company/profile";
import type { CustomField } from "@/lib/company/fields";

/** The company a location belongs to. */
export async function loadCompany(tx: Tx, locationId: string): Promise<Company> {
  const [o] = await tx<CompanyRow[]>`select o.id, o.name, o.brand, o.template, o.is_home, o.profile, o.features from organizations o join locations l on l.organization_id = o.id where l.id = ${locationId}`;
  if (!o) throw new Error("No such location");
  return toCompany(o);
}

/** The company's own customer fields, in order. */
export const loadFields = async (tx: Tx, organizationId: string) => [...await tx<CustomField[]>`
  select id, label, kind, options, position from custom_fields where organization_id = ${organizationId} and not archived order by position, created_at`];
