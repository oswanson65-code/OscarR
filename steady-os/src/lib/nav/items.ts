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
      { label: "Executive dashboard", href: "/dashboard", icon: "LayoutDashboard", permission: "dashboard.view", keywords: "metrics kpi revenue" },
      { label: "Daily action center", href: "/actions", icon: "ListChecks", permission: "actions.view", keywords: "tasks today" },
      { label: "Steady AI", href: "/soon/steady-ai", icon: "Sparkles", permission: "actions.view", phase: 2 },
    ],
  },
  {
    label: "Marketing",
    items: [
      { label: "Marketing dashboard", href: "/soon/marketing", icon: "Megaphone", permission: "marketing.view", phase: 3 },
      { label: "Lead attribution", href: "/soon/attribution", icon: "Route", permission: "marketing.view", phase: 3 },
      { label: "Campaign performance", href: "/soon/campaigns", icon: "BarChart3", permission: "marketing.view", phase: 3 },
      { label: "Creative library", href: "/soon/creatives", icon: "Image", permission: "marketing.view", phase: 3 },
      { label: "Marketing automation", href: "/soon/automation", icon: "Workflow", permission: "marketing.view", phase: 2 },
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
      { label: "Follow-up center", href: "/soon/follow-up", icon: "Repeat", permission: "pipeline.view", phase: 2 },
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
  "steady-ai": { title: "Steady AI", phase: 2, summary: "A conversational assistant that answers questions from your verified business data, cites the records behind each figure, and asks for approval before any action." },
  marketing: { title: "Marketing dashboard", phase: 3, summary: "Ad spend, leads, booked and completed water tests, systems sold and contribution profit by platform, campaign and creative." },
  attribution: { title: "Lead attribution", phase: 3, summary: "First and last-touch reports from the original ad through the completed installation. First and last-touch data is already being captured from GoHighLevel." },
  campaigns: { title: "Campaign performance", phase: 3, summary: "Meta Ads and Google Ads campaigns ranked by completed installations and profit, not just cost per lead." },
  creatives: { title: "Creative library", phase: 3, summary: "Ad thumbnails, headlines, offers and hooks with their performance." },
  automation: { title: "Marketing automation", phase: 2, summary: "Manage GoHighLevel workflows with test mode, execution history and approvals, without duplicate sequences." },
  estimates: { title: "Estimates", phase: 4, summary: "Good, Better, Best proposals with e-signature, financing options and payment links." },
  "follow-up": { title: "Follow-up center", phase: 2, summary: "AI-recommended follow-ups that respect consent, quiet hours and frequency limits." },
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
