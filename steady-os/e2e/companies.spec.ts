import { expect, test, type Page } from "@playwright/test";

async function signIn(page: Page, role: string) {
  await page.goto("/login");
  await page.locator("form", { hasText: `${role}@demo.steady.test` }).getByRole("button").click();
  await page.waitForURL((u) => !u.pathname.startsWith("/login"));
}

test("adds a company, gives it its own words and fields, and switches back to Steady", async ({ page }) => {
  test.setTimeout(60_000);
  const name = `Peak Roofing ${Date.now() % 100000}`;
  await signIn(page, "owner");
  await page.goto("/companies");
  await page.getByRole("button", { name: "Add a company" }).click();
  await page.getByLabel("Company name").fill(name);
  await page.getByLabel("What it does (optional)").fill("a roofing company that repairs and replaces roofs");
  await page.getByLabel("Name of its sales visit (optional)").fill("Roof inspection");
  await page.getByLabel("First location").fill("Denver");
  await page.getByRole("button", { name: "Add company" }).click();
  await expect(page).toHaveURL(/settings\?tab=company/);
  await expect(page.getByLabel("Name of your sales visit")).toHaveValue("roof inspection");

  await page.getByRole("textbox", { name: "Add a field" }).fill("Roof type");
  await page.getByLabel("Type of answer").selectOption("choice");
  await page.getByLabel("Choices, one per line").fill("Tile\nMetal");
  await page.getByRole("button", { name: "Add field" }).click();
  await expect(page.getByRole("button", { name: "Edit Roof type" })).toBeVisible();

  // No page the new company sees mentions Steady, water or GoHighLevel, and every one opens empty rather than breaking.
  if (await page.getByRole("button", { name: "Show more pages" }).isVisible()) await page.getByRole("button", { name: "Show more pages" }).click();
  const hrefs = await page.locator("nav a[href^='/']").evaluateAll((as) => [...new Set(as.map((a) => a.getAttribute("href")!))]);
  expect(hrefs.length).toBeGreaterThan(8);
  const read: string[] = [];
  for (const href of [...hrefs.filter((h) => h !== "/companies"), "/settings?tab=channels", "/settings?tab=stages", "/settings?tab=office", "/settings?tab=metrics", "/settings?tab=users"]) {
    const res = await page.goto(href);
    expect(res!.status(), href).toBe(200);
    const text = ((await page.locator("body").innerText()) + " " + (await page.title())).replace(/\S+@\S+/g, "");
    for (const m of text.match(/.{0,40}(steady|water|softener|filtration|gohighlevel).{0,40}/gi) ?? []) read.push(`${href}: ${m}`);
  }
  expect(read).toEqual([]);

  await page.goto("/leads");
  await page.getByRole("button", { name: "New lead" }).first().click();
  await page.getByLabel("First name").fill("Rae");
  await page.getByLabel("Phone").fill("720-555-0188");
  await page.getByRole("button", { name: /^(Create|Add|Save)/ }).last().click();
  await expect(page.getByText(/^Lead created/)).toBeVisible();
  await page.goto("/customers");
  await page.getByRole("link", { name: /Rae/ }).first().click();
  await page.getByRole("button", { name: "Edit details" }).click();
  await page.getByLabel("Roof type").selectOption("Metal");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.locator("dd", { hasText: "Metal" })).toBeVisible();

  // A switched-off feature leaves the menu and closes its pages.
  await page.goto("/companies");
  const steady = page.getByRole("button", { name: "Open Steady Water Co." });
  await page.getByLabel(`Estimates, invoices, plans and price book for ${name}`).uncheck();
  await expect(page.locator("nav a[href='/estimates']")).toHaveCount(0);
  await page.goto("/estimates");
  await expect(page).toHaveURL(/forbidden/);

  await page.goto("/companies");
  await steady.click();
  await expect(page).not.toHaveURL(/companies/);
  await page.getByRole("button", { name: "Show more pages" }).click();
  await expect(page.locator("nav a[href='/estimates']").first()).toBeVisible();
  await page.goto("/customers");
  await expect(page.getByText("Rae", { exact: true })).toHaveCount(0);
});

test("only the platform's owner can open the list of companies", async ({ page }) => {
  await signIn(page, "sales-rep");
  await expect(page.locator("nav a[href='/companies']")).toHaveCount(0);
  await page.goto("/companies");
  await expect(page).toHaveURL(/forbidden/);
});
