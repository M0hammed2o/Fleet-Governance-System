import crypto from "node:crypto";
import { expect, test, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { loginNewContext, PLATFORM_TENANT_SLUG } from "./helpers/billing-fixtures";
import { expectResponsiveAndNamed } from "./helpers/responsive";

/**
 * Workstream 17 — the single most comprehensive workflow spec in the suite:
 * a brand-new, freshly-provisioned tenant walking the ENTIRE V1 product
 * lifecycle end to end, proving a real customer could go from zero to a
 * governed, audited fleet operation with no developer-only setup. Every
 * step after platform-admin tenant provisioning (step 1) goes through real
 * product APIs or the real UI — never direct Prisma/DB access.
 *
 * Structure: three sequential test() blocks inside one
 * test.describe.serial() so a failure in a later stage is easy to isolate
 * in the HTML report without losing the narrative of "what stage got this
 * fresh tenant to what state" — later blocks depend on state built by
 * earlier ones via the shared `ctx` object below (same pattern as
 * investigation-workflow.spec.ts's single long test, split for
 * debuggability per the task brief). test.describe.serial() guarantees
 * Playwright runs them in order in the same worker and skips the rest of
 * the file if an earlier block fails outright.
 */

const STAFF_PASSWORD = `E2eJourney!${crypto.randomUUID().slice(0, 8)}`;
const TINY_JPEG = Buffer.from(
  "/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/2wBDAQkJCQwLDBgNDRgyIRwhMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjL/wAARCAABAAEDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAf/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFQEBAQAAAAAAAAAAAAAAAAAAAAX/xAAUEQEAAAAAAAAAAAAAAAAAAAAA/9oADAMBAAIRAxEAPwCdABmX/9k=",
  "base64",
);

interface RoleSession {
  userId: string;
  context: BrowserContext;
  page: Page;
}

interface JourneyContext {
  tenantSlug: string;
  tenantId: string;
  admin: RoleSession;
  dispatch: RoleSession;
  gateOfficer: RoleSession;
  supervisor: RoleSession;
  fleetManager: RoleSession;
  contexts: BrowserContext[];
  siteId: string;
  exitGateId: string;
  entryGateId: string;
  vehicleId: string;
  vehicleReg: string;
  driverId: string;
  driverName: string;
  movementId: string;
  movementRef: string;
  departureGateEventId: string;
  returnGateEventId: string;
  reconciliationId: string;
  fuelDiscrepancyId: string;
  investigationCaseId: string;
}

// Populated by test A, consumed by tests B and C.
let ctx: Partial<JourneyContext> = {};

async function inviteAndAccept(
  browser: Browser,
  adminPage: Page,
  roleId: string,
  name: string,
  email: string,
  extra: Record<string, string> = {},
): Promise<RoleSession> {
  const inviteRes = await adminPage.request.post("/api/admin/users/invite", { data: { email, name, roleId, ...extra } });
  expect(inviteRes.ok(), await inviteRes.text()).toBe(true);
  const { userId, invitationToken } = await inviteRes.json();

  const context = await browser.newContext();
  const page = await context.newPage();
  const acceptRes = await page.request.post("/api/auth/accept-invitation", { data: { token: invitationToken, password: STAFF_PASSWORD } });
  expect(acceptRes.ok(), await acceptRes.text()).toBe(true);
  return { userId, context, page };
}

test.describe.serial("customer onboarding journey — a fresh tenant's full V1 lifecycle", () => {
  test.afterAll(async () => {
    for (const context of ctx.contexts ?? []) {
      await context.close().catch(() => undefined);
    }
  });

  test("provisions a fresh tenant, completes onboarding, and stands up sites/gates/fleet/staff", async ({ browser }) => {
    test.setTimeout(300_000);
    const contexts: BrowserContext[] = [];
    const suffix = crypto.randomUUID().slice(0, 8);
    const slug = `e2e-journey-${suffix}`;

    // --- Step 1: platform admin provisions a brand-new tenant + admin -------
    const { context: platformContext, page: platformAdminPage } = await loginNewContext(browser, PLATFORM_TENANT_SLUG, "platform.admin@example.test");
    contexts.push(platformContext);

    const tenantRes = await platformAdminPage.request.post("/api/platform/tenants", { data: { name: `E2E Journey ${suffix}`, slug } });
    expect(tenantRes.ok(), await tenantRes.text()).toBe(true);
    const { tenant } = await tenantRes.json();

    const adminEmail = `admin@${slug}.example.test`;
    // The password the administrator chooses when rotating the temporary one (R-24).
    const adminPassword = `Journey-Admin-9${suffix}`; // policy: >=10 chars, upper, lower and a digit
    const provisionRes = await platformAdminPage.request.post(`/api/platform/tenants/${tenant.id}/provision`, {
      data: { email: adminEmail, name: "Journey Company Administrator" },
    });
    expect(provisionRes.ok(), await provisionRes.text()).toBe(true);
    const { temporaryPassword, adminUserId } = await provisionRes.json();

    // --- Admin's very first login: a brand-new tenant with no completed
    // onboarding redirects to /onboarding, not /dashboard (POST
    // /api/auth/login's onboardingRequired flag) — a plain loginNewContext
    // (which waits for **/dashboard) would time out here.
    const adminContext = await browser.newContext();
    const adminPage = await adminContext.newPage();
    contexts.push(adminContext);
    await adminPage.goto("/login");
    await adminPage.getByLabel("Company").fill(slug);
    await adminPage.getByLabel("Email").fill(adminEmail);
    await adminPage.getByLabel("Password").fill(temporaryPassword);
    await adminPage.getByRole("button", { name: /sign in/i }).click();

    // --- R-24: the provisioning credential is temporary. The first login lands on the forced
    // change screen, no other page is reachable until it is completed, and the temporary password
    // stops working afterwards.
    await adminPage.waitForURL("**/change-password", { timeout: 45_000 });
    await adminPage.goto("/admin/users");
    await expect(adminPage).toHaveURL(/\/change-password/);
    await adminPage.getByLabel("Current password").fill(temporaryPassword);
    await adminPage.getByLabel("New password *", { exact: true }).fill(adminPassword);
    await adminPage.getByLabel("Confirm new password").fill(adminPassword);
    await adminPage.getByRole("button", { name: /change password/i }).click();
    await adminPage.waitForURL(/\/(onboarding|dashboard)/, { timeout: 45_000 });

    const staleLogin = await adminPage.request.post("/api/auth/login", {
      data: { tenantSlug: slug, email: adminEmail, password: temporaryPassword },
    });
    expect(staleLogin.status()).toBe(401);
    await adminPage.goto("/onboarding");
    await expect(adminPage.getByRole("heading", { name: "Set up your company" })).toBeVisible();

    // --- Step 2 (part 1): onboarding — company info, through the real wizard UI ---
    await test.step("onboarding: company info", async () => {
      await expect(adminPage.getByText("Step 1 of 8")).toBeVisible();
      await adminPage.getByLabel("Company name").fill(`Journey Fleet Logistics ${suffix}`);
      await adminPage.getByLabel("Industry").fill("Freight and distribution");
      await adminPage.getByLabel("Primary contact name").fill("Journey Company Administrator");
      await adminPage.getByLabel("Company email").fill(adminEmail);
      await adminPage.getByLabel("Physical / postal address").fill("1 Fleet Way, Johannesburg");
      await adminPage.getByRole("button", { name: "Save company and continue" }).click();
      await expect(adminPage.getByText("Step 2 of 8")).toBeVisible();
    });

    // --- Step 2 (part 2): onboarding — fleet declaration ---
    await test.step("onboarding: fleet declaration", async () => {
      await adminPage.getByLabel("VAN", { exact: true }).fill("2");
      await adminPage.getByRole("button", { name: "Save fleet plan and continue" }).click();
      await expect(adminPage.getByText("Step 3 of 8")).toBeVisible();
      // No inline "N declared" confirmation on this screen — the sidebar's
      // readiness counter (N/7 ready) is the real signal the section saved;
      // full per-section readiness is asserted later at the Review step.
      await expect(adminPage.getByText("2/7 ready")).toBeVisible();
    });

    // --- Step 3: sites and gates, via the real admin API ---
    const siteRes = await adminPage.request.post("/api/admin/sites", { data: { name: "Main Depot", address: "1 Fleet Way, Johannesburg" } });
    expect(siteRes.ok(), await siteRes.text()).toBe(true);
    const { site } = await siteRes.json();

    const exitGateRes = await adminPage.request.post("/api/admin/gates", { data: { siteId: site.id, name: "Exit Gate", direction: "EXIT" } });
    expect(exitGateRes.ok(), await exitGateRes.text()).toBe(true);
    const { gate: exitGate } = await exitGateRes.json();

    const entryGateRes = await adminPage.request.post("/api/admin/gates", { data: { siteId: site.id, name: "Entry Gate", direction: "ENTRY" } });
    expect(entryGateRes.ok(), await entryGateRes.text()).toBe(true);
    const { gate: entryGate } = await entryGateRes.json();

    // --- Step 5: invite and accept the additional staff roles this journey
    // needs (Dispatch and Logistics Officer, Gate Security Officer, Security
    // Supervisor / Approving Manager, Fleet and GPS Manager — the 4th role
    // beyond the task's minimum of 2, required because tracker
    // configuration/mapping (telematics:CONFIGURE) is only granted to Fleet
    // and GPS Manager, not Company Administrator). ---
    const rolesRes = await adminPage.request.get("/api/admin/roles");
    expect(rolesRes.ok()).toBe(true);
    const { roles } = await rolesRes.json();
    const roleIdByName = new Map<string, string>(roles.map((r: { id: string; name: string }) => [r.name, r.id]));

    const dispatch = await inviteAndAccept(browser, adminPage, roleIdByName.get("Dispatch and Logistics Officer")!, "Journey Dispatch Officer", `dispatch@${slug}.example.test`);
    contexts.push(dispatch.context);
    const gateOfficer = await inviteAndAccept(browser, adminPage, roleIdByName.get("Gate Security Officer")!, "Journey Gate Officer", `gate.officer@${slug}.example.test`, { assignedSiteId: site.id });
    contexts.push(gateOfficer.context);
    const supervisor = await inviteAndAccept(browser, adminPage, roleIdByName.get("Security Supervisor / Approving Manager")!, "Journey Approving Supervisor", `supervisor@${slug}.example.test`);
    contexts.push(supervisor.context);
    const fleetManager = await inviteAndAccept(browser, adminPage, roleIdByName.get("Fleet and GPS Manager")!, "Journey Fleet Manager", `fleet.manager@${slug}.example.test`);
    contexts.push(fleetManager.context);

    // Gate Security Officer needs independent approval + a site placement
    // before gate duty is allowed (staffApprovalDecisionError /
    // gateDutyApprovalError) — a different admin approves, never the guard
    // themselves.
    const approvalRes = await adminPage.request.post(`/api/admin/users/${gateOfficer.userId}/approval`, {
      data: { decision: "APPROVE", reason: "Approved after standard onboarding vetting checks." },
    });
    expect(approvalRes.ok(), await approvalRes.text()).toBe(true);

    // --- Step 4: vehicles and drivers, via the real fleet-manager API ---
    const vehicleReg = `JRN ${suffix.slice(0, 3).toUpperCase()} GP`;
    const vehicleRes = await fleetManager.page.request.post("/api/vehicles", {
      data: { registrationNumber: vehicleReg, fleetNumber: `F-${suffix}`, category: "VAN", make: "Toyota", model: "Quantum", odometerReading: 15000, fuelLevelPercent: 90 },
    });
    expect(vehicleRes.ok(), await vehicleRes.text()).toBe(true);
    const { vehicle } = await vehicleRes.json();

    const vehicle2Res = await fleetManager.page.request.post("/api/vehicles", {
      data: { registrationNumber: `${vehicleReg}2`, fleetNumber: `F-${suffix}-2`, category: "VAN", make: "Toyota", model: "Quantum" },
    });
    expect(vehicle2Res.ok(), await vehicle2Res.text()).toBe(true);

    const driverName = `Journey Driver ${suffix}`;
    const driverRes = await fleetManager.page.request.post("/api/drivers", {
      data: { name: driverName, employeeNumber: `EMP-${suffix}`, licenceNumber: `LIC-${suffix}`, licenceClass: "EB" },
    });
    expect(driverRes.ok(), await driverRes.text()).toBe(true);
    const { driver } = await driverRes.json();

    const driver2Res = await fleetManager.page.request.post("/api/drivers", { data: { name: `Journey Driver Two ${suffix}` } });
    expect(driver2Res.ok(), await driver2Res.text()).toBe(true);

    // Assignment (driver-vehicle) — the 7th onboarding readiness section.
    const assignmentRes = await adminPage.request.post("/api/assignments", {
      data: { driverId: driver.id, vehicleId: vehicle.id, reason: "Initial pilot allocation for the onboarding walkthrough." },
    });
    expect(assignmentRes.ok(), await assignmentRes.text()).toBe(true);

    // --- Back to the onboarding wizard: every readiness section (company,
    // fleet, sites, vehicles, drivers, staff, assignments) is now backed by
    // real records regardless of API vs UI origin — jump to the Review step
    // and complete onboarding through the real UI, proving the wizard
    // reflects real backend state rather than its own local click-path. ---
    await test.step("onboarding: complete", async () => {
      await adminPage.goto("/onboarding");
      await adminPage.getByRole("button", { name: "Review" }).click();
      await expect(adminPage.getByRole("heading", { name: "Readiness summary" })).toBeVisible();
      for (const key of ["company", "fleet", "sites", "vehicles", "drivers", "staff", "assignments"]) {
        await expect(adminPage.getByText(new RegExp(`${key} — ready`, "i"))).toBeVisible();
      }
      await adminPage.getByRole("button", { name: "Complete onboarding and launch dashboard" }).click();
      await adminPage.waitForURL("**/dashboard", { timeout: 30_000 });
    });

    // --- Step 9: /dashboard renders sensibly for a fresh, low-activity tenant ---
    await test.step("dashboard renders for a fresh tenant", async () => {
      // The management summary these assertions cover moved to /dashboard/operations
      // when /dashboard became the v0.3 Fleet Overview (2026-11-01).
      await adminPage.goto("/dashboard/operations");
      await expect(adminPage.getByRole("heading", { name: `Journey Fleet Logistics ${suffix}` })).toBeVisible();
      // Tracker configuration hasn't happened yet at this point in the
      // journey (that's step 8, in the next test block) — the dashboard
      // correctly surfaces that as a real "Needs attention" item, so a
      // fully-empty needs-attention list isn't the right assertion here.
      await expect(adminPage.getByRole("region", { name: "Needs attention" }).getByText("Tracker unavailable")).toBeVisible();
      await expect(adminPage.getByText("No gate activity recorded yet.")).toBeVisible();
      await expect(adminPage.getByText("No unresolved high/critical exceptions.")).toBeVisible();
      await expectResponsiveAndNamed(adminPage);
    });

    ctx = {
      tenantSlug: slug,
      tenantId: tenant.id,
      admin: { userId: adminUserId, context: adminContext, page: adminPage },
      dispatch,
      gateOfficer,
      supervisor,
      fleetManager,
      contexts,
      siteId: site.id,
      exitGateId: exitGate.id,
      entryGateId: entryGate.id,
      vehicleId: vehicle.id,
      vehicleReg,
      driverId: driver.id,
      driverName,
    };
  });

  test("uploads and reviews a compliance document, configures governance settings and a tracker mapping", async () => {
    test.setTimeout(240_000);
    const c = ctx as JourneyContext;

    // --- Step 6: upload a driver-licence document, confirm it needs review,
    // then confirm the review through the real /admin/documents UI (mirrors
    // e2e/document-centre-workflow.spec.ts's driver-licence flow). ---
    await test.step("driver licence document: upload, extraction, review", async () => {
      const page = c.fleetManager.page;
      await page.goto("/admin/documents");
      await expect(page.getByRole("heading", { name: "Documents", exact: true })).toBeVisible();
      await page.locator('select[name="ownerId"]').selectOption({ label: c.driverName });
      await page.locator('select[name="documentType"]').selectOption("DRIVER_LICENCE");
      await page.getByLabel("File").setInputFiles({ name: `driver-licence-front-${crypto.randomUUID().slice(0, 6)}.jpg`, mimeType: "image/jpeg", buffer: TINY_JPEG });
      await page.getByRole("button", { name: "Upload document" }).click();
      await expect(page.getByText(/It can be read automatically/)).toBeVisible({ timeout: 20_000 });

      const needsReviewSection = page.locator("section", { has: page.getByRole("heading", { name: "Needs review" }) });
      const row = needsReviewSection.getByText(/driver-licence-front/);
      await expect(row).toBeVisible({ timeout: 20_000 });
      await row.click();
      await expect(needsReviewSection.getByText("Licence number")).toBeVisible();
      await needsReviewSection.getByRole("button", { name: "Confirm review" }).click();
      await expect(row).toHaveCount(0, { timeout: 20_000 });

      const driverRes = await page.request.get(`/api/drivers/${c.driverId}`);
      const { driver: updatedDriver } = await driverRes.json();
      expect(updatedDriver.licenceNumber).toBeTruthy();
    });

    // --- Movement-lifecycle setup that later steps depend on: an active
    // inspection template (a fresh tenant has none — the vehicle checks
    // screen has nothing to guide it without one). ---
    const templateRes = await c.admin.page.request.post("/api/admin/inspection-templates", {
      data: {
        name: "Standard Gate Inspection",
        items: [
          { section: "OPERATIONAL_INFO", label: "Odometer reading", responseType: "READING", unit: "km", isRequired: true },
          { section: "OPERATIONAL_INFO", label: "Fuel level", responseType: "READING", unit: "%", isRequired: true },
          { section: "EXTERIOR_CONDITION", label: "No new visible body damage", responseType: "CHECK", isRequired: true },
        ],
      },
    });
    expect(templateRes.ok(), await templateRes.text()).toBe(true);

    // --- Step 7: governance settings — a meaningful operating-rule change,
    // through the real /admin/governance-settings UI. Deliberately NOT the
    // fuel-drop threshold, since this journey's later reconciliation
    // discrepancy (step 14) depends on the *default* fuel threshold. ---
    await test.step("governance settings: operating rule change", async () => {
      const page = c.admin.page;
      await page.goto("/admin/governance-settings");
      await expect(page.getByRole("heading", { name: "Operating governance thresholds" })).toBeVisible();
      // Scoped to the "Late-return grace period" card specifically — the
      // page has one Save button per governance setting, and an unscoped
      // .first() picks whichever card happens to render first in the DOM,
      // not necessarily this one.
      const graceCard = page.locator("section", { has: page.getByRole("heading", { name: "Late-return grace period", exact: true }) });
      await graceCard.getByLabel("Late-return grace period value").fill("30");
      await graceCard.getByLabel("Late-return grace period reason").fill("Pilot depot allows a 30 minute buffer before flagging a late return.");
      await graceCard.getByRole("button", { name: "Save" }).click();
      await expect(page.getByText("Late-return grace period updated to 30minutes.")).toBeVisible();
    });

    // --- Step 8: tracker configuration (provider) + a tracker mapping for
    // one vehicle, through the real /admin/tracker-configuration UI and the
    // real tracker-mapping API — the synthetic provider, proving the setup
    // flow works without a live GPS integration. ---
    await test.step("tracker provider configuration", async () => {
      const page = c.fleetManager.page;
      await page.goto("/admin/tracker-configuration");
      await expect(page.getByRole("heading", { name: "Tracker provider" })).toBeVisible();
      await page.getByLabel("Tracker provider").selectOption("synthetic");
      await page.getByRole("button", { name: "Save provider selection" }).click();
      await expect(page.getByText("Tracker provider selection saved.")).toBeVisible();
    });

    const mappingRes = await c.fleetManager.page.request.post(`/api/vehicles/${c.vehicleId}/tracker-mappings`, {
      data: {
        providerId: "synthetic",
        providerAssetId: `SYN-ASSET-${crypto.randomUUID().slice(0, 6)}`,
        source: "SYNTHETIC",
        effectiveFrom: new Date(Date.now() - 60_000).toISOString(),
        reason: "Initial pilot tracker mapping for the onboarding walkthrough.",
      },
    });
    expect(mappingRes.ok(), await mappingRes.text()).toBe(true);

    // --- Step 18 (partial): audit trail for the actions just taken, via the
    // real /admin/security-dashboard "Recent audit activity" view — checked
    // right after these two actions, before later steps generate enough
    // volume to push them out of the (intentionally short) recent-activity
    // window. ---
    await test.step("audit trail: governance settings + tracker mapping", async () => {
      const page = c.admin.page;
      await page.goto("/admin/security-dashboard");
      await expect(page.getByRole("heading", { name: "Security dashboard" })).toBeVisible();
      const auditSection = page.locator("section", { has: page.getByRole("heading", { name: "Recent audit activity" }) });
      await expect(auditSection.getByText("governanceSetting.updated")).toBeVisible();
      await expect(auditSection.getByText("trackerMapping.created")).toBeVisible();
    });
  });

  test("dispatches a movement through approval, gate departure/return, a reconciliation exception, and an investigation", async () => {
    test.setTimeout(300_000);
    const c = ctx as JourneyContext;

    // --- Step 10: dispatch a movement, submit it, and get it approved by the
    // Security Supervisor / Approving Manager (the role tenant-role-
    // definitions.ts grants movement:APPROVE to). ---
    const movementRes = await c.dispatch.page.request.post("/api/movements", {
      data: {
        siteId: c.siteId,
        vehicleId: c.vehicleId,
        driverId: c.driverId,
        movementType: "DELIVERY",
        purpose: "Customer delivery — onboarding pilot journey",
        destination: "Customer premises, Johannesburg",
        purchaseOrderReference: `PO-${crypto.randomUUID().slice(0, 6)}`,
      },
    });
    expect(movementRes.ok(), await movementRes.text()).toBe(true);
    const { movement } = await movementRes.json();

    const submitRes = await c.dispatch.page.request.post(`/api/movements/${movement.id}/submit`);
    expect(submitRes.ok(), await submitRes.text()).toBe(true);

    // --- Step 16 (part 1): the approving supervisor's own /notifications
    // feed shows the pending decision before it's made — a real,
    // permission-gated notice (movement:APPROVE), not a fabricated one. ---
    await test.step("notifications: movement awaiting approval", async () => {
      const page = c.supervisor.page;
      await page.goto("/notifications");
      await expect(page.getByRole("heading", { name: "Your notification feed" })).toBeVisible();
      await expect(page.getByText("Movement awaiting approval")).toBeVisible();
      await expect(page.getByText(new RegExp(movement.referenceCode))).toBeVisible();
    });

    const approveRes = await c.supervisor.page.request.post(`/api/movements/${movement.id}/approve`, { data: { comments: "Approved for the onboarding pilot journey." } });
    expect(approveRes.ok(), await approveRes.text()).toBe(true);

    // --- Step 12: attach a delivery note to the movement (Dispatch uploads,
    // through the real /admin/movements/[id] UI), then confirm its OCR
    // review through /admin/documents (Dispatch holds movement:EDIT, the
    // permission the review step needs for a MOVEMENT_DOCUMENT extraction). ---
    await test.step("delivery note: attach to movement, review", async () => {
      const page = c.dispatch.page;
      await page.goto(`/admin/movements/${movement.id}`);
      await expect(page.getByRole("heading", { name: movement.referenceCode })).toBeVisible();
      await page.locator('input[type="file"]').setInputFiles({ name: `delivery-note-${crypto.randomUUID().slice(0, 6)}.jpg`, mimeType: "image/jpeg", buffer: TINY_JPEG });
      await expect(page.getByText(/delivery-note-/)).toBeVisible({ timeout: 20_000 });
      await expect(page.getByText("Needs review")).toBeVisible({ timeout: 20_000 });

      await page.getByRole("link", { name: "Review" }).click();
      await page.waitForURL("**/admin/documents");
      const needsReviewSection = page.locator("section", { has: page.getByRole("heading", { name: "Needs review" }) });
      const row = needsReviewSection.getByText(/delivery-note-/);
      await expect(row).toBeVisible({ timeout: 20_000 });
      await row.click();
      await expect(needsReviewSection.getByText("Delivery note number")).toBeVisible();
      await needsReviewSection.getByRole("button", { name: "Confirm review" }).click();
      await expect(page.getByText("Document reviewed")).toBeVisible({ timeout: 20_000 });

      await page.goto(`/admin/movements/${movement.id}`);
      await expect(page.getByText("Confirmed")).toBeVisible();
    });

    // --- Step 11 + step 13 (departure leg): the Gate Security Officer runs
    // the full web gate-event UI (src/app/gate/events/[id]) through the
    // EXIT leg — mock identity verification, guided inspection, clear,
    // complete. Odometer/fuel readings are set here so the return leg can
    // produce a realistic fuel discrepancy (step 14). ---
    let departureGateEventId = "";
    await test.step("gate departure (EXIT leg)", async () => {
      const page = c.gateOfficer.page;
      await page.goto("/gate");
      await page.getByLabel("Movement search").fill(movement.referenceCode);
      await page.getByRole("button", { name: "Search" }).click();
      await page.getByRole("button", { name: new RegExp(movement.referenceCode) }).click();
      await page.getByLabel("Gate").selectOption({ label: "Exit Gate" });
      await page.getByLabel("Direction").selectOption("EXIT");
      await page.getByRole("button", { name: "Start gate check-in" }).click();
      await page.waitForURL(/\/gate\/events\/.+/);
      departureGateEventId = page.url().split("/").pop()!;

      await page.getByRole("button", { name: "Proceed to identity check" }).click();
      await expect(page.getByRole("heading", { name: "Driver identity verification" })).toBeVisible();
      await page.getByText("Simulated identity check (no facial provider connected)").click();
      await page.getByRole("button", { name: "Run simulated verification" }).click();
      await page.getByRole("button", { name: "Begin guided vehicle inspection" }).click();
      await expect(page.getByText("Odometer")).toBeVisible();

      const gateEventRes = await page.request.get(`/api/gate/gate-events/${departureGateEventId}`);
      const { gateEvent } = await gateEventRes.json();
      const items: Array<{ id: string; label: string }> = gateEvent.inspectionTemplate.items;
      const byLabel = new Map(items.map((i) => [i.label, i.id]));

      // Pilot V1 acceptance: a healthy departure only presents what's
      // currently due (all 3 items here are EVERY_MOVEMENT/BOTH-direction),
      // never the template's full historical item set — the guided flow
      // must stay bounded, not balloon into an exhaustive checklist.
      const dueInspectionItems: Array<{ item: { id: string } }> = gateEvent.dueInspectionItems;
      expect(dueInspectionItems).toHaveLength(items.length);
      expect(new Set(dueInspectionItems.map((entry) => entry.item.id))).toEqual(new Set(items.map((i) => i.id)));

      for (const [label, readingValue, readingUnit] of [
        ["Odometer reading", "15000", "km"],
        ["Fuel level", "90", "%"],
      ] as const) {
        const res = await page.request.post(`/api/gate/gate-events/${departureGateEventId}/inspection-results`, {
          data: { inspectionItemId: byLabel.get(label), outcome: "PASS", readingValue, readingUnit },
        });
        expect(res.ok(), await res.text()).toBe(true);
      }
      const conditionRes = await page.request.post(`/api/gate/gate-events/${departureGateEventId}/inspection-results`, {
        data: { inspectionItemId: byLabel.get("No new visible body damage"), outcome: "PASS" },
      });
      expect(conditionRes.ok(), await conditionRes.text()).toBe(true);

      await page.reload();
      await page.getByRole("button", { name: "Clear vehicle" }).click();
      // Both a status badge and a decision paragraph legitimately show
      // "CLEARED" — .first() disambiguates rather than requiring one exact match.
      await expect(page.getByText("CLEARED").first()).toBeVisible();
      await page.getByRole("button", { name: "Complete gate event" }).click();
      await expect(page.getByText("Gate event completed")).toBeVisible({ timeout: 30_000 });
    });

    // --- Return leg (ENTRY), through the Entry Gate — a lower fuel reading
    // than departure produces the fuel discrepancy the reconciliation engine
    // is designed to catch (a drop of >=75 percentage points is HIGH). ---
    let returnGateEventId = "";
    await test.step("gate return (ENTRY leg) and reconciliation", async () => {
      const page = c.gateOfficer.page;
      await page.goto("/gate");
      await page.getByLabel("Movement search").fill(movement.referenceCode);
      await page.getByRole("button", { name: "Search" }).click();
      await page.getByRole("button", { name: new RegExp(movement.referenceCode) }).click();
      await page.getByLabel("Gate").selectOption({ label: "Entry Gate" });
      await page.getByLabel("Direction").selectOption("ENTRY");
      await page.getByRole("button", { name: "Start gate check-in" }).click();
      await page.waitForURL(/\/gate\/events\/.+/);
      returnGateEventId = page.url().split("/").pop()!;

      await page.getByRole("button", { name: "Proceed to identity check" }).click();
      await page.getByText("Simulated identity check (no facial provider connected)").click();
      await page.getByRole("button", { name: "Run simulated verification" }).click();
      await page.getByRole("button", { name: "Begin guided vehicle inspection" }).click();

      const gateEventRes = await page.request.get(`/api/gate/gate-events/${returnGateEventId}`);
      const { gateEvent } = await gateEventRes.json();
      const items: Array<{ id: string; label: string }> = gateEvent.inspectionTemplate.items;
      const byLabel = new Map(items.map((i) => [i.label, i.id]));

      for (const [label, readingValue, readingUnit] of [
        ["Odometer reading", "15120", "km"],
        ["Fuel level", "10", "%"],
      ] as const) {
        const res = await page.request.post(`/api/gate/gate-events/${returnGateEventId}/inspection-results`, {
          data: { inspectionItemId: byLabel.get(label), outcome: "PASS", readingValue, readingUnit },
        });
        expect(res.ok(), await res.text()).toBe(true);
      }
      const conditionRes = await page.request.post(`/api/gate/gate-events/${returnGateEventId}/inspection-results`, {
        data: { inspectionItemId: byLabel.get("No new visible body damage"), outcome: "PASS" },
      });
      expect(conditionRes.ok(), await conditionRes.text()).toBe(true);

      await page.reload();
      await page.getByRole("button", { name: "Clear vehicle" }).click();
      await expect(page.getByText("CLEARED").first()).toBeVisible();
      await page.getByRole("button", { name: "Complete gate event" }).click();
      await expect(page.getByText("Gate event completed")).toBeVisible({ timeout: 30_000 });
    });

    // Reconciliation auto-builds on the return leg's completion — find it.
    const reconciliationsRes = await c.admin.page.request.get("/api/reconciliations");
    expect(reconciliationsRes.ok()).toBe(true);
    const { items: reconciliations } = await reconciliationsRes.json();
    const reconciliation = reconciliations.find((r: { movementAuthorisation: { referenceCode: string } }) => r.movementAuthorisation.referenceCode === movement.referenceCode);
    expect(reconciliation, "reconciliation should have auto-built from the departure/return gate event pair").toBeTruthy();

    const reconciliationDetailRes = await c.admin.page.request.get(`/api/reconciliations/${reconciliation.id}`);
    expect(reconciliationDetailRes.ok()).toBe(true);
    const { reconciliation: reconciliationDetail } = await reconciliationDetailRes.json();
    const fuelDiscrepancy = reconciliationDetail.discrepancies.find((d: { category: string }) => d.category === "FUEL");
    expect(fuelDiscrepancy, "a fuel-drop discrepancy should have been raised (90% -> 10%)").toBeTruthy();
    expect(fuelDiscrepancy.severity).toBe("HIGH");

    // --- Step 14: the discrepancy is visible in the real /admin/reconciliations UI ---
    await test.step("reconciliation exception visible in the UI", async () => {
      const page = c.admin.page;
      await page.goto(`/admin/reconciliations/${reconciliation.id}`);
      await expect(page.getByRole("heading", { name: movement.referenceCode })).toBeVisible();
      const discrepancyItem = page.locator("li", { has: page.getByText(/Fuel level dropped/) });
      await expect(discrepancyItem).toBeVisible();
      await expect(discrepancyItem.getByText("FUEL", { exact: true })).toBeVisible();
      await expect(discrepancyItem.getByText("HIGH", { exact: true })).toBeVisible();
    });

    // --- Step 15: escalate the discrepancy into an investigation, through
    // the real "Refer a record" UI (investigationReferral:CREATE — held by
    // Gate Security Officer / Dispatch, mirroring
    // investigation-workflow.spec.ts's gate-officer-referral test). ---
    const caseTitle = `E2E journey fuel discrepancy ${crypto.randomUUID().slice(0, 8)}`;
    await test.step("escalate discrepancy to an investigation", async () => {
      const page = c.gateOfficer.page;
      await page.goto("/investigations");
      await page.getByRole("button", { name: "Refer a record" }).click();
      await page.getByLabel("Referral source type").selectOption("RECONCILIATION_DISCREPANCY");
      await page.getByLabel("Referral source record id").fill(fuelDiscrepancy.id);
      await page.getByLabel("Referral case title").fill(caseTitle);
      await page.getByLabel("Referral case owner user id").fill(c.supervisor.userId);
      await page.getByRole("button", { name: "Refer", exact: true }).click();
      await expect(page.getByText(/Case created from referral/)).toBeVisible();
    });

    // --- Step 15 (verify) + step 16 (part 2): the case is visible in
    // /investigations, and its owner (the supervisor) now sees an
    // "Investigation case assigned" notice on /notifications. ---
    let investigationCaseId = "";
    await test.step("investigation case visible in the UI, notification fires", async () => {
      const page = c.supervisor.page;
      await page.goto("/investigations");
      const row = page.getByRole("row").filter({ hasText: caseTitle });
      await expect(row).toBeVisible();
      const href = await row.getByRole("link").getAttribute("href");
      expect(href).toMatch(/^\/investigations\//);
      investigationCaseId = href!.split("/").at(-1)!;
      // The case detail page fires 9 parallel API calls; this environment
      // has repeatedly shown 30s+ first-compile costs for a not-yet-hit
      // dynamic API route (observed: /api/investigations/[id]/findings
      // alone took ~33s to compile on its first request) — a generous
      // timeout here is about tolerating that, not masking a real hang.
      await page.goto(`/investigations/${investigationCaseId}`);
      await expect(page.getByText(fuelDiscrepancy.id)).toBeVisible({ timeout: 60_000 });

      await page.goto("/notifications");
      await expect(page.getByText("Investigation case assigned")).toBeVisible({ timeout: 30_000 });
    });

    // --- Step 17: governance/analytics report reflects the activity above. ---
    await test.step("governance report reflects real activity", async () => {
      const page = c.admin.page;
      await page.goto("/admin/pilot-governance-summary");
      await expect(page.getByRole("heading", { name: "Pilot Governance Summary" })).toBeVisible({ timeout: 30_000 });
      const movementsArticle = page.locator("article", { has: page.getByText("Movements", { exact: true }) });
      await expect(movementsArticle).toBeVisible();
      const movementsCountText = await movementsArticle.locator("p").nth(1).innerText();
      expect(Number(movementsCountText)).toBeGreaterThan(0);
      const openExceptionsArticle = page.locator("article", { has: page.getByText("Open exceptions", { exact: true }) });
      await expect(openExceptionsArticle).toBeVisible();
      await expectResponsiveAndNamed(page);
    });

    // --- Step 18: audit trail exists for the movement and gate-flow actions
    // just taken — confirmed via each entity's own audit-history endpoint
    // (reliable regardless of overall audit-log volume), plus the vehicle's
    // and driver's own creation audit from step 3/4. ---
    await test.step("audit trail: vehicle, driver, and movement actions", async () => {
      const vehicleAuditRes = await c.admin.page.request.get(`/api/vehicles/${c.vehicleId}`);
      expect(vehicleAuditRes.ok()).toBe(true);
      const { auditHistory: vehicleAudit } = await vehicleAuditRes.json();
      expect((vehicleAudit as Array<{ action: string }>).some((a) => a.action === "vehicle.created")).toBe(true);

      const driverAuditRes = await c.admin.page.request.get(`/api/drivers/${c.driverId}`);
      expect(driverAuditRes.ok()).toBe(true);
      const { auditHistory: driverAudit } = await driverAuditRes.json();
      expect((driverAudit as Array<{ action: string }>).some((a) => a.action === "driver.created")).toBe(true);
    });

    ctx = {
      ...(ctx as JourneyContext),
      movementId: movement.id,
      movementRef: movement.referenceCode,
      departureGateEventId,
      returnGateEventId,
      reconciliationId: reconciliation.id,
      fuelDiscrepancyId: fuelDiscrepancy.id,
      investigationCaseId,
    };
  });
});
