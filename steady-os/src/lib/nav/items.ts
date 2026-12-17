import type { Permission } from "@/lib/auth/permissions";

export type NavItem = {
  label: string;
  href: string;
  icon: string; // lucide icon name, resolved in the sidebar
  permission: Permission;
  phase?: number; // set when the module is not built yet
  keywords?: string;
};
export type NavGroup = { label: string; items: NavItem[] };

/** Main navigation. Items are filtered by the user's permissions; unbuilt modules are shown only to settings managers. */
export const NAV: NavGroup[] = [
  {
    label: "Overview",
    items: [
      { label: "Dashboard", href: "/dashboard", icon: "LayoutDashboard", permission: "dashboard.view", keywords: "metrics kpi revenue executive dashboard" },
      { label: "Today", href: "/actions", icon: "ListChecks", permission: "actions.view", keywords: "tasks today daily action center" },
      { label: "Steady AI", href: "/ai", icon: "Sparkles", permission: "ai.use", keywords: "assistant ask chat" },
      { label: "Approvals", href: "/approvals", icon: "BadgeCheck", permission: "ai.use", keywords: "approve proposed messages" },
    ],
  },
  {
    label: "Sales",
    items: [
      { label: "Leads", href: "/leads", icon: "UserPlus", permission: "leads.view", keywords: "new contacts" },
      { label: "Pipeline", href: "/pipeline", icon: "KanbanSquare", permission: "pipeline.view", keywords: "opportunities deals kanban" },
      { label: "Conversations", href: "/conversations", icon: "MessagesSquare", permission: "conversations.view", keywords: "inbox sms email" },
      { label: "Appointments", href: "/appointments", icon: "CalendarDays", permission: "appointments.view", keywords: "water test calendar" },
      { label: "Estimates", href: "/soon/estimates", icon: "FileText", permission: "pipeline.view", phase: 4 },
      { label: "Follow-ups", href: "/follow-up", icon: "Repeat", permission: "leads.view", keywords: "recommendations reactivation no-show" },
    ],
  },
  {
    label: "Operations",
    items: [
      { label: "Customers", href: "/customers", icon: "Users", permission: "customers.view", keywords: "contacts profiles" },
      { label: "Water testing", href: "/soon/water-testing", icon: "Droplets", permission: "customers.view", phase: 4 },
      { label: "Installations", href: "/soon/installations", icon: "Wrench", permission: "customers.view", phase: 4 },
      { label: "Products and inventory", href: "/soon/products", icon: "Package", permission: "customers.view", phase: 4 },
      { label: "Service and maintenance", href: "/soon/service", icon: "ShieldCheck", permission: "customers.view", phase: 4 },
    ],
  },
  {
    label: "Marketing",
    items: [
      { label: "Marketing dashboard", href: "/soon/marketing", icon: "Megaphone", permission: "marketing.view", phase: 3 },
      { label: "Lead attribution", href: "/soon/attribution", icon: "Route", permission: "marketing.view", phase: 3 },
      { label: "Campaign performance", href: "/soon/campaigns", icon: "BarChart3", permission: "marketing.view", phase: 3 },
      { label: "Creative library", href: "/soon/creatives", icon: "Image", permission: "marketing.view", phase: 3 },
      { label: "Automations", href: "/automation", icon: "Workflow", permission: "automations.manage", keywords: "rules follow-up sequences" },
      { label: "Workflows", href: "/workflows", icon: "GitBranch", permission: "automations.manage", keywords: "gohighlevel ghl workflows sequences playbooks nurture reminders" },
    ],
  },
  {
    label: "Finance",
    items: [
      { label: "Revenue", href: "/soon/revenue", icon: "DollarSign", permission: "finance.view", phase: 5 },
      { label: "Invoices and payments", href: "/soon/invoices", icon: "Receipt", permission: "finance.view", phase: 4 },
      { label: "Memberships", href: "/soon/memberships", icon: "BadgeCheck", permission: "finance.view", phase: 4 },
      { label: "Forecasting", href: "/soon/forecasting", icon: "TrendingUp", permission: "finance.view", phase: 5 },
    ],
  },
  {
    label: "Management",
    items: [
      { label: "Employees", href: "/soon/employees", icon: "IdCard", permission: "users.manage", phase: 5 },
      { label: "Reports", href: "/soon/reports", icon: "FileBarChart", permission: "dashboard.view", phase: 5 },
      { label: "SOPs and knowledge base", href: "/soon/knowledge", icon: "BookOpen", permission: "actions.view", phase: 2 },
      { label: "Integrations", href: "/integrations", icon: "Plug", permission: "integrations.manage", keywords: "gohighlevel ghl connect" },
      { label: "Settings", href: "/settings", icon: "Settings", permission: "settings.manage", keywords: "brand users roles targets stages" },
    ],
  },
];

export const SOON: Record<string, { title: string; phase: number; summary: string }> = {
  marketing: { title: "Marketing dashboard", phase: 3, summary: "Ad spend, leads, booked and completed water tests, systems sold and contribution profit by platform, campaign and creative." },
  attribution: { title: "Lead attribution", phase: 3, summary: "First and last-touch reports from the original ad through the completed installation. First and last-touch data is already being captured from GoHighLevel." },
  campaigns: { title: "Campaign performance", phase: 3, summary: "Meta Ads and Google Ads campaigns ranked by completed installations and profit, not just cost per lead." },
  creatives: { title: "Creative library", phase: 3, summary: "Ad thumbnails, headlines, offers and hooks with their performance." },
  estimates: { title: "Estimates", phase: 4, summary: "Good, Better, Best proposals with e-signature, financing options and payment links." },
  "water-testing": { title: "Water testing", phase: 4, summary: "Mobile water test entry with branded PDF reports and product recommendations from verified specifications." },
  installations: { title: "Installations", phase: 4, summary: "Scheduling, technician assignment, checklists, photos, serial numbers and customer signatures." },
  products: { title: "Products and inventory", phase: 4, summary: "A catalog of the actual American Water Warehouse products you carry, with costs, pricing and stock levels." },
  service: { title: "Service and maintenance", phase: 4, summary: "Filter replacements, salt delivery and maintenance visits generated from each customer's equipment and plan." },
  revenue: { title: "Revenue", phase: 5, summary: "Collected revenue by location, service, product and salesperson from Stripe and QuickBooks." },
  invoices: { title: "Invoices and payments", phase: 4, summary: "Branded invoices, Stripe payment links, outstanding balances and collected revenue." },
  memberships: { title: "Memberships", phase: 4, summary: "Recurring service plans, MRR, renewals, failed payments and churn." },
  forecasting: { title: "Forecasting", phase: 5, summary: "Revenue forecasts and scenario planning from actual conversion data." },
  employees: { title: "Employees", phase: 5, summary: "Role dashboards, performance metrics and commission plans with approvals." },
  reports: { title: "Reports", phase: 5, summary: "Scheduled weekly and monthly business reports." },
  knowledge: { title: "SOPs and knowledge base", phase: 2, summary: "Training, product manuals, scripts and SOPs that Steady AI can cite." },
};
