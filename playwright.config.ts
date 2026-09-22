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
    // "on-first-retry" captured nothing locally, because `retries` is 0 outside CI —
    // which is why the 2026-09-19 run left 13 failures with no traces to classify.
    // "retain-on-failure" records every failing run, locally included.
    trace: "retain-on-failure",
    // Phase 9I requirement: a failing spec's page state should be
    // inspectable afterward without needing to reproduce it live.
    screenshot: "only-on-failure",
    video: "retain-on-failure",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: [
    {
      command: "npm run dev",
      url: "http://localhost:3000",
      env: { DEMO_SELF_SERVICE_ENABLED: "true" },
      reuseExistingServer: !process.env.CI,
      // Bumped from 120s after a reproduced, evidence-gathered timeout on
      // this machine's documented 2-CPU contention (see
      // reference_shared_machine_contention memory): Next reports
      // "Ready in 16.3s", but Playwright's readiness probe is the *first*
      // request to "/", which blocks on Turbopack's on-demand compile of
      // the whole route tree — confirmed to still be running well past the
      // old 120s budget in isolation (no test code involved), then
      // responding correctly and quickly (HTTP 307 in 1.7s) once compiled.
      // Not masking a hang: the server always becomes ready and stays fast
      // afterward: cold-compile-under-load is a one-time startup cost.
      timeout: 300_000,
    },
    {
      command: "npm run mobile:preview",
      url: "http://127.0.0.1:4173",
      reuseExistingServer: !process.env.CI,
      timeout: 120_000,
    },
  ],
});
