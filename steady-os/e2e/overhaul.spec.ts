import { devices, expect, test, type Page } from "@playwright/test";

async function signIn(page: Page, role = "owner") {
  await page.goto("/login");
  await page.locator("form", { hasText: `${role}@demo.steady.test` }).getByRole("button").click();
  await page.waitForURL((u) => !u.pathname.startsWith("/login"));
}

test("one tap logs a call and takes the lead off Today", async ({ page }) => {
  await signIn(page);
  await page.goto("/actions?view=team&group=calls");
  const first = page.locator("ol > li").first();
  const title = (await first.locator("h2").textContent())!;
  await expect(first.locator("a[href^='tel:']")).toHaveAttribute("href", /^tel:\+1\d{10}$/);
  await first.getByRole("button", { name: "Reached" }).click();
  await expect(page.locator("ol h2", { hasText: title })).toHaveCount(0);
});

test("a contact can be set aside as not a lead and brought back", async ({ page }) => {
  await signIn(page);
  await page.goto("/leads?days=365");
  const link = page.locator("tbody a[href^='/customers/']").first();
  const name = (await link.textContent())!;
  const href = (await link.getAttribute("href"))!;
  await page.goto(href);
  await page.getByRole("button", { name: "Not a lead" }).click();
  await expect(page.getByRole("button", { name: "This is a lead" })).toBeVisible();
  await page.goto("/leads?days=365");
  await expect(page.locator(`tbody a[href='${href}']`)).toHaveCount(0);
  await page.goto("/leads?days=365&status=not_leads");
  await page.locator("tbody tr", { hasText: name }).getByRole("button", { name: "This is a lead" }).click();
  await expect(page.locator(`tbody a[href='${href}']`)).toHaveCount(0);
  await page.goto("/leads?days=365");
  await expect(page.locator(`tbody a[href='${href}']`)).toHaveCount(1);
});

test("spend can be added to and removed from Lead sources", async ({ page }) => {
  await signIn(page);
  await page.goto("/sources");
  const source = `Yard signs ${Date.now() % 100000}`;
  await page.getByLabel("Source", { exact: true }).fill(source);
  await page.getByLabel("Spent ($)").fill("250");
  await page.getByRole("button", { name: "Save" }).first().click();
  await expect(page.locator("tbody tr", { hasText: source })).toContainText(/\$(250|242)/); // the 30-day view counts 30 of a 31-day month
  await page.getByRole("button", { name: `Remove ${source}` }).click();
  await expect(page.locator("tbody tr", { hasText: source })).toHaveCount(0);
});

test("sales reps cannot open Lead sources", async ({ page }) => {
  await signIn(page, "sales-rep");
  await page.goto("/sources");
  await expect(page).toHaveURL(/\/forbidden/);
});

test.describe("on a phone", () => {
  const { viewport, userAgent, hasTouch, isMobile, deviceScaleFactor } = devices["iPhone 13"];
  test.use({ viewport, userAgent, hasTouch, isMobile, deviceScaleFactor });

  test("the inbox shows the list first and nothing scrolls sideways", async ({ page }) => {
    await signIn(page);
    await page.goto("/conversations");
    await expect(page.getByPlaceholder("Write a reply…")).toBeHidden();
    await page.locator("a[href*='c=']:visible").first().click();
    await expect(page.getByPlaceholder("Write a reply…")).toBeVisible();
    await page.getByRole("link", { name: "Back to all conversations" }).click();
    await expect(page.getByPlaceholder("Write a reply…")).toBeHidden();
    for (const path of ["/actions", "/leads", "/pipeline", "/sources", "/conversations"]) {
      await page.goto(path);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), path).toBeLessThanOrEqual(0);
    }
  });

  test("Message on a lead opens that person's conversation", async ({ page }) => {
    await signIn(page);
    await page.goto("/leads?days=365");
    const button = page.getByRole("button", { name: /^Message / }).first();
    const name = (await button.getAttribute("aria-label"))!.replace("Message ", "");
    await button.click();
    await page.waitForURL(/conversations\?f=all&c=/);
    await expect(page.locator("header").getByRole("link", { name, exact: true })).toBeVisible();
  });
});
