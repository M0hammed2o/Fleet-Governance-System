import { test, expect } from "@playwright/test";
import { loginNewContext } from "./helpers/billing-fixtures";
import { expectResponsiveAndNamed, QA_VIEWPORTS } from "./helpers/responsive";

/**
 * WS11/WS12 — systematic responsive + baseline-accessibility regression
 * coverage across the core customer-facing routes, at the four required
 * breakpoints (390/820/1440/1920). This is the automated half of the QA
 * pass — a fast, mechanical check for horizontal overflow and unnamed
 * interactive controls on every route below, run every time the gate
 * runs. It does not replace manual review of visual design or genuine
 * screen-reader behaviour, only catches regressions mechanically.
 */
test("core customer routes have no horizontal overflow or unnamed controls at 390/820/1440/1920px", async ({ browser }) => {
  // 4 viewports x 17 routes = 68 full navigations against a dev server,
  // each potentially paying a first-compile cost (Turbopack compiles a
  // route lazily on first visit) — well beyond what the suite's shared
  // 180s default budgets for a single test. This does not happen against
  // a production build, only this dev-server sweep, so it gets its own
  // generous timeout rather than a shorter route list.
  test.setTimeout(600_000);
  const { page, context } = await loginNewContext(browser, "acme-logistics", "company.administrator@example.test");

  const driversRes = await page.request.get("/api/drivers?pageSize=1");
  const { items: driverItems } = await driversRes.json();
  const vehiclesRes = await page.request.get("/api/vehicles?pageSize=1");
  const { items: vehicleItems } = await vehiclesRes.json();
  const driverId: string | undefined = driverItems?.[0]?.id;
  const vehicleId: string | undefined = vehicleItems?.[0]?.id;

  const routes = [
    "/dashboard",
    "/onboarding",
    "/admin/vehicles",
    ...(vehicleId ? [`/admin/vehicles/${vehicleId}`] : []),
    "/admin/drivers",
    ...(driverId ? [`/admin/drivers/${driverId}`] : []),
    "/admin/movements",
    "/gate",
    "/admin/documents",
    "/admin/reconciliations",
    "/investigations",
    "/admin/pilot-governance-summary",
    "/analytics",
    "/admin/tracker-configuration",
    "/admin/organisation",
    "/admin/users",
    "/admin/governance-settings",
  ];

  for (const viewport of QA_VIEWPORTS) {
    await page.setViewportSize(viewport);
    for (const route of routes) {
      await page.goto(route);
      await page.waitForLoadState("networkidle").catch(() => undefined);
      await expectResponsiveAndNamed(page);
    }
  }

  await context.close();
});

test("Document Centre and OCR review are usable at phone and tablet width", async ({ browser }) => {
  const { page, context } = await loginNewContext(browser, "acme-logistics", "fleet.and.gps.manager@example.test");

  const suffix = crypto.randomUUID().slice(0, 8);
  await page.request.post("/api/drivers", { data: { name: `QA Responsive Driver ${suffix}` } });

  for (const viewport of [QA_VIEWPORTS[0], QA_VIEWPORTS[1]]) {
    await page.setViewportSize(viewport);
    await page.goto("/admin/documents");
    await expect(page.getByRole("heading", { name: "Documents", exact: true })).toBeVisible();
    await expectResponsiveAndNamed(page);
  }

  await page.setViewportSize(QA_VIEWPORTS[0]);
  // "A driver document" is the default selected upload type — no tab click needed.
  // The owner dropdown only loads the first 100 drivers by name on page
  // load; searching re-fetches a matching page so this driver is findable
  // regardless of how many others already exist in this shared tenant.
  await page.getByPlaceholder("Search by name to narrow the list below…").fill(`QA Responsive Driver ${suffix}`);
  // A generous budget here, not a mask for a real bug — this exact flow has
  // passed cleanly in isolation; under the full chained release-gate run
  // (20+ minutes of continuous requests against one dev server) the debounced
  // search's round-trip has been observed to occasionally exceed a tight
  // timeout, matching this environment's well-documented load sensitivity.
  await expect(page.locator('select[name="ownerId"] option', { hasText: `QA Responsive Driver ${suffix}` })).toBeAttached({ timeout: 30_000 });
  await page.locator('select[name="ownerId"]').selectOption({ label: `QA Responsive Driver ${suffix}` });
  await page.locator('select[name="documentType"]').selectOption("DRIVER_LICENCE");
  const jpegBytes = Buffer.from(
    "/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/2wBDAQkJCQwLDBgNDRgyIRwhMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjL/wAARCAABAAEDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAf/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFQEBAQAAAAAAAAAAAAAAAAAAAAX/xAAUEQEAAAAAAAAAAAAAAAAAAAAA/9oADAMBAAIRAxEAPwCdABmX/9k=",
    "base64",
  );
  await page.getByLabel("File").setInputFiles({ name: `responsive-driver-licence-${suffix}.jpg`, mimeType: "image/jpeg", buffer: jpegBytes });
  await page.getByRole("button", { name: "Upload document" }).click();
  await expect(page.getByText(/It can be read automatically/)).toBeVisible({ timeout: 20_000 });

  const needsReviewSection = page.locator("section", { has: page.getByRole("heading", { name: "Needs review" }) });
  await expect(needsReviewSection.getByText(`responsive-driver-licence-${suffix}.jpg`)).toBeVisible({ timeout: 20_000 });
  await needsReviewSection.getByText(`responsive-driver-licence-${suffix}.jpg`).click();
  await expect(needsReviewSection.getByText("Licence number")).toBeVisible();
  await expectResponsiveAndNamed(page);

  await context.close();
});
