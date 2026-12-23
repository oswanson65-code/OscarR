import { z } from "zod";
import { normalizePhone } from "@/lib/ghl/mappers";
import { ASK_CONSENT } from "@/lib/own/consent";
import { readTouch, type LeadIn } from "@/lib/own/leads";

const ALIASES: Record<string, string[]> = {
  name: ["name", "full_name", "fullname", "your_name"], firstName: ["firstname", "first_name", "fname"], lastName: ["lastname", "last_name", "lname"], phone: ["phone", "phone_number", "phonenumber", "tel", "mobile", "cell"],
  email: ["email", "email_address", "emailaddress"], message: ["message", "comments", "comment", "question", "concerns", "notes"], address: ["address", "street", "street_address", "address1"], city: ["city"], postalCode: ["postalcode", "postal_code", "zip", "zipcode", "zip_code"],
  smsConsent: ["smsconsent", "sms_consent", "text_consent"], page: ["page", "page_url", "url"], referrer: ["referrer"], website: ["website"],
};

/** Reads the common names forms use for the same thing. Unknown fields are kept, so nothing a customer typed is lost. */
export function leadFields(raw: unknown): Record<string, string> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new TypeError("not a form");
  const all = Object.entries(raw).filter(([, v]) => ["string", "number", "boolean"].includes(typeof v)).slice(0, 60).map(([k, v]) => [k.trim().slice(0, 60), String(v).trim().slice(0, 2000)] as const);
  const known = new Map(Object.entries(ALIASES).flatMap(([to, names]) => names.map((n) => [n, to] as const)));
  const out: Record<string, string> = {}, extra: string[] = [];
  for (const [k, v] of all) {
    const to = known.get(k.toLowerCase().replace(/[\s-]+/g, "_"));
    if (to) out[to] ||= v;
    else if (/^(utm_(source|medium|campaign|content|term)|gclid|fbclid|wbraid|gbraid|msclkid)$/.test(k)) out[k] = v;
    else if (v && !k.startsWith("_")) extra.push(`${k}: ${v}`);
  }
  if (extra.length) out.extra = extra.join("\n").slice(0, 2000);
  return out;
}

const schema = z.object({
  name: z.string().max(160).default(""), firstName: z.string().max(80).default(""), lastName: z.string().max(80).default(""),
  phone: z.string().max(40).default("").transform((v) => (v ? normalizePhone(v) : null)).refine((v) => v === null || /^\+1[2-9]\d{9}$/.test(v), "Enter your phone number with its area code"),
  email: z.union([z.literal(""), z.string().toLowerCase().email("Enter a valid email").max(200)]).default(""), message: z.string().max(2000).default(""), extra: z.string().default(""),
  address: z.string().max(200).default(""), city: z.string().max(80).default(""), postalCode: z.string().max(10).default(""), smsConsent: z.string().optional(), page: z.string().default(""), referrer: z.string().default(""), website: z.string().default(""),
}).refine((v) => v.phone || v.email, "Enter a phone number or an email, so we can answer you");

/** Checks a website lead. Null means a bot filled in the field people can't see. */
export function parseLead(raw: Record<string, string>, from: { ip: string | null; referer: string | null }): Omit<LeadIn, "provider"> | null {
  const v = schema.parse(raw);
  if (v.website) return null;
  const [first, ...rest] = v.name.split(/\s+/).filter(Boolean);
  return {
    firstName: v.firstName || first || null, lastName: v.lastName || rest.join(" ") || null, phone: v.phone, email: v.email || null, address: v.address || null, city: v.city || null, postalCode: v.postalCode || null, concerns: v.message || null,
    source: "Website form", message: [v.message, v.extra].filter(Boolean).join("\n") || "Asked to be contacted.", touch: readTouch(v.page || from.referer, v.referrer, raw),
    // Another website's form has its own wording, so what is saved says which page asked.
    consent: v.smsConsent === undefined ? undefined : { yes: /^(on|yes|true|1)$/i.test(v.smsConsent), wording: raw.wording === "ask" ? ASK_CONSENT : "The text message box on the website's own form", ip: from.ip },
  };
}
