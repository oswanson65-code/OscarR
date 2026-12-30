import { expect, test, type Page } from "@playwright/test";

async function signInAs(page: Page, role: string) {
  await page.goto("/login");
  await page.locator("form", { hasText: `${role}@demo.steady.test` }).getByRole("button").click();
  await page.waitForURL((u) => !u.pathname.startsWith("/login"));
}

test("owner sees every Phase 1 screen with the demo banner", async ({ page }) => {
  await signInAs(page, "owner");
  for (const [path, heading] of [
    ["/", /^Good (morning|afternoon|evening)/], ["/dashboard", "Dashboard"], ["/actions", "To do"], ["/leads", "Leads"], ["/pipeline", "Pipeline"],
    ["/conversations", "Conversations"], ["/appointments", "Appointments"], ["/customers", "Customers"],
    ["/integrations", "Integrations"], ["/settings", "Settings"],
  ] as const) {
    await page.goto(path);
    await expect(page.getByRole("heading", { level: 1, name: heading })).toBeVisible();
    await expect(page.getByText("Demo data.", { exact: false })).toBeVisible();
  }
});

test("growth simulator recalculates from its inputs", async ({ page }) => {
  await signInAs(page, "owner");
  await page.goto("/reports");
  await page.getByRole("button", { name: "Reset" }).click();
  await expect(page.getByText("$140,000")).toBeVisible();
  await page.getByLabel("Monthly ad budget").fill("20000");
  await expect(page.getByText("$280,000")).toBeVisible();
});

test("metric drill-down shows formula and source", async ({ page }) => {
  await signInAs(page, "owner");
  await page.goto("/dashboard/metric/close_rate");
  await expect(page.getByText("divided by sales appointments", { exact: false })).toBeVisible();
});

test("a sales rep can work the action center but not reach admin screens", async ({ page }) => {
  await signInAs(page, "sales-rep");
  await page.goto("/actions");
  const first = page.locator("ol > li", { has: page.getByRole("button", { name: "Done" }) }).first();
  const title = await first.locator("h2").textContent();
  await first.getByRole("button", { name: "Done" }).click();
  await expect(page.getByText("Marked done")).toBeVisible();
  await expect(page.locator("ol h2", { hasText: title! })).toHaveCount(0);
  for (const path of ["/settings", "/integrations", "/dashboard"]) {
    await page.goto(path);
    await expect(page).toHaveURL(/\/forbidden/);
  }
});

test("creating a lead in the demo location keeps it local", async ({ page }) => {
  await signInAs(page, "owner");
  await page.goto("/leads");
  await page.getByRole("button", { name: "New lead" }).click();
  const name = `E2E${Date.now() % 100000}`;
  await page.getByLabel("First name").fill(name);
  // Unique phone: lead creation de-duplicates on phone and email, and the suite may rerun on the same database.
  await page.getByLabel("Phone").fill(`704${String(Date.now()).slice(-7)}`);
  await page.getByRole("button", { name: /create|save|add/i }).last().click();
  await expect(page.getByRole("link", { name: new RegExp(name) }).first()).toBeVisible();
});

test("owner can set a monthly target in settings", async ({ page }) => {
  await signInAs(page, "owner");
  await page.goto("/settings?tab=targets");
  const row = page.locator("tr", { hasText: "Total leads" });
  // A value that differs from what is saved, since saving an unchanged value is a no-op.
  await row.getByLabel("Monthly target").fill(String(150 + (Date.now() % 100)));
  await row.getByLabel("Monthly target").press("Enter");
  await expect(page.getByText("Target saved").first()).toBeVisible();
});
