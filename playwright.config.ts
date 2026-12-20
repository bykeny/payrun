import { defineConfig, devices } from "@playwright/test";

// Browser smoke test of the main flow against the production build.
// Prerequisites: `npm run build` and the database from `npm run db:up`.
// The server below resets its own database on start, so it uses a separate
// `payrun_e2e` database and never your dev data (see e2e/prepare-db.cjs).

const PORT = 3100;
const baseURL = `http://localhost:${PORT}`;
const databaseUrl =
  process.env.E2E_DATABASE_URL ??
  "postgres://payrun:payrun@localhost:5433/payrun_e2e";

export default defineConfig({
  testDir: "e2e",
  timeout: 60_000,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [["github"], ["html", { open: "never" }]] : "list",
  use: {
    baseURL,
    trace: "retain-on-failure",
  },
  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"], viewport: { width: 1280, height: 800 } },
    },
  ],
  webServer: {
    command: "node e2e/prepare-db.cjs && npm run start:prod",
    url: `${baseURL}/api/health`,
    reuseExistingServer: false,
    timeout: 120_000,
    env: {
      NODE_ENV: "production",
      PORT: String(PORT),
      DATABASE_URL: databaseUrl,
      CORS_ORIGIN: baseURL,
      JWT_SECRET: "e2e-only-secret-not-used-anywhere-else",
      DEMO_RESET_ON_BOOT: "true",
    },
  },
});
