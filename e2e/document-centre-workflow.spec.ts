import { test, expect } from "@playwright/test";
import { loginNewContext } from "./helpers/billing-fixtures";

/**
 * WS2/WS3/WS6 — the Document Centre's real upload → classify/extract →
 * human review → confirm loop, exercised through the actual browser UI
 * (/admin/documents), not just the repository layer (see
 * tests/document-extraction-repository.test.ts for the deeper logic
 * coverage). Uses the seeded "acme-logistics" tenant's fixed-identity
 * Fleet and GPS Manager (holds driver:EDIT + complianceDocument:CREATE/EDIT).
 */
test("uploading a driver licence is classified, extracted, and a confirmed review updates the driver record", async ({ browser }) => {
  const { page, context } = await loginNewContext(browser, "acme-logistics", "fleet.and.gps.manager@example.test");

  const suffix = crypto.randomUUID().slice(0, 8);
  const createDriverRes = await page.request.post("/api/drivers", { data: { name: `E2E Document Driver ${suffix}` } });
  expect(createDriverRes.ok()).toBe(true);
  const { driver } = await createDriverRes.json();

  await page.goto("/admin/documents");
  await expect(page.getByRole("heading", { name: "Documents", exact: true })).toBeVisible();

  await page.locator("form", { has: page.getByRole("button", { name: "Upload document" }) }).locator("select").first().selectOption("DRIVER");
  await page.locator('select[name="ownerId"]').selectOption({ label: `E2E Document Driver ${suffix}` });
  await page.locator('select[name="documentType"]').selectOption("DRIVER_LICENCE");

  // A tiny real JPEG, filename drives the synthetic classifier (see
  // SyntheticDocumentIntelligenceProvider — deterministic, not real OCR).
  const jpegBytes = Buffer.from(
    "/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/2wBDAQkJCQwLDBgNDRgyIRwhMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjL/wAARCAABAAEDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAf/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFQEBAQAAAAAAAAAAAAAAAAAAAAX/xAAUEQEAAAAAAAAAAAAAAAAAAAAA/9oADAMBAAIRAxEAPwCdABmX/9k=",
    "base64",
  );
  await page.getByLabel("File").setInputFiles({ name: "driver-licence-front.jpg", mimeType: "image/jpeg", buffer: jpegBytes });

  await page.getByRole("button", { name: "Upload document" }).click();
  await expect(page.getByText(/It can be read automatically/)).toBeVisible({ timeout: 20_000 });

  const needsReviewSection = page.locator("section", { has: page.getByRole("heading", { name: "Needs review" }) });
  await expect(needsReviewSection.getByText("driver-licence-front.jpg")).toBeVisible({ timeout: 20_000 });
  await needsReviewSection.getByText("driver-licence-front.jpg").click();
  await expect(needsReviewSection.getByText("Licence number")).toBeVisible();

  await needsReviewSection.getByRole("button", { name: "Confirm review" }).click();
  await expect(needsReviewSection.getByText("driver-licence-front.jpg")).toHaveCount(0, { timeout: 20_000 });

  const driverRes = await page.request.get(`/api/drivers/${driver.id}`);
  const { driver: updatedDriver } = await driverRes.json();
  expect(updatedDriver.licenceNumber).toBeTruthy();
  expect(updatedDriver.licenceExpiry).toBeTruthy();

  await context.close();
});
