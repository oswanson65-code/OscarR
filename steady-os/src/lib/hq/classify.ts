import type { Dept, Kind, SourceKind } from "@/lib/hq/types";

export type Found = { id: string; name: string; mime: string; size: number | null; modified: string | null; md5: string | null; url: string | null; path: string[] };

/** Which product a file is about, by the names suppliers use. The ids are the ones on the product pages. */
const PRODUCTS: [RegExp, string][] = [
  [/iron\s*(&|and)\s*sul|sulfur|peroxide/, "iron"], [/iron\s*breaker|well.*dual|dual.*well/, "well"], [/filter\s*soft\s*max|dual\s*tank|\bmax\b/, "dual"], [/filter\s*soft|softener\s*(\+|and|&)\s*carbon/, "combo"], [/salt\s*free|conditioner/, "saltfree"],
  [/tankless/, "ro7"], [/whole\s*(home|house)\s*(ro|reverse)/, "wholero"], [/(5|five)\s*stage|tank\s*style\s*ro|reverse\s*osmosis|\bro\b/, "ro5"], [/\bph\b|calcite|neutraliz/, "ph"], [/sediment/, "sed"], [/\buv\b|ultraviolet/, "uv"], [/carbon/, "carbon"], [/soften/, "soft"],
];
const CATEGORY: [RegExp, string, string[]][] = [
  [/brochure|flyer|sell sheet/, "Brochures", ["brochure"]], [/manual|instruction|owner s guide/, "Manuals", ["manual"]], [/valve|programming/, "Valve programming", ["valve", "programming"]], [/checklist|form|closeout|job prep|estimate sheet/, "Field forms", ["form"]],
  [/walkthrough|install/, "Installation", ["install"]], [/script|objection/, "Scripts", ["script"]], [/recruit|hiring|interview/, "Hiring", ["hiring"]],
];
const DEPT: [RegExp, Dept][] = [[/recruit|hiring|interview|onboarding pack/, "hiring"], [/install|plumb|valve|manual|brochure|field form|equipment|job prep|closeout|extra work/, "installations"], [/sales|\bva\b|script|objection|lead/, "sales"], [/marketing|\bads?\b|outreach/, "marketing"], [/care|warranty|complaint/, "care"], [/expansion|location|city/, "locations"], [/\bops\b|operations/, "operations"]];
const words = (s: string) => s.toLowerCase().replace(/\.[a-z0-9]{2,5}$/, "").replace(/[_-]+/g, " ");

export const productOf = (s: string) => PRODUCTS.find(([r]) => r.test(words(s)))?.[1] ?? null;
/** A first guess at where a file belongs, from its name, type and folders. Someone checks it before it's published. */
export function readFile(f: Pick<Found, "name" | "mime" | "path">, dept: Dept = "company"): { kind: Kind; title: string; department: Dept; category: string | null; tags: string[]; order: number | null; product: string | null; source: SourceKind } {
  const own = words(f.name), all = `${words(f.path.join(" "))} ${own}`;
  const category = CATEGORY.find(([r]) => r.test(own)) ?? CATEGORY.find(([r]) => r.test(all));
  const n = f.name.match(/^\s*(\d{1,3})[\s._)-]+(?=\D)/);
  const title = f.name.replace(/\.[A-Za-z0-9]{2,5}$/, "").replace(/^\s*\d{1,3}[\s._)-]+(?=\D)/, "").replace(/_+/g, " ").replace(/\s+/g, " ").trim().slice(0, 200);
  return {
    kind: f.mime.startsWith("video/") ? "video" : "file", title: title.length < 2 ? f.name.slice(0, 200) : title, department: dept !== "company" ? dept : DEPT.find(([r]) => r.test(all))?.[1] ?? "company",
    category: category?.[1] ?? null, tags: [...new Set([...(category?.[2] ?? []), ...f.path.slice(-2).map((p) => words(p).replace(/^\s*\d+\s*/, "").trim().slice(0, 40)).filter(Boolean)])], order: n ? Number(n[1]) : null, product: productOf(own),
    source: category?.[1] === "Brochures" || category?.[1] === "Manuals" ? "manufacturer" : "company",
  };
}

/** A slot is words that must all start a word in the file's name. A minus means the word must not be there, and | separates alternatives. */
export const fits = (slot: string, name: string) => {
  const n = ` ${name.toLowerCase().replace(/\.[a-z0-9]{2,5}$/, "").replace(/[^a-z0-9]+/g, " ").trim()} `;
  return slot.split("|").some((o) => o.trim().toLowerCase().split(/\s+/).every((w) => (w.startsWith("-") ? !n.includes(` ${w.slice(1)}`) : n.includes(` ${w}`))));
};
