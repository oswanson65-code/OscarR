import { describe, expect, it } from "vitest";
import { fits, productOf, readFile } from "@/lib/hq/classify";
import { STARTER } from "@/lib/hq/starter";
import { driveRef } from "@/lib/hq/types";

const slots = STARTER.flatMap((i) => (i.data?.slot ? [[i.slug, i.data.slot] as const] : [])), lands = (n: string) => slots.filter(([, s]) => fits(s, n)).map(([k]) => k);
describe("sorting files from Google Drive", () => {
  it("puts a file on the one lesson that is waiting for it, and nowhere else", () => {
    const want = { "01 Installation walkthrough.mp4": "watch-the-full-install", "Installation Video.mp4": "watch-the-full-install", "Valve assembly and programming video": "watch-valve-assembly", "01 Valve programming walkthrough.mov": "valve-programming", "Programming Valve Video.mp4": "valve-programming", "Tank style RO assembly": "watch-ro-assembly", "Tankless RO video": "watch-tankless-ro", "HW Install Guide slides": "site-layouts", "Installer rate sheet.pdf": "installer-labor-rates" };
    for (const [n, s] of Object.entries(want)) expect(lands(n), n).toEqual([s]);
    for (const n of ["Tankless RO brochure", "5-stage RO brochure", "FilterSoft Pro", "Form: field checklist", "START HERE installer guide", "Pricing sheet"]) expect(lands(n), n).toEqual([]);
  });
  it("guesses the product, category and order from the name", () => {
    expect(["01 FilterSoft Pro.pdf", "02 FilterSoft MAX.pdf", "Iron and sulfur", "Tankless RO", "Whole-home RO", "5-stage RO", "pH booster", "Salt-free conditioner"].map(productOf)).toEqual(["combo", "dual", "iron", "ro7", "wholero", "ro5", "ph", "saltfree"]);
    expect(readFile({ name: "03 Softener manual.pdf", mime: "application/pdf", path: ["02 Manufacturer manuals"] })).toMatchObject({ kind: "file", title: "Softener manual", category: "Manuals", department: "installations", order: 3, source: "manufacturer" });
  });
  it("reads a Drive link in any of its shapes and nothing else", () => {
    const id = "1AbCdEfGhIjKlMnOpQrStUvWxYz012345";
    for (const u of [`https://drive.google.com/file/d/${id}/view?usp=sharing`, `https://docs.google.com/document/d/${id}/edit`, `https://docs.google.com/presentation/d/${id}/edit#slide=1`, `https://drive.google.com/open?id=${id}`, `https://drive.google.com/drive/folders/${id}`]) expect(driveRef(u)?.id, u).toBe(id);
    for (const u of [`https://evil.example/file/d/${id}`, `https://drive.google.com.evil.example/file/d/${id}/view`, "https://loom.com/share/abc"]) expect(driveRef(u), u).toBeNull();
  });
});
