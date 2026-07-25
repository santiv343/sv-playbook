import { defineConfig } from "@playwright/test";

// S0 slice gate (PKG-029). Runs against the real Compose deployment
// (Postgres + backend serving the frontend build) — never against mocks.
// Deliberately NOT part of `npm run verify`: it requires Docker and a
// Playwright browser, so it stays an explicit gate command
// (`npm run test:e2e`, see e2e/README.md).
export default defineConfig({
  testDir: "./e2e",
  // Single human, single backend, shared durable state: tests are serial
  // and build on each other (AC1 -> AC4).
  workers: 1,
  retries: 0,
  timeout: 120_000,
  reporter: [["list"], ["html", { open: "never" }]],
  use: {
    baseURL: process.env.SVP_E2E_BASE_URL ?? "http://localhost:18080",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [{ name: "chromium", use: { browserName: "chromium" } }],
});
