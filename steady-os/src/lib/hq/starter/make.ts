import type { Role } from "@/lib/auth/permissions";
import type { Content, Data, Dept, LinkRef, Quiz, Step } from "@/lib/hq/types";

/**
 * Helpers for the starter library. Everything here arrives "awaiting approval": employees see none of it until the owner
 * approves it. Documents tagged needs-details have a gap only the owner can fill, and say so in the text.
 */
export const SITE = "https://steadywaterco.com", AWW = "https://americanwaterwarehouse.com", PHONE = "(803) 984-0348", CHECKED = "December 30, 2026";
export const SELLS: Role[] = ["sales_rep", "appointment_setter", "customer_service", "location_manager", "general_manager", "marketing_manager"];
export const FIELD: Role[] = ["technician", "subcontractor", "location_manager", "general_manager"];
export const STAFF: Role[] = ["owner", "executive_admin", "location_manager", "marketing_manager", "sales_rep", "appointment_setter", "technician", "customer_service", "accountant", "general_manager", "employee", "trainee"];
export const ALL: Role[] = [...STAFF, "subcontractor"];

type Extra = Partial<Omit<Content, "slug" | "kind" | "title" | "department" | "data" | "links">> & { see?: string[]; need?: boolean };
export type Doc = Content & { slug: string };
const links = (see: string[] = []): LinkRef[] => see.map((to) => ({ to, rel: "related" }));
export function doc(kind: Content["kind"], slug: string, title: string, department: Dept, data: Data, { see, need, tags = [], ...x }: Extra = {}): Doc {
  return { slug, kind, title, department, data, source_kind: "draft", links: links(see), tags: need ? [...tags, "needs-details"] : tags, ...x };
}
/** A step is "Do this", or "Do this | how", or "Do this | how | If something, then something". */
export const steps = (list: string[]): Step[] => list.map((s) => { const [t, how, decide] = s.split(" | "); return { t, ...(how && { how }), ...(decide && { decide }) }; });
type Sop = Omit<Data, "steps"> & { steps: string[] };
export const sop = (slug: string, title: string, dept: Dept, summary: string, d: Sop, x: Extra = {}) => doc("sop", slug, title, dept, { ...d, steps: steps(d.steps) }, { summary, review_days: 180, ...x });
/** A quiz line is "Question? | wrong | *right | wrong". */
export const quiz = (list: string[]): Quiz[] => list.map((s) => { const [q, ...o] = s.split(" | "); return { q, o: o.map((x) => x.replace(/^\*/, "")), a: o.findIndex((x) => x.startsWith("*")) }; });
export const lesson = (slug: string, title: string, dept: Dept, minutes: number, body: string, q: string[], x: Extra & { practice?: string } = {}) => {
  const { practice, ...rest } = x;
  return doc("lesson", slug, title, dept, { minutes, quiz: quiz(q), pass: 80, ...(practice && { practical: true, practice }) }, { body: body.trim(), ...rest });
};
export const course = (slug: string, title: string, dept: Dept, summary: string, required_for: Role[], order: number, parts: [string, string[]][], x: Extra = {}): Doc =>
  ({ ...doc("course", slug, title, dept, { required_for, order }, { summary, ...x }), links: parts.flatMap(([section, ls]) => ls.map((to) => ({ to, rel: "lesson" as const, section }))) });
