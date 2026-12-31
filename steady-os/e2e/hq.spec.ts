import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import postgres from "postgres";

// The company runs its customers in Flyra, so staff have no way into the older CRM here. The other suites test that CRM.
const db = postgres(process.env.DATABASE_URL ?? "postgres://postgres:postgres@localhost:5432/steady_dev", { max: 1 });
const staffCrm = (on: boolean) => db`update organizations set features = coalesce(features, '{}') || ${db.json({ staffCrm: on })}`;
test.beforeAll(async () => { await staffCrm(false); });
test.afterAll(async () => { await staffCrm(true); await db.end(); });

/** Steady HQ, acted out the way the people in the brief would use it. Runs in order on a freshly seeded database. */
async function signIn(page: Page, role: string) {
  await page.context().clearCookies();
  await page.goto("/login");
  await page.locator("form", { hasText: `${role}@demo.steady.test` }).getByRole("button").click();
  await page.waitForURL((u) => !u.pathname.startsWith("/login"));
}
const part = (page: Page, name: string) => page.getByRole("navigation", { name: "Parts of the call" }).getByRole("button", { name });
const phone = { width: 390, height: 844 };

test("the owner adds the library, employees see nothing until it’s approved, then he approves it", async ({ page }) => {
  test.setTimeout(120_000);
  await signIn(page, "owner");
  await page.getByRole("button", { name: "Add the starter library" }).click();
  await expect(page.getByText(/\d+ documents added/)).toBeVisible();
  await signIn(page, "sales-rep");
  await page.goto("/item/too-expensive");
  await expect(page.locator("main")).not.toContainText("What were you expecting");
  expect(await page.title()).toContain("Not found");
  await expect(page.locator("main")).toBeVisible();
  await signIn(page, "owner");
  await page.goto("/review");
  await expect(page.getByText("Awaiting approval")).toBeVisible();
  for (let i = 0; i < 40; i++) {
    const group = page.locator("main details").first();
    if (!(await group.count())) break;
    const before = await page.locator("main details").count();
    await group.locator("summary").click();
    for (const box of await group.getByRole("checkbox").all()) await box.check();
    await group.getByRole("button", { name: /^Approve \d+$/ }).click();
    await expect.poll(() => page.locator("main details").count()).toBeLessThan(before);
  }
  await expect(page.getByText("Nothing is waiting for approval.")).toBeVisible();
});

test("1: a new sales rep has a course, passes a lesson and picks up where they left off", async ({ page }) => {
  await signIn(page, "sales-rep");
  await page.goto("/learn");
  await page.getByRole("link", { name: /Sales and phone training/ }).first().click();
  await page.getByRole("link", { name: /How Steady works/ }).last().click();
  await page.getByLabel("Offer the smallest system").check();
  await page.getByRole("button", { name: "Check my answers" }).click();
  await expect(page.getByText("Not quite. Read that part again.")).toBeVisible();
  await page.getByLabel("Tell them they don’t need anything").check();
  await page.getByRole("button", { name: "Check my answers" }).click();
  await expect(page.getByRole("link", { name: "Next: What we stand for" })).toBeVisible();
  await page.goto("/work");
  await expect(page.getByText(/1 of 2\d done/)).toBeVisible();
});

test("2: “too expensive” is answered mid-call without losing the call", async ({ page }) => {
  await page.setViewportSize(phone);
  await signIn(page, "sales-rep");
  await page.goto("/sales");
  await part(page, "Discover").click();
  const ask = page.getByRole("searchbox", { name: "What did they say?" });
  const start = Date.now();
  await ask.fill("too expensive");
  await ask.press("Enter");
  await expect(page.getByText("What were you expecting?")).toBeVisible();
  expect(Date.now() - start).toBeLessThan(2000);
  await page.getByRole("link", { name: "Full page" }).click();
  await page.waitForURL(/too-expensive/);
  await page.goBack();
  await expect(part(page, "Discover")).toHaveAttribute("aria-current", "step");
});

