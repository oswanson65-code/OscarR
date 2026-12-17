import { expect, test, type Page } from "@playwright/test";

async function signInAs(page: Page, role: string) {
  await page.goto("/login");
  await page.locator("form", { hasText: `${role}@demo.steady.test` }).getByRole("button").click();
  await page.waitForURL((u) => !u.pathname.startsWith("/login"));
}

test("the Workflows page groups GoHighLevel workflows by journey and flags drafts", async ({ page }) => {
  await signInAs(page, "owner");
  await page.goto("/workflows");
  await expect(page.getByRole("heading", { level: 1, name: "Workflows" })).toBeVisible();
  await expect(page.getByText(/3 of 9 workflows are drafts/)).toBeVisible();
  await expect(page.getByRole("heading", { name: "Estimate follow-up" })).toBeVisible();
  await expect(page.getByText("Demo | Quoted tag estimate follow-up")).toBeVisible();
  // Estimate follow-up is covered by a published workflow, so the Steady OS rule is off to avoid duplicates.
  await expect(page.getByText(/Estimate check-in.*handled in GoHighLevel/)).toBeVisible();
});

test("a contact can be added to a published workflow from their profile (demo: nothing sent)", async ({ page }) => {
  await signInAs(page, "owner");
  await page.goto("/leads?sort=score&days=365"); // seeded leads (they have GoHighLevel ids)
  await page.locator("tbody tr a").first().click();
  await expect(page.getByRole("heading", { name: "GoHighLevel workflows" })).toBeVisible();
  const select = page.getByLabel("Workflow");
  await select.selectOption({ label: "Review request: Demo | Review request" });
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await expect(page.getByText("Demo location: recorded, nothing sent to GoHighLevel.")).toBeVisible();
  await expect(page.getByText("Demo, not sent").first()).toBeVisible();
});

test("technicians do not see Workflows", async ({ page }) => {
  await signInAs(page, "technician");
  await page.goto("/workflows");
  await expect(page.getByRole("heading", { level: 1, name: "Workflows" })).toHaveCount(0);
});
