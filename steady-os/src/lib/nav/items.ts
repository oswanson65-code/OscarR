import type { Permission, Role } from "@/lib/auth/permissions";

export type NavItem = {
  label: string;
  href: string;
  icon: string; // lucide icon name, resolved in the sidebar
  /** Left out when everyone who can sign in may open it. */
  permission?: Permission;
  keywords?: string;
  /** Only for whoever runs the platform, whatever their role in this company. */
  platform?: boolean;
};
export type NavGroup = { label: string; items: NavItem[] };

/** Main navigation, filtered by the user's permissions. */
export const NAV: NavGroup[] = [
  {
    label: "Work",
    items: [
      { label: "Home", href: "/", icon: "House", keywords: "start today my day" },
      { label: "Dashboard", href: "/dashboard", icon: "LayoutDashboard", permission: "actions.view_team", keywords: "metrics numbers kpi revenue executive" },
      { label: "To do", href: "/actions", icon: "ListChecks", permission: "actions.view", keywords: "today tasks daily action center to do" },
      { label: "Schedule", href: "/schedule", icon: "CalendarDays", permission: "jobs.view", keywords: "calendar jobs dispatch installs water test appointments" },
      { label: "Inbox", href: "/conversations", icon: "MessagesSquare", permission: "conversations.view", keywords: "conversations sms texts email" },
      { label: "Leaderboard", href: "/leaderboard", icon: "Trophy", permission: "pipeline.view", keywords: "top sellers sales team technicians" },
    ],
  },
  {
    label: "Sales",
    items: [
      { label: "Customers", href: "/customers", icon: "Users", permission: "customers.view", keywords: "contacts profiles" },
      { label: "Leads", href: "/leads", icon: "UserPlus", permission: "leads.view", keywords: "new contacts" },
      { label: "Pipeline", href: "/pipeline", icon: "KanbanSquare", permission: "pipeline.view", keywords: "opportunities deals kanban" },
      { label: "Reports", href: "/reports", icon: "FileBarChart", permission: "dashboard.view", keywords: "funnel growth simulator aging recurring revenue" },
    ],
  },
  {
    label: "Money",
    items: [
      { label: "Estimates", href: "/estimates", icon: "FileText", permission: "billing.view", keywords: "quotes proposals approve sign" },
      { label: "Invoices", href: "/invoices", icon: "Receipt", permission: "billing.view", keywords: "payments bills owed overdue" },
      { label: "Service plans", href: "/plans", icon: "Repeat", permission: "billing.view", keywords: "subscriptions memberships recurring maintenance mrr" },
      { label: "Price book", href: "/price-book", icon: "Tags", permission: "billing.view", keywords: "products services prices catalog" },
    ],
  },
  {
    label: "Automation",
    items: [
      { label: "Steady AI", href: "/ai", icon: "Sparkles", permission: "ai.use", keywords: "assistant ask chat" },
      { label: "Approvals", href: "/approvals", icon: "BadgeCheck", permission: "ai.use", keywords: "approve proposed messages" },
      { label: "Follow-ups", href: "/follow-up", icon: "BellRing", permission: "leads.view", keywords: "recommendations reactivation no-show" },
      { label: "Automations", href: "/automation", icon: "Workflow", permission: "automations.manage", keywords: "rules follow-up sequences" },
      { label: "Workflows", href: "/workflows", icon: "GitBranch", permission: "automations.manage", keywords: "gohighlevel ghl workflows sequences playbooks nurture reminders" },
      { label: "Lead sources", href: "/sources", icon: "Route", permission: "marketing.view", keywords: "attribution ad spend cost per lead cac profit marketing roi" },
    ],
  },
  {
    label: "Setup",
    items: [
      { label: "Integrations", href: "/integrations", icon: "Plug", permission: "integrations.manage", keywords: "gohighlevel ghl connect" },
      { label: "Settings", href: "/settings", icon: "Settings", permission: "settings.manage", keywords: "brand users roles targets stages tax messages back office" },
      { label: "Companies", href: "/companies", icon: "Building2", permission: "settings.manage", platform: true, keywords: "add company switch features platform" },
    ],
  },
];

/** What the Create button offers. */
export const CREATE: Pick<NavItem, "label" | "href" | "icon" | "permission">[] = [
  { label: "Job", href: "/jobs/new", icon: "Wrench", permission: "jobs.book" },
  { label: "Service plan", href: "/plans?new=1", icon: "Repeat", permission: "billing.edit" },
  { label: "Invoice", href: "/invoices/new", icon: "Receipt", permission: "billing.edit" },
  { label: "Estimate", href: "/estimates/new", icon: "FileText", permission: "billing.edit" },
  { label: "Lead or customer", href: "/leads?new=1", icon: "UserPlus", permission: "leads.edit" },
];

/** Where customer work happens. */
export const FLYRA = "https://app.flyra.io";

const SELLS: Role[] = ["sales_rep", "appointment_setter", "customer_service"], FIELD: Role[] = ["technician", "subcontractor"], LEADS: Role[] = ["owner", "executive_admin", "general_manager", "location_manager", "marketing_manager", "trainee"];
/** Who has which cheat sheet. The pages check the same thing. */
export const sheetsFor = (roles: readonly Role[]) => ({ sales: roles.some((r) => SELLS.includes(r) || LEADS.includes(r)), field: roles.some((r) => FIELD.includes(r) || LEADS.includes(r)) });

/** Steady HQ, for Steady only: training and company knowledge. The older CRM pages are listed under Settings. */
export function hqMain(roles: readonly Role[]): NavItem[] {
  const s = sheetsFor(roles);
  return [
    { label: "Home", href: "/", icon: "House", keywords: "start" },
    { label: "Academy", href: "/learn", icon: "GraduationCap", permission: "hq.view", keywords: "training courses lessons quizzes onboarding" },
    ...(s.sales || s.field ? [{ label: "Cheat Sheets", href: s.sales && s.field ? "/sheets" : s.sales ? "/sales" : "/field", icon: "ClipboardCheck", permission: "hq.view" as const, keywords: "live call script objections install checklist field" }] : []),
    { label: "Resource Library", href: "/library", icon: "Library", permission: "hq.view", keywords: "documents files manuals brochures videos" },
    { label: "SOPs", href: "/sops", icon: "ListChecks", permission: "hq.view", keywords: "procedures how to policies" },
    { label: "Ask Steady", href: "/ask", icon: "CircleHelp", permission: "hq.view", keywords: "question ai help" },
  ];
}
export const HQ_ADMIN: NavItem[] = [
  { label: "People", href: "/people", icon: "Users", permission: "hq.manage", keywords: "invite add person training progress sign-off roles" },
  { label: "Locations", href: "/launch", icon: "MapPin", permission: "hq.manage", keywords: "add location launch expansion" },
  { label: "Content Management", href: "/review", icon: "BadgeCheck", permission: "hq.approve", keywords: "review approve publish drafts google drive questions" },
  { label: "Settings", href: "/setup", icon: "Settings", permission: "settings.manage", keywords: "brand google drive integrations older crm screens" },
];