test("3 and 7: a subcontractor finds the equipment page on a phone and can’t reach company money or hiring", async ({ page }) => {
  await page.setViewportSize(phone);
  await signIn(page, "subcontractor");
  await page.goto("/library?q=iron+sulfur");
  await page.getByRole("link", { name: /Iron & Sulfur Removal/ }).first().click();
  await expect(page.getByRole("heading", { name: "Iron & Sulfur Removal" })).toBeVisible();
  await expect(page.getByRole("link", { name: /open it/ })).toBeVisible();
  for (const p of ["/dashboard", "/reports", "/invoices", "/people", "/launch", "/founder", "/review", "/customers"]) { await page.goto(p); await expect(page, p).toHaveURL(/forbidden/); }
  for (const s of ["how-to-hire-a-plumber", "who-decides-what", "financial-accountability"]) { const r = await page.goto(`/item/${s}`); expect(await page.locator("main").innerText(), s).not.toMatch(/Oscar to confirm|spending limit/); expect(r!.status()).toBeLessThan(500); }
  await page.goto("/ask?q=how+do+I+hire+a+plumber+pay+plan");
  await expect(page.locator("main")).not.toContainText("How to hire");
});

test("4 and 11: a launch copies the plan, shows what’s missing and leaves the master plan alone", async ({ page }) => {
  await signIn(page, "owner");
  await page.goto("/launch?launch=1");
  const d = page.getByRole("dialog");
  await d.getByLabel("Location", { exact: true }).selectOption("new");
  await d.getByLabel("Town or market").fill("Raleigh");
  await d.getByLabel("Work starts").fill("2027-02-01");
  await d.getByRole("button", { name: "Create the launch" }).click();
  await page.waitForURL(/\/launch\/.{36}/);
  await expect(page.getByRole("heading", { name: "Launch Raleigh" })).toBeVisible();
  await expect(page.getByText(/^Not ready to open\. \d+ must-do steps/)).toBeVisible();
  const step = page.locator("li", { hasText: "Pick the towns to start with" });
  await step.getByRole("button").first().click();
  await step.getByRole("textbox", { name: "Proof it’s done" }).fill("Raleigh, Cary, Apex");
  await step.getByRole("button", { name: "Done", exact: true }).click();
  await expect(step.getByText("Done").first()).toBeVisible();
  const go = page.locator("li", { hasText: "Set the territory and decide go or no go" });
  await go.getByRole("button").first().click();
  await go.getByRole("button", { name: "Done", exact: true }).click();
  await expect(page.getByText(/Finish this first/)).toBeVisible();
  await page.goto("/item/location-launch-plan");
  await expect(page.locator("main")).not.toContainText("Raleigh, Cary");
});

test("5: the owner uploads a video into the sales course and only the right people see it", async ({ page }) => {
  await signIn(page, "owner");
  await page.goto("/library/new?kind=video");
  await page.getByLabel("Title").fill("Closing demo");
  await page.locator("input[type=file]").setInputFiles({ name: "closing.webm", mimeType: "video/webm", buffer: readFileSync("tests/support/clip.webm") });
  await expect(page.getByText("closing.webm")).toBeVisible();
  await page.getByLabel("Department").selectOption("sales");
  await page.getByLabel("Who can see it").selectOption("roles");
  await page.getByRole("button", { name: "Sales representative / VA" }).click();
  await page.getByLabel("Add to a course (optional)").selectOption({ label: "Sales and phone training" });
  await page.getByRole("button", { name: "Publish" }).click();
  await page.waitForURL(/\/item\/closing-demo/);
  const src = await page.locator("video").getAttribute("src");
  await signIn(page, "sales-rep");
  await page.goto("/learn/sales-academy");
  await expect(page.getByRole("link", { name: /Closing demo/ }).last()).toBeVisible();
  expect((await page.request.get(src!)).ok()).toBe(true);
  await signIn(page, "technician");
  expect((await page.request.get(src!)).status()).toBe(404);
  await page.goto("/library?q=closing+demo");
  await expect(page.getByRole("link", { name: /Closing demo/ })).toHaveCount(0);
});

test("6: a policy changed once shows who still has to read it", async ({ page }) => {
  await signIn(page, "sales-rep");
  await page.goto("/item/how-we-contact-customers");
  await page.getByRole("button", { name: /read and understood/ }).click();
  await expect(page.getByText(/You confirmed it on/)).toBeVisible();
  await signIn(page, "owner");
  await page.goto("/item/how-we-contact-customers/edit");
  await page.getByLabel("Text", { exact: true }).fill("- Call between 9am and 8pm.");
  await page.getByLabel("Ask everyone to read it again").check();
  await page.getByRole("button", { name: "Publish" }).click();
  await page.waitForURL(/\/item\/how-we-contact-customers$/);
  await expect(page.getByText(/Still to read: .*[Rr]ep/)).toBeVisible();
  await signIn(page, "sales-rep");
  await expect(page.getByRole("link", { name: /How we contact customers/ }).first()).toBeVisible();
  await page.goto("/item/how-we-contact-customers");
  await expect(page.getByText("This changed since you last confirmed it.")).toBeVisible();
  await expect(page.getByText("Call between 9am and 8pm.")).toBeVisible();
});

