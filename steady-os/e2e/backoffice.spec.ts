import { devices, expect, test, type Page } from "@playwright/test";

async function signIn(page: Page, role = "owner") {
  await page.goto("/login");
  await page.locator("form", { hasText: `${role}@demo.steady.test` }).getByRole("button").click();
  await page.waitForURL((u) => !u.pathname.startsWith("/login"));
}

test("every back office screen opens", async ({ page }) => {
  await signIn(page);
  for (const [path, heading] of [
    ["/schedule", "Schedule"], ["/estimates", "Estimates"], ["/invoices", "Invoices"], ["/plans", "Service plans"], ["/price-book", "Price book"], ["/leaderboard", "Leaderboard"],
    ["/reports", "Reports"], ["/estimates/new", "New estimate"], ["/jobs/new", "New job"], ["/invoices/new", "New invoice"], ["/settings?tab=office", "Settings"],
  ] as const) {
    await page.goto(path);
    await expect(page.getByRole("heading", { level: 1, name: heading })).toBeVisible();
  }
});

test("estimate to paid: the customer approves online and the rest follows", async ({ page, context, browser }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await signIn(page);
  await page.goto("/dashboard");
  await page.getByRole("button", { name: "Create" }).click();
  await page.getByRole("menuitem", { name: "Estimate" }).click();
  await page.waitForURL("**/estimates/new");
  await page.getByLabel("Customer").first().fill("example.com");
  await page.locator("ul button", { hasText: "Charlotte" }).first().click();
  const title = `Softener ${Date.now() % 100000}`;
  await page.getByLabel("Title", { exact: true }).fill(title);
  await page.getByLabel("Line 1 name").fill("Test softener");
  await page.getByLabel("Line 1 price").fill("1000");
  await page.getByRole("button", { name: "Save estimate" }).click();
  await expect(page.getByRole("heading", { level: 1, name: title })).toBeVisible();
  await page.getByRole("button", { name: "Send to customer" }).click();
  const link = await page.getByLabel("Customer link").inputValue();
  await page.getByRole("button", { name: "Copy the link" }).click();
  await expect(page.getByText("Sent", { exact: true })).toBeVisible();
  const estimate = page.url();

  // The customer, on their own phone, signed in to nothing.
  const phone = await (await browser.newContext({ ...devices["iPhone 13"] })).newPage();
  await phone.goto(new URL(link).pathname);
  await expect(phone.getByRole("heading", { level: 1, name: title })).toBeVisible();
  expect(await phone.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await phone.getByLabel("Type your full name to approve").fill("Pat Customer");
  await phone.getByRole("button", { name: /^Approve \$/ }).click();
  await expect(phone.getByText("Approved by Pat Customer", { exact: false })).toBeVisible();

  await page.goto(estimate);
  await page.getByRole("link", { name: /Open job/ }).click();
  await expect(page.getByText("Needs a time").first()).toBeVisible();
  await page.getByRole("link", { name: "Set a time" }).click();
  await page.getByLabel("Day").fill("2027-06-15");
  await page.getByLabel("Start time").fill("09:30");
  await page.getByRole("button", { name: "Save job" }).click();
  await expect(page.getByText("Tuesday, June 15 at 9:30 AM", { exact: false })).toBeVisible();
  await page.getByRole("button", { name: "Finish job" }).click();
  await page.getByRole("link", { name: /^Invoice #/ }).click();
  await expect(page.getByRole("heading", { level: 1, name: title })).toBeVisible();
  await page.getByRole("button", { name: "Record payment" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Save payment" }).click();
  await expect(page.getByText("Paid", { exact: true }).first()).toBeVisible();
});

test("technicians see the job but not the prices", async ({ page }) => {
  await signIn(page, "technician");
  await page.goto("/schedule");
  await page.locator("a[href^='/jobs/']:not([href*='new']):not([href*='edit'])").first().click();
  await expect(page.getByRole("heading", { name: "Checklist" })).toBeVisible();
  await expect(page.locator("main")).not.toContainText("$");
  await page.goto("/invoices");
  await expect(page).toHaveURL(/\/forbidden/);
});

test("a made-up customer link shows nothing", async ({ page }) => {
  for (const p of ["/e/", "/i/"]) expect((await page.goto(p + "a".repeat(32)))!.status()).toBe(404);
});

test("nothing scrolls sideways on a phone", async ({ browser }) => {
  const page = await (await browser.newContext({ ...devices["iPhone 13"] })).newPage();
  await signIn(page);
  for (const path of ["/dashboard", "/schedule", "/estimates", "/invoices", "/plans", "/price-book", "/leaderboard", "/reports", "/estimates/new", "/jobs/new", "/settings?tab=office"]) {
    await page.goto(path);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), path).toBeLessThanOrEqual(0);
  }
});
