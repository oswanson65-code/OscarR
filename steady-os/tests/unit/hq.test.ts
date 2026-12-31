import { describe, expect, it } from "vitest";
import { STARTER } from "@/lib/hq/starter";
import { recommend } from "@/lib/hq/recommend";
import { matchAnswers, type Answer } from "@/components/hq/sales-call";
import { embed, fileType, KIND_IDS } from "@/lib/hq/types";

const NOW = new Date("2026-12-30T12:00:00Z"), slugs = new Set(STARTER.map((d) => d.slug));
describe("starter library", () => {
  it("has no repeated or broken addresses", () => {
    expect(STARTER.map((d) => d.slug).filter((s, i, a) => a.indexOf(s) !== i)).toEqual([]);
    expect(STARTER.filter((d) => !/^[a-z0-9][a-z0-9-]{1,90}$/.test(d.slug) || !KIND_IDS.includes(d.kind))).toEqual([]);
    expect(STARTER.flatMap((d) => (d.links ?? []).filter((l) => !slugs.has(l.to) || l.to === d.slug).map((l) => `${d.slug} > ${l.to}`))).toEqual([]);
  });
  it("only claims a source it can point to", () => expect(STARTER.filter((d) => ["public", "manufacturer"].includes(d.source_kind!) && !d.source_url).map((d) => d.slug)).toEqual([]));
  it("keeps hiring away from everyone but managers", () => expect(STARTER.filter((d) => d.department === "hiring" && d.level !== "managers").map((d) => d.slug)).toEqual([]));
  it("has a right answer for every quiz question", () => expect(STARTER.flatMap((d) => (d.data?.quiz ?? []).filter((q) => q.a === undefined || q.a < 0 || q.o.length < 2 || q.o.some((o) => o.startsWith("*"))).map((q) => q.q))).toEqual([]));
  it("lets everyone who must take a course see its lessons", () => {
    const by = new Map(STARTER.map((d) => [d.slug, d]));
    const bad = STARTER.filter((d) => d.kind === "course").flatMap((c) => c.data!.required_for!.flatMap((r) => [c, ...c.links!.map((l) => by.get(l.to)!)].filter((d) => (d.audience?.length ? !d.audience.includes(r) : r === "subcontractor")).map((d) => `${r}: ${d.slug}`)));
    expect(bad).toEqual([]);
  });
  it("has a launch plan whose steps, documents and order all exist", () => {
    const steps = STARTER.find((d) => d.kind === "template")!.data!.phases!.flatMap((p) => p.steps), ids = steps.map((s) => s.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(steps.flatMap((s) => [...(s.after ?? []).filter((a) => !ids.includes(a) || steps.find((x) => x.id === a)!.day! > s.day!), ...(s.docs ?? []).filter((d) => !slugs.has(d))].map((x) => `${s.id} > ${x}`))).toEqual([]);
  });
  it("covers the questions and products the sales call needs", () => {
    expect(STARTER.filter((d) => d.kind === "product").map((d) => d.data!.id).sort()).toEqual(["carbon", "combo", "complete", "dual", "iron", "ph", "ro5", "ro7", "saltfree", "sed", "soft", "uv", "well", "wholero"]);
    for (const s of ["call-open", "call-discover", "call-replace", "call-city", "call-well", "call-price", "call-close", "call-after", "sales-academy", "installer-academy"]) expect(slugs).toContain(s);
  });
});

describe("sales call", () => {
  const answers = STARTER.filter((d) => d.kind === "answer").map((d) => ({ id: d.slug, slug: d.slug, title: d.title, data: d.data, status: "approved", related: null })) as Answer[];
  it.each([["That is too expensive", "too-expensive"], ["too expensive", "too-expensive"], ["husband", "talk-to-spouse"], ["I need to talk to my spouse", "talk-to-spouse"], ["another quote", "another-quote"], ["buy one online", "buy-online"], ["amazon", "buy-online"], ["think about it", "think-about-it"], ["why should I choose steady", "why-steady"], ["come test my water", "come-test-water"], ["already treated", "already-treated"], ["why is your system cheaper", "why-cheaper"], ["need a softener", "need-softener"], ["monthly payments", "financing"], ["pfas", "pfas"]])("finds “%s”", (q, slug) => expect(matchAnswers(answers, q)[0]?.slug).toBe(slug));
  it.each([["5", "3", "one", false, "combo"], ["5", "3", "two", false, "combo"], ["6", "2", "one", true, "combo"], ["2", "4", "two", true, "combo"], ["4", "7", "two", true, "combo"], ["4", "8", "two", true, "dual"]])("%s people, %s baths, %s tank space: XL is %s, %s", (people, baths, space, xl, id) => {
    const r = recommend({ src: "city", town: "Charlotte", confirmed: true, want: ["spots", "taste"], hard: "4", hardUnit: "grains", people, baths, drain: "yes", power: "yes", space: space as "one" }, NOW);
    expect(r.checks.some((c) => c.includes("XL size"))).toBe(xl);
    expect(r.items.map((i) => i.id)).toEqual([id]); expect(r.outcome).toBe(xl ? "review" : "ready");
  });
  it("says nothing matched instead of guessing", () => expect(matchAnswers(answers, "do you fix roofs")).toEqual([]));

  it("won’t name equipment for a well with existing equipment and no lab results", () => {
    const r = recommend({ src: "well", want: ["iron", "sulfur"], have: ["softener"], oldAge: "over10", oldWorks: "unsure", people: "4", baths: "2", drain: "yes", power: "yes", space: "two" }, NOW);
    expect(r.outcome).toBe("testing"); expect(r.items).toEqual([]); expect(r.missing).toEqual(expect.arrayContaining(["Iron", "Manganese", "pH", "Coliform bacteria result"]));
  });
  const lab = { iron: "1.2", mn: "0.02", ph: "7.1", nitrate: "1" }, home = { people: "3", baths: "2", drain: "yes", power: "yes", space: "two" } as const;
  it("stops for bacteria, high nitrate and an old report", () => {
    const well = { src: "well", want: ["iron"], hard: "10", hardUnit: "grains", lab, labDate: "2026-11-01", coli: "absent", ...home } as const;
    expect(recommend({ ...well, want: ["iron"] }, NOW)).toMatchObject({ outcome: "review", items: [{ id: "well" }] });
    expect(recommend({ ...well, want: ["iron"], lab: { ...lab, iron: "7" } }, NOW)).toMatchObject({ outcome: "review", items: [{ id: "well" }] });
    expect(recommend({ ...well, want: ["iron"], lab: { ...lab, iron: "7.1" } }, NOW)).toMatchObject({ outcome: "review", items: [{ id: "iron" }] });
    expect(recommend({ ...well, want: ["iron"], coli: "present" }, NOW)).toMatchObject({ outcome: "review", stop: true, items: [] });
    expect(recommend({ ...well, want: ["iron"], lab: { ...lab, nitrate: "12" } }, NOW)).toMatchObject({ stop: true, items: [] });
    expect(recommend({ ...well, want: ["iron"], labDate: "2025-06-01" }, NOW)).toMatchObject({ outcome: "testing", items: [] });
  });
  it("never settles hardness from a town average", () => {
    const c = { src: "city", town: "Fort Mill", confirmed: true, want: ["spots"], ...home } as const;
    expect(recommend({ ...c, want: ["spots"] }, NOW)).toMatchObject({ outcome: "testing", items: [] });
    expect(recommend({ ...c, want: ["spots"], hard: "2", hardUnit: "grains" }, NOW)).toMatchObject({ items: [], skip: [["Softener", expect.any(String)]] });
  });
  it("is ready only when nothing is missing, and picks catalytic carbon for chloramine", () => {
    expect(recommend({ src: "city", town: "Waxhaw", confirmed: true, want: ["taste"], ...home }, NOW)).toMatchObject({ outcome: "ready", catalytic: true, items: [{ id: "carbon" }] });
    expect(recommend({ src: "city", want: ["taste"] }, NOW).outcome).toBe("info");
  });
});

describe("files and videos", () => {
  it("shows known video sites and refuses anything else", () => {
    expect(embed("https://www.youtube.com/watch?v=dQw4w9WgXcQ")).toBe("https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ");
    for (const u of ["http://youtube.com/watch?v=dQw4w9WgXcQ", "https://youtube.com.evil.test/watch?v=dQw4w9WgXcQ", "javascript:alert(1)", "https://www.skool.com/x", null]) expect(embed(u)).toBeNull();
  });
  it("refuses web pages as uploads", () => { for (const f of ["a.html", "a.svg", "a.exe", "a"]) expect(fileType(f)).toBeNull(); expect(fileType("Manual.PDF")).toBe("application/pdf"); });
});