test("8: a question nobody has written down is admitted, sent, answered and shown to the person who asked", async ({ page }) => {
  await signIn(page, "technician");
  await page.goto("/ask?q=zebra+helmet+colour");
  await expect(page.getByText("Nothing approved covers that yet")).toBeVisible();
  await page.getByRole("button", { name: "Send to management" }).click();
  await expect(page.getByText(/Sent to management\. The/)).toBeVisible();
  await signIn(page, "location-manager");
  await page.goto("/review");
  const q = page.locator("li", { hasText: "zebra helmet colour" });
  await q.getByRole("textbox", { name: "Your answer" }).fill("Blue.");
  await q.getByRole("button", { name: "Send answer" }).click();
  await expect(q).toHaveCount(0);
  await signIn(page, "technician");
  await page.goto("/work");
  await expect(page.getByText("Blue.")).toBeVisible();
});

test("9: a well with old equipment and no lab numbers gets no equipment and no price", async ({ page }) => {
  await signIn(page, "sales-rep");
  await page.goto("/sales");
  await part(page, "Discover").click();
  await page.getByRole("button", { name: "Softener", exact: true }).click();
  await part(page, "Water").click();
  await page.getByRole("button", { name: /well/i }).first().click();
  await page.getByRole("button", { name: "Orange, brown or black stains" }).click();
  await part(page, "Recommend").click();
  await expect(page.getByText("Needs water testing").first()).toBeVisible();
  await expect(page.locator("main").getByRole("heading", { name: "Complete Well Dual-Tank" })).toHaveCount(0);
  await expect(page.locator("main").getByText("Complete Well Dual-Tank").and(page.locator(":not(option)"))).toHaveCount(0);
  await part(page, "Price").click();
  await expect(page.getByText("No price yet.")).toBeVisible();
  await expect(page.locator("main")).not.toContainText("$");
});

test("12: the founder’s capture box is his alone, and what he hands over reaches only that person", async ({ page }) => {
  await signIn(page, "owner");
  await page.goto("/founder");
  await page.getByRole("textbox", { name: "Capture something" }).fill("Open in Greensboro");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  const idea = page.locator("li", { hasText: "Open in Greensboro" });
  await idea.getByRole("button").first().click();
  await idea.getByLabel("Turn into").selectOption("task");
  await expect(page.locator("li", { hasText: "Open in Greensboro" })).toBeVisible();
  for (const r of ["general-manager", "location-manager", "sales-rep"]) { await signIn(page, r); await page.goto("/founder"); await expect(page).toHaveURL(/forbidden/); await page.goto("/library?q=greensboro"); await expect(page.locator("main")).not.toContainText("Open in Greensboro"); }
});

test("a lesson that needs a manager’s eyes shows on the Team page and is signed off there", async ({ page }) => {
  await signIn(page, "location-manager");
  await page.goto("/people");
  await expect(page.getByText("Who reports to whom")).toBeVisible();
  await signIn(page, "sales-rep");
  await page.goto("/item/practice-calls");
  await page.getByRole("button", { name: "Mark as done" }).click();
  await expect(page.getByText(/sign/i).first()).toBeVisible();
  await signIn(page, "location-manager");
  await page.goto("/people");
  const row = page.locator("li", { hasText: "Practice calls" });
  await row.getByRole("button", { name: "Sign off" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "They can do it" }).click();
  await expect(row).toHaveCount(0);
});

test("every page fits a phone for every role that uses it", async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize(phone);
  for (const [role, paths] of [["owner", ["/", "/review", "/launch", "/people", "/founder", "/library", "/library/new", "/item/install-a-system", "/item/what-we-never-say", "/ask?q=refund"]], ["sales-rep", ["/", "/sales", "/learn", "/learn/sales-academy", "/work"]], ["subcontractor", ["/", "/library", "/learn/plumber", "/work"]]] as const) {
    await signIn(page, role);
    for (const p of paths) { const r = await page.goto(p); expect(r!.status(), p).toBe(200); expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), `${role} ${p}`).toBeLessThanOrEqual(0); }
  }
});
