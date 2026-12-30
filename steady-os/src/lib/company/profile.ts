/**
 * What makes one company's CRM its own: its words, its features and the template it started from.
 * Client-safe (no queries). Codes such as `water_test` stay the same in the database for every company;
 * only what people read changes.
 */
import type { Permission } from "@/lib/auth/permissions";

export type Profile = {
  /** For the AI: what the company is, and how it works and sounds. */
  about: string; voice: string; aiRules: string;
  /** The sales visit, such as "water test", and how it is offered to new leads. */
  visit: string; visitFree: boolean; visitOffer: string; visitPitch: string;
  /** What installing or doing the work is called on the calendar. */
  install: string;
  /** "your water" in "questions about your water". */
  topic: string;
  /** "water treatment" in "your water treatment estimate". May be empty. */
  work: string;
  bookingIntro: string; concernsLabel: string; concernsQuestion: string; concernsExample: string;
  /** Words that show a lead wants something specific, separated by commas. Empty means the template's own list. */
  serviceWords: string;
  estimateExample: string; jobExample: string; planName: string; planVisit: string;
};

export const TEMPLATES = {
  water_treatment: {
    label: "Water treatment", hint: "Water tests, filtration, softeners and drinking water.",
    profile: {
      about: "a residential water treatment company (whole-home filtration, water softeners, reverse osmosis drinking water systems, free in-home water tests, installation, filters, salt delivery, maintenance and memberships)",
      voice: "The company is premium, transparent and approachable, and never uses aggressive sales tactics. It grows by turning leads into profitable installed customers, not by chasing cheap leads.",
      aiRules: "Water treatment: do not make health, safety or contaminant-removal claims, and do not say a field test or TDS reading shows water is safe or unsafe to drink. Suggest certified laboratory testing when safety is the question.",
      visit: "water test", visitFree: true, visitOffer: "free in-home water test", visitPitch: "It takes about an hour and shows exactly what is in your water.",
      install: "Installation", topic: "your water", work: "water treatment",
      bookingIntro: "We come to your home, test your water and show you the results.",
      concernsLabel: "Water concerns", concernsQuestion: "What have you noticed about your water?", concernsExample: "Hard water spots, chlorine taste, well water…", serviceWords: "",
      estimateExample: "Whole-home filtration and softener", jobExample: "Softener install", planName: "Water care plan", planVisit: "Filter and softener service",
    },
  },
  home_service: {
    label: "Other home service", hint: "Any business that visits a customer, gives an estimate and does the work.",
    profile: {
      about: "a home service company that visits customers, gives estimates and does the work",
      voice: "The company is honest, clear and friendly, and never uses aggressive sales tactics. It grows by turning leads into profitable customers, not by chasing cheap leads.",
      aiRules: "Do not make health, safety, legal or savings claims, and do not promise results, prices or dates that a tool did not return.",
      visit: "estimate visit", visitFree: true, visitOffer: "free in-home estimate", visitPitch: "",
      install: "Installation", topic: "your project", work: "",
      bookingIntro: "We come to you, look at the work and give you a clear price.",
      concernsLabel: "What they need", concernsQuestion: "What do you need help with?", concernsExample: "What they asked for, and anything to know before the visit", serviceWords: "",
      estimateExample: "What the work is", jobExample: "What the work is", planName: "Service plan", planVisit: "Service visit",
    },
  },
} as const satisfies Record<string, { label: string; hint: string; profile: Profile }>;
export type TemplateId = keyof typeof TEMPLATES;
export const TEMPLATE_IDS = Object.keys(TEMPLATES) as TemplateId[];

/** Parts of the CRM a company can go without. A switched-off feature takes its permissions away, so its menus, pages and actions all go. */
export const FEATURES = {
  jobs: { label: "Jobs and schedule", permissions: ["jobs.view", "jobs.edit", "jobs.book", "jobs.view_all"], href: null },
  billing: { label: "Estimates, invoices, plans and price book", permissions: ["billing.view", "billing.edit"], href: null },
  marketing: { label: "Lead sources and ad spend", permissions: ["marketing.view"], href: null },
  automations: { label: "Follow-up automations", permissions: ["automations.manage"], href: null },
  ai: { label: "AI assistant", permissions: [], href: "/ai" },
  gohighlevel: { label: "GoHighLevel", permissions: [], href: "/workflows" },
} as const satisfies Record<string, { label: string; permissions: Permission[]; href: string | null }>;
export type FeatureId = keyof typeof FEATURES;
export const FEATURE_IDS = Object.keys(FEATURES) as FeatureId[];

