import { expect, test, type Page } from "@playwright/test";

async function signIn(page: Page, role = "owner") {
  await page.goto("/login");
  await page.locator("form", { hasText: `${role}@demo.steady.test` }).getByRole("button").click();
  await page.waitForURL((u) => !u.pathname.startsWith("/login"));
}

test("turn on booking, a customer books and cancels, staff see it", async ({ page, browser }) => {
  await signIn(page);
  await page.goto("/settings?tab=channels");
  const slug = `demo-${Date.now()}`;
  await page.getByLabel("Let customers book their own water test").check();
  await page.getByLabel("Booking page address").fill(slug);
  const dayOff = new Date(Date.now() + 5 * 86400_000).toISOString().slice(0, 10);
  await page.getByLabel("Days off").fill(dayOff);
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("Settings saved")).toBeVisible();

  // The customer has no account.
  const customer = await (await browser.newContext({ viewport: { width: 390, height: 844 } })).newPage();
  await customer.goto(`/book/${slug}`);
  await expect(customer.getByRole("heading", { level: 1, name: "Book your free water test" })).toBeVisible();
  expect(await customer.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await customer.locator("label:has(input[name=time])").first().click();
  await expect(customer.getByLabel(/Text me about my visit/)).not.toBeChecked();
  const last = `Booker${Date.now() % 100000}`;
  for (const [label, value] of [["First name", "Robin"], ["Last name", last], ["Phone", "704 555 0142"], ["Email", "robin@example.com"], ["Street address", "1 Main St"], ["City", "Charlotte"], ["ZIP code", "28202"]]) await customer.getByLabel(label, { exact: true }).fill(value);
  await customer.getByRole("button", { name: /^Book / }).click();
  await expect(customer.getByRole("heading", { level: 1, name: "You're booked" })).toBeVisible();

  let found = false;
  for (const w of [0, 1, 2]) {
    await page.goto(`/appointments?w=${w}`);
    if ((found = (await page.getByText("1 Main St, Charlotte, 28202").count()) > 0)) break;
  }
  expect(found).toBe(true);
  await customer.getByRole("button", { name: "Cancel this visit" }).click();
  await customer.getByRole("button", { name: "Yes, cancel it" }).click();
  await expect(customer.getByRole("heading", { level: 1, name: "This visit is cancelled" })).toBeVisible();
});

test("staff book a visit and mark it", async ({ page }) => {
  const address = `${Date.now() % 100000} Staff Way`;
  await signIn(page);
  await page.goto("/appointments");
  await page.getByRole("button", { name: "Book a visit" }).click();
  const box = page.getByRole("dialog");
  await box.getByPlaceholder(/Search name/).fill("example.com");
  await box.locator("ul button").first().click();
  await box.getByLabel("Date").fill(new Date(Date.now() + 7 * 86400_000).toISOString().slice(0, 10));
  await box.getByLabel("Address").fill(address);
  await box.getByLabel(/Book it even if/).check();
  await box.getByRole("button", { name: "Book it", exact: true }).click();
  await expect(page.getByText("Visit booked")).toBeVisible();
  await page.goto("/appointments?w=1");
  const row = page.locator("li", { hasText: address }).first();
  await row.getByRole("button", { name: "Confirm" }).click();
  await expect(row.getByText("confirmed", { exact: true })).toBeVisible();
});

test("booking pages that are off or unknown are not found", async ({ page }) => {
  expect((await page.goto("/book/no-such-page"))!.status()).toBe(404);
  expect((await page.goto("/u/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"))!.status()).toBe(404);
});
