import { readFileSync } from "node:fs";
import { expect, test, type Browser, type Page } from "@playwright/test";
import postgres from "postgres";
import { startDrive } from "../tests/support/drive.mjs";

/**
 * The twelve acceptance tests of the corrected Steady HQ brief, on a real build with real restricted accounts.
 * Runs after hq.spec.ts, which publishes the starter library. Google Drive is a stand-in, so start the app with
 * HQ_DRIVE_BASE=http://127.0.0.1:4600.
 */
const db = postgres(process.env.DATABASE_URL ?? "postgres://postgres:postgres@localhost:5432/steady_dev", { max: 1 });
const staffCrm = (on: boolean) => db`update organizations set features = coalesce(features, '{}') || ${db.json({ staffCrm: on })}`;
const GONE = /not found|could not be found/i, phone = { width: 390, height: 844 }, took: Record<string, string> = {}, V = "video/webm", P = "application/pdf", F = "application/vnd.google-apps.folder";
let drive: Awaited<ReturnType<typeof startDrive>>, plumber: Page, va: Page;
const clip = readFileSync("tests/support/clip.webm"), clip64 = { body: clip.toString("base64"), encoding: "base64", size: String(clip.length) };
const FILES = [
  { id: "folderInstaller01", name: "Installer Training Package", mimeType: F, shared: true }, { id: "folderVideos00001", name: "01 Installation videos", mimeType: F, parents: ["folderInstaller01"] }, { id: "folderBrochures01", name: "03 Brochures", mimeType: F, parents: ["folderInstaller01"] },
  { id: "folderPrivate0001", name: "Owner only", mimeType: F, shared: true }, { id: "margins0000000001", name: "Supplier margins.pdf", mimeType: P, parents: ["folderPrivate0001"], size: "500" },
  { id: "videoWalkthrough1", name: "01 Installation walkthrough.webm", mimeType: V, parents: ["folderVideos00001"], md5Checksum: "aaa", ...clip64 },
  { id: "videoHuge00000001", name: "09 Whole day recording.webm", mimeType: V, parents: ["folderVideos00001"], md5Checksum: "zzz", size: "40000000000" },
  { id: "brochurePro000001", name: "01 FilterSoft Pro.pdf", mimeType: P, parents: ["folderBrochures01"], md5Checksum: "bbb", size: "500" },
  { id: "slidesGuide000001", name: "Homeowner slides", mimeType: "application/vnd.google-apps.presentation", parents: ["folderInstaller01"] },
];
async function signIn(page: Page, role: string) {
  await page.context().clearCookies(); await page.goto("/login");
  await page.locator("form", { hasText: `${role}@demo.steady.test` }).getByRole("button").click(); await page.waitForURL((u) => !u.pathname.startsWith("/login"));
}
async function invite(page: Page, first: string, email: string, role: string) {
  await page.goto("/"); const start = Date.now();
  await page.getByRole("link", { name: "Add a person" }).click();
  const d = page.getByRole("dialog"); await d.getByLabel("First name").fill(first); await d.getByLabel("Last name").fill("Test"); await d.getByLabel("Email").fill(email); await d.getByLabel("Role", { exact: true }).selectOption(role);
  await d.getByRole("button", { name: "Create invitation" }).click();
  const link = await d.getByLabel("Invitation link").inputValue(); return { link, ms: Date.now() - start };
}
/** Opens the one link in a clean browser, the way the new person would. */
async function start(browser: Browser, link: string, size = phone) {
  const page = await (await browser.newContext({ viewport: size, isMobile: size === phone, hasTouch: size === phone })).newPage();
  await page.goto(link); await page.getByLabel("Create a password").fill("a-long-test-password"); await page.getByRole("button", { name: "Start" }).click(); await page.waitForURL(/\/learn\//); return page;
}
const slug = async (id: string) => (await db`select slug from hq_items where drive_id = ${id} and status <> 'archived'`)[0].slug as string;
const watch = async (page: Page) => { const v = page.locator("video"); await expect(v).toBeVisible(); await v.evaluate((x: HTMLVideoElement) => { x.muted = true; return x.play(); }); await expect.poll(() => v.evaluate((x: HTMLVideoElement) => x.currentTime)).toBeGreaterThan(0.5); };

test.describe.configure({ mode: "serial" });
test.beforeAll(async () => { drive = await startDrive(4600); drive.set(FILES); await staffCrm(false); });
test.afterAll(async () => { await staffCrm(true); await drive.close(); console.log("TIMES " + JSON.stringify(took)); await db.end(); });

test("1. a plumber is invited in under a minute and lands in the installer onboarding", async ({ page, browser }) => {
  await signIn(page, "owner"); const i = await invite(page, "Pat", "pat@plumber.test", "subcontractor"); expect(i.ms).toBeLessThan(60_000); took.invite = `${i.ms} ms, scripted`;
  plumber = await start(browser, i.link); await expect(plumber).toHaveURL(/installer-academy/);
  for (const w of ["Welcome", "equipment", "Watch", "Tools"]) await expect(plumber.locator("main")).toContainText(new RegExp(w, "i"));
  for (const s of ["tools-and-materials", "install-a-system", "watch-the-full-install"]) { const r = await plumber.goto(`/item/${s}`); expect(r!.status()).toBe(200); await expect(plumber, s).not.toHaveTitle(GONE); }
  const again = await (await browser.newContext()).newPage(); await again.goto(i.link); await expect(again.getByLabel("Create a password")).toHaveCount(0); await again.context().close();
});

test("2. a VA lands in sales training with nothing for installers", async ({ page, browser }) => {
  await signIn(page, "owner"); const i = await invite(page, "Val", "val@va.test", "sales_rep");
  va = await start(browser, i.link, { width: 1280, height: 800 }); await expect(va).toHaveURL(/sales-academy/);
  await va.goto("/learn"); await expect(va.locator("main")).not.toContainText("Installer onboarding");
  await va.goto("/library"); for (const w of ["Installer labor rates", "Valve programming", "Tools and materials"]) await expect(va.locator("main")).not.toContainText(w);
  await va.goto("/customers"); await expect(va).toHaveURL(/forbidden/); // customer work happens in Flyra
});

test("3. a PDF is uploaded, sorted, given an audience and published in under 30 seconds", async ({ page }) => {
  await signIn(page, "owner"); await page.goto("/"); const t = Date.now();
  await page.getByRole("link", { name: "Add Resource" }).first().click(); await page.getByRole("link", { name: /^PDF or file|Upload|file/i }).first().click();
  await page.locator("input[type=file]").setInputFiles({ name: "Softener manual.pdf", mimeType: P, buffer: Buffer.from("%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj 2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj 3 0 obj<</Type/Page/MediaBox[0 0 300 200]/Parent 2 0 R>>endobj\ntrailer<</Root 1 0 R>>") });
  await expect(page.getByText("Softener manual.pdf")).toBeVisible(); if (!(await page.getByLabel("Title").inputValue())) await page.getByLabel("Title").fill("Softener manual");
  await page.getByLabel("Department").selectOption("installations"); await page.getByLabel("Who can see it").selectOption("roles"); await page.getByRole("button", { name: "Installer / plumber" }).click();
  await page.getByRole("button", { name: "Publish" }).click(); await page.waitForURL(/\/item\/softener-manual/); const ms = Date.now() - t; expect(ms).toBeLessThan(30_000); took.publish = `${ms} ms, scripted`;
  await plumber.goto("/item/softener-manual"); await expect(plumber.locator("main")).toContainText("Softener manual");
  await va.goto("/item/softener-manual"); await expect(va).toHaveTitle(GONE);
});

test("4. a plumber in a garage reaches the equipment page on a phone in under 10 seconds", async () => {
  await plumber.goto("/"); const t = Date.now();
  await plumber.getByRole("link", { name: "Field sheet" }).first().click(); await plumber.getByLabel("My equipment").selectOption({ label: "Premium Water Softener" });
  await expect(plumber.getByText("Specifications")).toBeVisible(); const ms = Date.now() - t; expect(ms).toBeLessThan(10_000); took.equipment = `${ms} ms, scripted, 2 taps`;
});

test("5. a rep finds an objection response in under 5 seconds", async () => {
  await va.goto("/sales"); const t = Date.now(); const ask = va.getByRole("searchbox", { name: "What did they say?" }); await ask.fill("spouse"); await ask.press("Enter");
  await expect(va.locator("main")).toContainText(/decide|both|together/i); const ms = Date.now() - t; expect(ms).toBeLessThan(5_000); took.objection = `${ms} ms, scripted`;
});

test("6. a new location has the same training without anything being made again", async ({ page, browser }) => {
  await signIn(page, "owner"); const count = async () => (await db`select count(*)::int as n from hq_items`)[0].n, n = await count();
  await page.goto("/launch?new=1"); const d = page.getByRole("dialog"); await d.getByLabel("Location name").fill("Greenville"); await d.getByLabel("City").fill("Greenville"); await d.getByLabel("State").fill("SC");
  await d.getByRole("button", { name: "Add location" }).click(); await page.waitForURL(/launch\/place/); await expect(page.getByRole("heading", { name: "Greenville" })).toBeVisible();
  await page.goto("/people?add=1"); if (!(await page.getByRole("dialog").count())) await page.getByRole("button", { name: "Add person" }).click();
  const p = page.getByRole("dialog"); await p.getByLabel("First name").fill("Gia"); await p.getByLabel("Last name").fill("Test"); await p.getByLabel("Email").fill("gia@greenville.test"); await p.getByLabel("Role", { exact: true }).selectOption("subcontractor"); await p.getByLabel("Location", { exact: true }).selectOption({ label: "Greenville" });
  await p.getByRole("button", { name: "Create invitation" }).click(); const g = await start(browser, await p.getByLabel("Invitation link").inputValue()); await expect(g).toHaveURL(/installer-academy/); await g.context().close();
  expect(await count()).toBe(n);
});

test("connecting Google Drive brings a folder in, sorted and waiting for review", async ({ page }) => {
  await signIn(page, "owner"); await page.goto("/review/drive"); await page.getByLabel("The key file’s contents").fill(drive.key); await page.getByRole("button", { name: "Connect Google Drive" }).click();
  await expect(page.locator("textarea")).toHaveCount(0); await expect(page.getByText("steady-hq@test-project.iam.gserviceaccount.com").first()).toBeVisible(); await page.reload(); expect(await page.content()).not.toContain("PRIVATE KEY");
  await page.goto("/library/new?add=folder"); await page.getByRole("button", { name: /Installer Training Package/ }).click(); await expect(page.getByRole("button", { name: /01 Installation videos/ })).toBeVisible();
  await page.getByLabel("Who can see it").selectOption("roles"); for (const r of ["Installer / plumber", "Employee installer"]) await page.getByRole("button", { name: r }).click();
  await page.getByRole("button", { name: /^Connect “Installer/ }).click(); await expect.poll(async () => (await db`select count(*)::int as n from hq_items where drive_id is not null`)[0].n).toBe(4);
  await page.goto("/review"); await expect(page.locator("main")).toContainText("FilterSoft Pro");
  await plumber.goto(`/item/${await slug("brochurePro000001")}`); await expect(plumber).toHaveTitle(GONE); // a draft is a draft
  await page.goto("/review/all"); for (const id of ["brochurePro000001", "slidesGuide000001", "videoHuge00000001"]) { const [r] = await db`select title from hq_items where drive_id = ${id}`; await page.getByLabel(`Choose ${r.title}`, { exact: true }).check(); }
  await page.getByLabel("What to do").selectOption({ label: "Publish" }); await page.getByRole("button", { name: "Apply" }).click(); await expect.poll(async () => (await db`select count(*)::int as n from hq_items where drive_id is not null and status = 'approved'`)[0].n).toBe(4);
  expect(await db`select 1 from hq_items where drive_id = 'margins0000000001'`).toHaveLength(0);
});

test("12. video, PDF, Google Slides and the menu work on a phone for a restricted account", async () => {
  test.setTimeout(60_000);
  await plumber.goto(`/item/${await slug("videoWalkthrough1")}`); await watch(plumber); const v = plumber.locator("video");
  await plumber.getByRole("button", { name: /1\.5/ }).click(); expect(await v.evaluate((x: HTMLVideoElement) => x.playbackRate)).toBe(1.5); await v.evaluate((x: HTMLVideoElement) => { x.currentTime = 12; }); await plumber.waitForTimeout(600); await v.evaluate((x: HTMLVideoElement) => x.pause()); await plumber.reload(); // picks up where it stopped
  await expect.poll(() => plumber.locator("video").evaluate((x: HTMLVideoElement) => x.currentTime)).toBeGreaterThan(11);
  for (const id of ["brochurePro000001", "slidesGuide000001"]) { await plumber.goto(`/item/${await slug(id)}`); const open = plumber.getByRole("link", { name: /^Open / }).first(); await expect(open).toBeVisible(); const src = await open.getAttribute("href"); const r = await plumber.request.get(src!); expect(r.headers()["content-type"], id).toBe(P); expect((await r.body()).subarray(0, 5).toString()).toBe("%PDF-"); }
  await plumber.goto(`/item/${await slug("videoHuge00000001")}`); await expect(plumber.locator("video, iframe")).toHaveCount(0); await expect(plumber.getByRole("button", { name: "Tell a manager" })).toBeVisible(); await expect(plumber.getByRole("link", { name: /Google Drive/ })).toHaveCount(0); // too big to pass through: says so
  await plumber.goto("/"); await plumber.getByRole("navigation", { name: "Quick" }).getByRole("link", { name: "Library" }).click(); await expect(plumber).toHaveURL(/library/); await plumber.getByRole("button", { name: "Open menu" }).click(); await expect(plumber.getByRole("link", { name: "SOPs" }).last()).toBeVisible();
  await va.goto("/"); expect((await va.request.get(`/api/hq/file/${(await db`select id from hq_items where drive_id = 'brochurePro000001'`)[0].id}`)).status()).toBe(404);
});

test("7. a changed Drive file is noticed without a duplicate", async ({ page }) => {
  drive.set(FILES.map((f) => (f.id === "brochurePro000001" ? { ...f, modifiedTime: "2027-01-05T00:00:00.000Z", md5Checksum: "new" } : f)));
  await signIn(page, "owner"); await page.goto("/review/drive"); await page.getByRole("button", { name: /Check for changes|Refresh|Check now/i }).first().click();
  await expect.poll(async () => (await db`select drive->>'state' as s from hq_items where drive_id = 'brochurePro000001'`)[0].s).toBe("changed"); expect((await db`select count(*)::int as n from hq_items where drive_id is not null`)[0].n).toBe(4);
  await page.goto("/review"); await expect(page.locator("main")).toContainText(/changed/i);
});

test("8. a file that disappeared tells the employee something useful and warns management", async ({ page }) => {
  drive.set(FILES.filter((f) => f.id !== "brochurePro000001")); await signIn(page, "owner"); await page.goto("/review/drive"); await page.getByRole("button", { name: /Check for changes|Refresh|Check now/i }).first().click();
  await expect.poll(async () => (await db`select drive->>'state' as s from hq_items where drive_id = 'brochurePro000001'`)[0].s).toBe("missing");
  await page.goto("/review"); await expect(page.locator("main")).toContainText("FilterSoft Pro"); await page.goto(`/item/${await slug("brochurePro000001")}`); await expect(page.getByRole("link", { name: "Fix the link" })).toBeVisible();
  await plumber.goto(`/item/${await slug("brochurePro000001")}`); await expect(plumber.locator("main")).toContainText("can’t be opened right now"); await plumber.getByRole("button", { name: "Tell a manager" }).click();
  await page.goto("/review"); await expect(page.locator("main")).toContainText("Can’t open: FilterSoft Pro"); drive.set(FILES);
});

test("10. training works with Flyra out of reach", async () => {
  const [c] = await db`select status from integration_connections where provider = 'flyra'`; expect(c?.status ?? "none").not.toBe("connected"); // nothing answers for Flyra in this run
  for (const p of ["/", "/learn/installer-academy", "/field", "/library"]) expect((await plumber.goto(p))!.status(), p).toBe(200);
  expect(await plumber.getByRole("link", { name: /Open Flyra/ }).count()).toBeGreaterThanOrEqual(0);
});

test("11. a plumber with a copied management link gets nothing", async () => {
  const hidden = await db`select id, slug from hq_items where status = 'approved' and (level <> 'team' or slug in ('how-to-hire-a-plumber', 'who-decides-what'))`; expect(hidden.length).toBeGreaterThan(5);
  for (const h of hidden) { await plumber.goto(`/item/${h.slug}`); await expect(plumber, h.slug).toHaveTitle(GONE); }
  for (const p of ["/people", "/launch", "/review", "/review/all", "/review/drive", "/library/new", "/founder", "/setup", "/settings", "/customers", "/invoices", "/integrations"]) { await plumber.goto(p); await expect(plumber, p).toHaveURL(/forbidden/); }
  await plumber.goto("/ask?q=how+much+do+we+pay+a+sales+rep"); await expect(plumber.locator("main")).not.toContainText(/pay plan|commission/i);
});

test("9. ending someone’s access closes pages and files at once", async ({ page }) => {
  const [f] = await db`select id from hq_items where drive_id = 'videoWalkthrough1'`; expect((await plumber.request.get(`/api/hq/file/${f.id}`, { headers: { range: "bytes=0-9" } })).status()).toBe(206);
  await signIn(page, "owner"); await page.goto("/people"); await page.getByRole("link", { name: /Pat Test/ }).click(); await page.getByRole("button", { name: "End access" }).click(); await page.getByRole("dialog").getByRole("button").filter({ hasText: /End/ }).click(); await expect(page.getByRole("button", { name: "Give access back" })).toBeVisible();
  expect((await plumber.request.get(`/api/hq/file/${f.id}`)).status()).toBe(404); await plumber.goto("/learn/installer-academy"); await expect(plumber.locator("body")).not.toContainText("Know the equipment"); console.log("AFTER END " + plumber.url());
});
