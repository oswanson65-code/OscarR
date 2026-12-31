import type { Role } from "@/lib/auth/permissions";
import type { NavGroup } from "@/lib/nav/items";
import type { TaskGroup } from "@/lib/actions/scoring";

/** What a person's day is built around. Someone with several roles can switch between theirs. */
export const HOMES = {
  lead: { label: "Running the company", roles: ["owner", "executive_admin"], queue: null,
    nav: ["/schedule", "/conversations", "/customers", "/pipeline", "/estimates", "/invoices", "/dashboard"] },
  ops: { label: "Operations", roles: ["location_manager", "general_manager"], queue: null, nav: ["/schedule", "/conversations", "/customers", "/actions", "/invoices"] },
  tech: { label: "My jobs", roles: ["technician"], queue: null, nav: ["/schedule", "/customers"] },
  sales: { label: "Sales", roles: ["sales_rep", "appointment_setter"], queue: ["calls", "replies", "appointments", "follow_ups"],
    nav: ["/conversations", "/schedule", "/pipeline", "/customers", "/leads", "/estimates"] },
  service: { label: "Customer care", roles: ["customer_service"], queue: ["replies", "calls", "appointments", "office"],
    nav: ["/conversations", "/schedule", "/customers", "/estimates", "/invoices"] },
  money: { label: "Money", roles: ["accountant"], queue: null, nav: ["/invoices", "/estimates", "/plans", "/customers", "/reports"] },
  marketing: { label: "Marketing", roles: ["marketing_manager"], queue: null, nav: ["/sources", "/leads", "/pipeline", "/customers"] },
} as const satisfies Record<string, { label: string; roles: Role[]; queue: TaskGroup[] | null; nav: string[] }>;
export type HomeKind = keyof typeof HOMES;

export const homesFor = (roles: readonly Role[]) => (Object.keys(HOMES) as HomeKind[]).filter((k) => HOMES[k].roles.some((r) => roles.includes(r)));

/** Home first, then the few pages this person uses every day. Everything else they may open sits under More, in its groups. */
export function arrange(nav: NavGroup[], roles: readonly Role[]): { main: NavGroup; more: NavGroup[] } {
  const daily: string[] = ["/", ...new Set(homesFor(roles).flatMap((k): readonly string[] => HOMES[k].nav))];
  const items = nav.flatMap((g) => g.items);
  return {
    main: { label: "", items: daily.flatMap((h) => items.filter((i) => i.href === h)) },
    more: nav.map((g) => ({ ...g, items: g.items.filter((i) => !daily.includes(i.href)) })).filter((g) => g.items.length > 0),
  };
}
