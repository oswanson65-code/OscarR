/**
 * Role → permission matrix. The database table `role_permissions` (migration 20261217000001) holds the same
 * matrix for row-level security; `tests/permissions.test.ts` fails if the two ever differ.
 * Safe to import from client components: it holds no secrets.
 */
export const ROLES = [
  "owner",
  "executive_admin",
  "location_manager",
  "marketing_manager",
  "sales_rep",
  "appointment_setter",
  "technician",
  "customer_service",
  "accountant",
  "general_manager",
  "employee",
  "subcontractor",
  "trainee",
] as const;
export type Role = (typeof ROLES)[number];

export const ROLE_LABELS: Record<Role, string> = {
  owner: "Owner",
  executive_admin: "Executive administrator",
  location_manager: "Operations manager",
  marketing_manager: "Marketing manager",
  sales_rep: "Sales representative",
  appointment_setter: "Appointment setter",
  technician: "Plumber or technician",
  customer_service: "Customer care",
  accountant: "Accountant",
  general_manager: "General manager",
  employee: "Employee",
  subcontractor: "Subcontracted plumber",
  trainee: "Trainee",
};

export const PERMISSIONS = [
  "dashboard.view",
  "actions.view",
  "actions.view_team",
  "leads.view",
  "leads.edit",
  "pipeline.view",
  "pipeline.edit",
  "conversations.view",
  "conversations.reply",
  "appointments.view",
  "appointments.edit",
  "customers.view",
  "customers.edit",
  "marketing.view",
  "finance.view",
  "integrations.manage",
  "settings.manage",
  "users.manage",
  "audit.view",
  "ai.use",
  "ai.approve",
  "automations.manage",
  "jobs.view",
  "jobs.edit",
  "jobs.book",
  "jobs.view_all",
  "customers.view_all",
  "billing.view",
  "billing.edit",
  "hq.view",
  "hq.edit",
  "hq.approve",
  "hq.standards",
  "hq.manage",
  "hq.founder",
] as const;
export type Permission = (typeof PERMISSIONS)[number];

/** Without the two view_all permissions a person sees only the jobs they are on and those customers. */
const BOOKING: Permission[] = ["jobs.view", "jobs.edit", "jobs.book", "jobs.view_all"];
const BACK_OFFICE: Permission[] = [...BOOKING, "billing.view", "billing.edit"];
const ALL_SALES: Permission[] = [
  "leads.view", "leads.edit", "pipeline.view", "pipeline.edit", "conversations.view", "conversations.reply",
  "appointments.view", "appointments.edit", "customers.view", "customers.view_all", "customers.edit",
];

/** Steady HQ. Editors write drafts, managers approve for their own location, and hq.standards approves for the whole company. */
const HQ_MANAGER: Permission[] = ["hq.view", "hq.edit", "hq.approve", "hq.manage"];
const MANAGER: Permission[] = [
  "dashboard.view", "actions.view", "actions.view_team", ...ALL_SALES, "marketing.view", "finance.view",
  "ai.use", "ai.approve", "automations.manage", ...BACK_OFFICE, ...HQ_MANAGER,
];

export const ROLE_PERMISSIONS: Record<Role, readonly Permission[]> = {
  owner: [
    "dashboard.view", "actions.view", "actions.view_team", ...ALL_SALES, "marketing.view", "finance.view",
    "integrations.manage", "settings.manage", "users.manage", "audit.view", "ai.use", "ai.approve", "automations.manage", ...BACK_OFFICE,
    ...HQ_MANAGER, "hq.standards", "hq.founder",
  ],
  executive_admin: [
    "dashboard.view", "actions.view", "actions.view_team", ...ALL_SALES, "marketing.view", "finance.view",
    "integrations.manage", "settings.manage", "audit.view", "ai.use", "ai.approve", "automations.manage", ...BACK_OFFICE,
    ...HQ_MANAGER, "hq.standards",
  ],
  location_manager: MANAGER,
  general_manager: MANAGER,
  employee: ["hq.view", "ai.use"],
  trainee: ["hq.view", "ai.use"],
  // Only documents that name subcontractors. No customers, jobs or company figures.
  subcontractor: ["hq.view", "ai.use"],
  marketing_manager: ["actions.view", "leads.view", "pipeline.view", "customers.view", "customers.view_all", "marketing.view", "ai.use", "hq.view", "hq.edit"],
  sales_rep: ["actions.view", ...ALL_SALES, "ai.use", "ai.approve", ...BACK_OFFICE, "hq.view"],
  appointment_setter: [
    "actions.view", "leads.view", "leads.edit", "pipeline.view", "pipeline.edit", "conversations.view",
    "conversations.reply", "appointments.view", "appointments.edit", "customers.view", "customers.view_all", "ai.use", "ai.approve", ...BOOKING, "hq.view",
  ],
  technician: ["actions.view", "appointments.view", "customers.view", "ai.use", "jobs.view", "jobs.edit", "hq.view"],
  customer_service: [
    "actions.view", "leads.view", "pipeline.view", "conversations.view", "conversations.reply", "appointments.view",
    "appointments.edit", "customers.view", "customers.view_all", "customers.edit", "ai.use", "ai.approve", ...BACK_OFFICE, "hq.view",
  ],
  accountant: ["actions.view", "dashboard.view", "finance.view", "customers.view", "customers.view_all", "ai.use", "jobs.view", "jobs.view_all", "billing.view", "billing.edit", "hq.view"],
};

export function permissionsFor(roles: readonly Role[]): Set<Permission> {
  const out = new Set<Permission>();
  for (const r of roles) for (const p of ROLE_PERMISSIONS[r]) out.add(p);
  return out;
}
