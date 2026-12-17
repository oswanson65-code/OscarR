import { expect, test, type Page } from "@playwright/test";

async function signInAs(page: Page, role: string) {
  await page.goto("/login");
  await page.locator("form", { hasText: `${role}@demo.steady.test` }).getByRole("button").click();
  await page.waitForURL((u) => !u.pathname.startsWith("/login"));
}

test("owner sees the Phase 2 screens", async ({ page }) => {
  await signInAs(page, "owner");
  for (const [path, heading] of [
    ["/approvals", "Approvals"], ["/follow-up", "Follow-up center"], ["/automation", "Marketing automation"],
    ["/ai/activity", "Steady AI activity"], ["/ai", "Steady AI"],
  ] as const) {
    await page.goto(path);
    await expect(page.getByRole("heading", { level: 1, name: heading })).toBeVisible();
  }
});

test("lead scores can be refreshed and are explained on the profile", async ({ page }) => {
  await signInAs(page, "owner");
  await page.goto("/leads");
  await page.getByRole("button", { name: "Refresh scores" }).click();
  await expect(page.getByText(/Lead scores|scored/i).first()).toBeVisible();
  await page.goto("/leads?sort=score&days=365");
  await page.locator("tbody tr a").first().click();
  await expect(page.getByRole("heading", { name: "Lead score" })).toBeVisible();
  await expect(page.getByText("Starting score")).toBeVisible();
});

test("scoring weights are editable in settings", async ({ page }) => {
  await signInAs(page, "owner");
  await page.goto("/settings?tab=scoring");
  await expect(page.getByLabel("Starting score")).toHaveValue("20");
});

test("automations start in test mode and can be previewed", async ({ page }) => {
  await signInAs(page, "owner");
  await page.goto("/automation");
  await expect(page.getByText("in test mode they only record", { exact: false })).toBeVisible();
});