export type Company = {
  id: string; name: string; template: TemplateId; home: boolean; profile: Profile; features: Record<FeatureId, boolean>;
  /** What the app and its AI are called for this company's people. */
  product: string; ai: string;
};
export type CompanyRow = { id: string; name: string; brand: { displayName?: string } | null; template: string; is_home: boolean; profile: unknown; features: unknown };

/** Saved words on top of the template's. A blank one falls back, except where blank means something. */
export function resolveProfile(template: TemplateId, raw: unknown): Profile {
  const base: Profile = TEMPLATES[template].profile;
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const blankOk = new Set(["work", "visitPitch", "aiRules", "serviceWords"]);
  return Object.fromEntries(Object.entries(base).map(([k, d]) => {
    const v = r[k];
    if (typeof d === "boolean") return [k, typeof v === "boolean" ? v : d];
    return [k, typeof v === "string" && (v.trim() || blankOk.has(k)) ? v.trim() : d];
  })) as Profile;
}

export function toCompany(o: CompanyRow): Company {
  const template = o.template in TEMPLATES ? (o.template as TemplateId) : "home_service";
  const name = o.brand?.displayName || o.name;
  const f = (o.features && typeof o.features === "object" ? o.features : {}) as Record<string, unknown>;
  return {
    id: o.id, name, template, home: o.is_home, profile: resolveProfile(template, o.profile),
    features: Object.fromEntries(FEATURE_IDS.map((k) => [k, f[k] !== false])) as Record<FeatureId, boolean>,
    product: o.is_home ? "Steady HQ" : `${name} CRM`, ai: o.is_home ? "Steady AI" : "AI assistant",
  };
}

export const upper = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
export const plural = (s: string) => (/[^aeiou]y$/i.test(s) ? `${s.slice(0, -1)}ies` : /(s|x|ch|sh)$/i.test(s) ? `${s}es` : `${s}s`);
/** Ends a sentence with a name, without doubling the dot in "Water Co.". */
export const endWith = (name: string) => (name.endsWith(".") ? name : `${name}.`);
/** "a free test", "an estimate". */
export const withArticle = (s: string) => `${/^[aeiou]/i.test(s) ? "an" : "a"} ${s}`;

/** The forms of a company's words that messages and labels need. */
export function words(c: Pick<Company, "profile">) {
  const p = c.profile, free = p.visitFree ? "free " : "";
  return {
    visit: p.visit, visits: plural(p.visit), Visit: upper(p.visit), Visits: upper(plural(p.visit)),
    freeVisit: free + p.visit, freeVisits: free + plural(p.visit), freeShort: free + p.visit.split(" ").at(-1),
    offer: p.visitOffer, offers: plural(p.visitOffer), topic: p.topic, work: p.work ? `${p.work} ` : "",
  };
}

/** The appointment types, as this company calls them. */
export const visitKinds = (c: Pick<Company, "profile">) => ({ water_test: words(c).Visit, installation: c.profile.install, service: "Service", other: "Appointment" });
export type VisitKind = keyof ReturnType<typeof visitKinds>;

/**
 * Puts the app's own standing text (labels, hints, descriptions) into this company's words. That text is written for
 * Steady, so for Steady it comes back unchanged. Never run it over anything a person or customer wrote.
 */
export function say(text: string, c: Company): string {
  const w = words(c);
  let t = text.replace(/\b(an? )?(free in-home |free )?([Ww])ater test(s?)\b/g, (_, article, free, first, many) => {
    const it = free === "free in-home " ? (many ? w.offers : w.offer) : free ? (many ? w.freeVisits : w.freeVisit) : many ? w.visits : w.visit;
    return article ? withArticle(it) : first === "W" ? upper(it) : it;
  });
  if (c.template !== "water_treatment") t = t.replace(/Filters and salt/g, "Supplies").replace(/ \(softener, RO or whole-home\)/g, "").replace(/monthly water education/g, "monthly tips").replace(/water-safety/g, "safety");
  if (!c.home) t = t.replace(/(?<=\S )Steady Water Co\.(?=$| [A-Z])/g, () => endWith(c.name)).replace(/Steady Water Co\.?/g, () => c.name).replace(/Steady (CRM|OS|HQ)/g, () => c.product).replace(/Steady AI/g, () => c.ai).replace(/Steady stage/g, "Counts as");
  return c.home ? t.replace(/Steady CRM/g, c.product) : t;
}
/** The same for a whole object, such as a list of definitions. */
export function sayAll<T>(v: T, c: Company): T {
  if (typeof v === "string") return say(v, c) as T;
  if (Array.isArray(v)) return v.map((x) => sayAll(x, c)) as T;
  if (v && typeof v === "object" && Object.getPrototypeOf(v) === Object.prototype) return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, sayAll(x, c)])) as T;
  return v;
}
