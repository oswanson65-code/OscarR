import { createServer } from "node:http";
import { expect, test, type Page } from "@playwright/test";

async function signIn(page: Page, role = "owner") {
  await page.goto("/login");
  await page.locator("form", { hasText: `${role}@demo.steady.test` }).getByRole("button").click();
  await page.waitForURL((u) => !u.pathname.startsWith("/login"));
}

test("a website visitor asks a question and becomes a lead", async ({ page, browser }) => {
  await signIn(page);
  await page.goto("/settings?tab=leads");
  await page.getByLabel("Take leads and questions from your website").check();
  await page.getByLabel("Words on the button").fill("Ask about your water");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("Settings saved")).toBeVisible();
  const line = await page.getByLabel("Line to add to your website", { exact: true }).inputValue();
  const src = /src="([^"]+)"/.exec(line)![1];

  // Another website, on a phone, with the one line added.
  const site = createServer((_, res) => res.writeHead(200, { "Content-Type": "text/html" }).end(`<!doctype html><meta name="viewport" content="width=device-width"><h1>Water filters</h1><script src="${src}" async></script>`)).listen(4620);
  const visitor = await (await browser.newContext({ viewport: { width: 390, height: 780 } })).newPage();
  await visitor.goto("http://127.0.0.1:4620/filters?utm_source=flyer");
  await visitor.getByRole("button", { name: "Ask about your water" }).click();
  const form = visitor.frameLocator("iframe[title='Ask about your water']");
  const last = `Asker${Date.now() % 100000}`;
  await form.getByLabel("Your name").fill(`Jo ${last}`);
  await form.getByLabel("Phone").fill(`980 ${String(2_000_000 + (Date.now() % 7_000_000))}`);
  await form.getByLabel("Your question").fill("Do you test well water?");
  await expect(form.getByLabel(/Text me back/)).not.toBeChecked();
  await form.getByRole("button", { name: "Send" }).click();
  await expect(form.getByText("Thank you, we got it!")).toBeVisible();
  await visitor.getByRole("button", { name: "Close" }).click();
  await expect(visitor.locator("iframe")).toBeHidden();
  site.close();

  await page.goto(`/leads?q=${last}`);
  await expect(page.getByText(`Jo ${last}`).filter({ visible: true }).first()).toBeVisible();
});

test("move the pipeline here, change a stage, add a deal, lose it and reopen it", async ({ page }) => {
  await signIn(page);
  await page.goto("/settings?tab=stages");
  if (await page.getByRole("button", { name: "Move the pipeline to Steady CRM" }).count()) {
    await page.getByRole("button", { name: "Move the pipeline to Steady CRM" }).click();
    await page.getByRole("button", { name: "Yes, move it" }).click();
    await expect(page.getByText("The pipeline is now kept in Steady CRM")).toBeVisible();
  }
  const stage = `Extra ${Date.now() % 100000}`;
  await page.getByRole("button", { name: "Add a stage" }).first().click();
  await page.locator("form", { has: page.getByLabel("Pipeline name") }).first().locator("ol li").last().getByRole("textbox").fill(stage);
  await page.getByRole("button", { name: "Save pipeline" }).first().click();
  await expect(page.getByText("Pipeline saved")).toBeVisible();

  const last = `Dealer${Date.now() % 100000}`;
  await page.goto("/leads?new=1");
  const lead = page.getByRole("dialog");
  await lead.getByLabel("First name").fill("Kim");
  await lead.getByLabel("Last name").fill(last);
  await lead.getByLabel("Email").fill(`${last}@example.com`.toLowerCase());
  await lead.getByRole("button", { name: /create|add|save/i }).click();
  await expect(page.getByText(/Lead created/)).toBeVisible();

  // The new lead gets its deal without anyone adding one.
  const card = page.locator("article", { hasText: `Kim ${last}` });
  await expect(async () => { await page.goto("/pipeline"); await expect(card).toBeVisible({ timeout: 1500 }); }).toPass({ timeout: 20_000 });
  await card.getByRole("button", { name: `Kim ${last}` }).click();
  const box = page.getByRole("dialog");
  await box.getByLabel("Value ($)").fill("2500");
  await box.getByRole("button", { name: "Save value and owner" }).click();
  await expect(page.getByText("Deal saved")).toBeVisible();
  await expect(card.getByText("$2,500")).toBeVisible();
  await card.getByRole("button", { name: `Kim ${last}` }).click();
  await box.getByLabel("Lost it? Say why").fill("Not ready yet");
  await box.getByRole("button", { name: "Mark as lost" }).click();
  await expect(card).toBeHidden();
  await page.getByRole("button", { name: `Reopen Kim ${last}` }).click();
  await expect(card).toBeVisible();
});

test("add someone to the team list and take them off", async ({ page }) => {
  await signIn(page);
  await page.goto("/settings?tab=users");
  const name = `Casey ${Date.now() % 100000}`;
  await page.getByLabel("Add someone").fill(name);
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await expect(page.getByText(`${name} is on the team list`)).toBeVisible();
  await page.getByRole("button", { name: `Remove ${name}` }).click();
  await expect(page.getByRole("button", { name: `Bring back ${name}` })).toBeVisible();
});

test("question forms that are off or unknown are not found", async ({ page }) => {
  expect((await page.goto("/ask/aaaaaaaaaaaaaaaaaaaaaaaaaaaa"))!.status()).toBe(404);
  expect((await page.request.post("/api/webhooks/leads/aaaaaaaaaaaaaaaaaaaaaaaaaaaa", { data: { name: "A", phone: "704 555 0199" } })).status()).toBe(404);
});
