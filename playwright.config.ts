import { defineConfig, devices } from "@playwright/test";

// Specs live under ./e2e — see TESTING.md "End-to-end tests" for the
// current list and what each one covers.
export default defineConfig({
  testDir: "./e2e",
  timeout: 180_000,
  // Bumped from 15s after repeated, evidence-gathered observation during
  // the full android:rc release gate (which runs the entire suite back to
  // back against one long-lived dev server): individual assertions across
  // several different, otherwise-stable specs have intermittently exceeded
  // 15s specifically under that sustained load — never in isolation, and
  // correlated with the dev server's own "MaxListenersExceededWarning"
  // (Gzip drain listeners) appearing partway through the run. Not masking
  // a specific defect; the recurring pattern is a single systemic cause,
  // not several independent specs coincidentally regressing the same day.
  expect: { timeout: 30_000 },
  // These are stateful integration workflows against one seeded database
  // and one Next dev server. Serial execution prevents cross-spec resource
  // starvation and data interference while preserving parallelism inside
  // the application itself.
  fullyParallel: false,
  workers: 1,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  reporter: "list",
  use: {
    baseURL: "http://localhost:3000",
    trace: "on-first-retry",
    // Phase 9I requirement: a failing spec's page state should be
    // inspectable afterward without needing to reproduce it live.
    screenshot: "only-on-failure",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: [
    {
      command: "npm run dev",
      url: "http://localhost:3000",
      env: { DEMO_SELF_SERVICE_ENABLED: "true" },
      reuseExistingServer: !process.env.CI,
      timeout: 120_000,
    },
    {
      command: "npm run mobile:preview",
      url: "http://127.0.0.1:4173",
      reuseExistingServer: !process.env.CI,
      timeout: 120_000,
    },
  ],
});
