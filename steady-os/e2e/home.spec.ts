import { expect, test, type Page } from "@playwright/test";

async function signIn(page: Page, role: string) {
  await page.goto("/login");
  await page.locator("form", { hasText: `${role}@demo.steady.test` }).getByRole("button").click();
  await page.waitForURL((u) => !u.pathname.startsWith("/login"));
}

test("a technician is walked through a job and on to the next one", async ({ page }) => {
  await signIn(page, "technician");
  await page.goto("/today");
  await expect(page.getByText(/^0 of \d done today/)).toBeVisible();
  const customer = await page.locator("main h2").first().innerText();
  await page.getByRole("button", { name: "I'm on my way" }).click();
  await page.getByRole("button", { name: "I'm here, start the job" }).click();
  await page.locator("main").getByRole("checkbox").first().check();
  await page.getByRole("button", { name: "Finish job" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Finish anyway" }).click();
  await expect(page.getByText(/^1 of \d done today/)).toBeVisible();
  await expect(page.locator("main h2").first()).not.toHaveText(customer);
  await expect(page.locator("main")).not.toContainText("$");
});

test("a technician can't reach other people's work or booking", async ({ page }) => {
  await signIn(page, "owner");
  await page.goto("/schedule");
  const links = await page.locator("a[href^='/jobs/']:not([href*='new']):not([href*='edit'])").evaluateAll((a) => a.map((x) => x.getAttribute("href")!));
  await page.context().clearCookies();
  await signIn(page, "technician");
  await page.goto("/schedule");
  const mine = await page.locator("a[href^='/jobs/']:not([href*='edit'])").evaluateAll((a) => a.map((x) => x.getAttribute("href")!));
  const other = links.find((l) => !mine.includes(l))!;
  expect(mine.length).toBeGreaterThan(0);
  await page.goto(other);
  await expect(page.getByText(/not found|could not be found/i).first()).toBeVisible();
  await page.goto("/jobs/new");
  await expect(page).toHaveURL(/\/forbidden/);
});

test("a sales rep works the list one person at a time", async ({ page }) => {
  await signIn(page, "sales-rep");
  await page.goto("/today");
  await page.getByRole("link", { name: "Start", exact: true }).click();
  await expect(page).toHaveURL(/\/next\?for=sales/);
  // Skip to someone to call.
  for (let i = 0; i < 40 && !(await page.getByRole("button", { name: "We talked" }).isVisible()); i++) {
    const was = page.url();
    await page.getByRole("link", { name: "Skip", exact: true }).click();
    await page.waitForURL((u) => u.href !== was);
    await expect(page.getByRole("link", { name: "Skip", exact: true })).toBeVisible();
  }
  const name = await page.locator("main h2").innerText();
  await page.getByRole("button", { name: "We talked" }).click();
  await expect(page.getByRole("heading", { name: `What did you and ${name} decide?` })).toBeVisible();
  await page.getByLabel("Note about the call").fill("Wants a softener in spring");
  await page.getByRole("button", { name: "Save note and go on" }).click();
  await expect(page.getByRole("heading", { level: 1, name: /to go/ })).toBeVisible();
  await expect(page.locator("main h2")).not.toHaveText(name);
});

test("every role has a home that fits a phone", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  for (const role of ["owner", "executive-admin", "location-manager", "marketing-manager", "sales-rep", "appointment-setter", "technician", "customer-service", "accountant"]) {
    await page.context().clearCookies();
    await signIn(page, role);
    await expect(page.getByRole("heading", { level: 1, name: /^Good (morning|afternoon|evening)/ })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), role).toBeLessThanOrEqual(0);
    await page.goto("/today");
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), `${role} today`).toBeLessThanOrEqual(0);
  }
});
