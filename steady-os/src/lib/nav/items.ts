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

/** Steady HQ, for Steady only. The CRM pages above stay available under More pages. */
export const HQ_NAV: { main: NavItem[]; manage: NavItem[] } = {
  main: [
    { label: "Home", href: "/", icon: "House", keywords: "start headquarters" },
    { label: "My work", href: "/work", icon: "ClipboardCheck", permission: "hq.view", keywords: "tasks training saved recently viewed my role" },
    { label: "Sales call", href: "/sales", icon: "PhoneCall", permission: "hq.view", keywords: "cheat sheet script objections live call prices recommend" },
    { label: "Library", href: "/library", icon: "Library", permission: "hq.view", keywords: "sop procedures documents files resources manuals products handbook departments" },
    { label: "Academy", href: "/learn", icon: "GraduationCap", permission: "hq.view", keywords: "training courses lessons quizzes" },
    { label: "Ask Steady", href: "/ask", icon: "CircleHelp", permission: "hq.view", keywords: "question ai help" },
  ],
  manage: [
    { label: "Review", href: "/review", icon: "BadgeCheck", permission: "hq.approve", keywords: "approve drafts knowledge gaps content management questions" },
    { label: "Team", href: "/people", icon: "Users", permission: "hq.manage", keywords: "training sign-off assign org chart roles" },
    { label: "Locations", href: "/launch", icon: "MapPin", permission: "hq.manage", keywords: "launch open new location expansion" },
    { label: "Founder", href: "/founder", icon: "Lightbulb", permission: "hq.founder", keywords: "ideas decisions priorities private notes" },
  ],
};
const NO_SALES: Role[] = ["technician", "subcontractor", "accountant"];
/** What each kind of work opens most, right after Home. Phones show the first four. */
const FIRST: [Role[], string[]][] = [
  [["sales_rep", "appointment_setter", "customer_service"], ["/sales", "/library", "/work"]],
  [["technician", "subcontractor"], ["/library", "/work", "/learn"]],
  [["trainee", "employee"], ["/learn", "/library", "/work"]],
];
export function hqMain(roles: readonly Role[]): NavItem[] {
  const items = HQ_NAV.main.filter((i) => i.href !== "/sales" || roles.some((r) => !NO_SALES.includes(r)));
  const first = ["/", ...(FIRST.find(([r]) => roles.length > 0 && roles.every((x) => r.includes(x)))?.[1] ?? [])];
  return [...first.flatMap((h) => items.filter((i) => i.href === h)), ...items.filter((i) => !first.includes(i.href))];
}
export const HQ_CREATE: typeof CREATE = [
  { label: "Document, file or link", href: "/library/new", icon: "FileText", permission: "hq.edit" },
  { label: "Task", href: "/work?new=1", icon: "ListChecks", permission: "hq.manage" },
  { label: "Idea", href: "/founder?new=1", icon: "Lightbulb", permission: "hq.founder" },
  { label: "New location", href: "/launch?new=1", icon: "MapPin", permission: "hq.manage" },
];
