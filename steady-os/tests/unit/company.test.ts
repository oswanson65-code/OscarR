import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { systemPrompt } from "@/lib/ai/prompt";
import { TOOLS, toolDefinitions } from "@/lib/ai/tools";
import { automationTemplates } from "@/lib/automations/templates";
import { newChecklist, messageSettings, type JobKind } from "@/lib/backoffice/types";
import { FieldError, readValue, showValue, type CustomField, type FieldKind } from "@/lib/company/fields";
import { FEATURE_IDS, plural, resolveProfile, say, sayAll, toCompany, visitKinds, withArticle } from "@/lib/company/profile";
import { METRICS } from "@/lib/metrics/definitions";
import { NAV } from "@/lib/nav/items";
import { ASK_CONSENT, textConsent } from "@/lib/own/consent";
import { schedules } from "@/lib/own/schedules";
import { standardWords } from "@/lib/own/settings";
import { ROOFER, STEADY } from "../support/db";

/** What Steady's customers, staff and AI read before the platform held more than one company. */
const before = JSON.parse(readFileSync(new URL("../support/steady-words.json", import.meta.url), "utf8"));
const json = (v: unknown) => JSON.parse(JSON.stringify(v));
const KINDS: JobKind[] = ["installation", "service", "delivery", "other"];
const everything = (c: typeof STEADY) => ({
  prompt: systemPrompt(c), tools: toolDefinitions(TOOLS, c), automations: automationTemplates(c), schedules: schedules(c),
  textConsent: textConsent(c), askConsent: ASK_CONSENT, messages: messageSettings({}), checklists: KINDS.map((k) => newChecklist(k, c.template)),
  words: standardWords(c), kinds: visitKinds(c), nav: sayAll(NAV, c), metrics: sayAll(METRICS, c),
});

describe("Steady reads exactly as it did", () => {
  const now = json(everything(STEADY));
  it.each(["prompt", "tools", "automations", "schedules", "textConsent", "askConsent", "messages"])("%s", (k) => expect(now[k]).toEqual(before[k]));
  it("checklists", () => { for (const [i, k] of KINDS.entries()) expect(now.checklists[i].map((c: { label: string }) => c.label)).toEqual(before.checklists[k]); });
  it("booking page, menus and reports", () => {
    expect(now.words).toEqual({ bookingTitle: "Book your free water test", bookingIntro: "We come to your home, test your water and show you the results.", leadTitle: "Ask us about your water" });
    expect(now.kinds).toEqual({ water_test: "Water test", installation: "Installation", service: "Service", other: "Appointment" });
    expect(now.nav).toEqual(json(NAV));
    expect(now.metrics).toEqual(json(METRICS));
  });
});

describe("another company", () => {
  it("never reads as Steady or a water company", () => {
    // Ids, links and codes stay the same for every company, and "replaces" is only shown next to GoHighLevel, so only what is read is checked.
    const read: string[] = [];
    const walk = (v: unknown, key = "") => {
      if (typeof v === "string") { if (!["id", "href", "replaces", "icon", "kind", "permission", "enum", "const"].includes(key)) read.push(v); }
      else if (Array.isArray(v)) v.forEach((x) => walk(x, key));
      else if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) walk(x, k);
    };
    walk(json(everything(ROOFER)));
    const text = read.map((t) => t.replace(/\/[a-z-]*water-test[a-z-]*|\b[a-z]+(_[a-z]+)+\b/g, ""));
    expect(text.length).toBeGreaterThan(200);
    expect(text.filter((t) => /steady|water|softener|filtration|contaminant|\bsalt\b/i.test(t))).toEqual([]);
  });
  it("uses its own name and visit", () => {
    expect(systemPrompt(ROOFER)).toContain("Peak Roofing CRM");
    expect(schedules(ROOFER).water_test.steps[0].text).toContain("roof inspection");
    expect(visitKinds(ROOFER).water_test).toBe("Roof inspection");
    expect(textConsent(ROOFER)).toMatch(/^Text me about my visit and my questions\./);
  });
  it("rewrites only whole phrases, once", () => {
    const named = toCompany({ id: "x", name: "Water test pros", brand: null, template: "home_service", is_home: false, profile: { visit: "estimate" }, features: {} });
    expect(say("Book a water test with Steady Water Co.", named)).toBe("Book an estimate with Water test pros.");
    expect(say("Free water tests and a free water test", ROOFER)).toMatch(/roof inspections and a free roof inspection/);
  });
  it("handles plurals and articles", () => {
    expect(["survey", "inquiry", "inspection", "wash"].map(plural)).toEqual(["surveys", "inquiries", "inspections", "washes"]);
    expect([withArticle("estimate"), withArticle("test")]).toEqual(["an estimate", "a test"]);
  });
  it("falls back to its template for blank words, and has every feature unless one is off", () => {
    expect(resolveProfile("home_service", { visit: "  ", work: "", visitFree: "yes", junk: 1 })).toEqual(resolveProfile("home_service", null));
    expect(resolveProfile("water_treatment", { work: "" }).work).toBe("");
    expect(FEATURE_IDS.filter((f) => !ROOFER.features[f])).toEqual(["gohighlevel"]);
  });
});

describe("a company's own fields", () => {
  const f = (kind: FieldKind, options: string[] = []): CustomField => ({ id: "1", label: "Roof", kind, options, position: 0 });
  it("reads answers and refuses ones that don't fit", () => {
    expect([readValue(f("number"), "1,250.5"), readValue(f("date"), "2026-02-28"), readValue(f("yes_no"), "no"), readValue(f("choice", ["Tile", "Metal"]), "Tile"), readValue(f("text"), "  ")]).toEqual([1250.5, "2026-02-28", false, "Tile", null]);
    for (const [field, v] of [[f("number"), "lots"], [f("date"), "2026-02-30"], [f("yes_no"), "maybe"], [f("choice", ["Tile", "Metal"]), "Slate"]] as const) expect(() => readValue(field, v)).toThrow(FieldError);
  });
  it("shows answers, including no and zero", () => {
    expect([showValue(f("yes_no"), false), showValue(f("number"), 0), showValue(f("date"), "2026-02-28"), showValue(f("text"), undefined)]).toEqual(["No", "0", "Feb 28, 2026", ""]);
  });
});
