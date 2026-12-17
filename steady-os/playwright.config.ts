import { defineConfig } from "@playwright/test";

/**
 * End-to-end tests against a local build in AUTH_MODE=dev with the demo seed loaded:
 *   npm run db:local -- steady_dev --reset && npm run db:seed-demo && npm run build && npm run e2e
 */
export default defineConfig({
  testDir: "e2e",
  timeout: 30_000,
  workers: 1,
  use: {
    baseURL: process.env.E2E_BASE_URL ?? "http://localhost:3000",
    launchOptions: process.env.PW_CHROMIUM ? { executablePath: process.env.PW_CHROMIUM } : undefined,
  },
  webServer: process.env.E2E_BASE_URL ? undefined : { command: "npm run start", url: "http://localhost:3000/api/health", reuseExistingServer: true },
});
