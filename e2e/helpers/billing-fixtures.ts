import crypto from "node:crypto";
import { expect, type Browser, type BrowserContext, type Page } from "@playwright/test";

/**
 * Phase 10 (P10O) — shared helpers for the billing/subscriptions Playwright
 * coverage. WS0 (release-test isolation fix): billing tests now provision
 * their own brand-new tenant per run via provisionFreshBillingTenant()
 * below rather than reusing the shared, long-lived "acme-logistics" seed
 * tenant, so a BillingPeriod snapshot from one run can never collide with
 * another's within the same calendar month. Every tenant/role/session used
 * here is created through real APIs, never raw SQL.
 */

const DEV_PASSWORD = "GateFleet!Dev1";
export const PLATFORM_TENANT_SLUG = "platform";

/**
 * R-24: an account provisioned with a temporary password must rotate it before it can do anything.
 * Signs in through the real UI, completes the forced change on /change-password, and returns the
 * session sitting on the dashboard with `newPassword` in force.
 */
export async function loginAndRotateTemporaryPassword(
  browser: Browser,
  tenantSlug: string,
  email: string,
  temporaryPassword: string,
  newPassword: string,
): Promise<{ context: BrowserContext; page: Page }> {
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto("/login");
  await page.getByLabel("Company").fill(tenantSlug);
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(temporaryPassword);
  await page.getByRole("button", { name: /sign in/i }).click();
  await page.waitForURL("**/change-password", { timeout: 45_000 });

  await page.getByLabel("Current password").fill(temporaryPassword);
  await page.getByLabel("New password *", { exact: true }).fill(newPassword);
  await page.getByLabel("Confirm new password").fill(newPassword);
  await page.getByRole("button", { name: /change password/i }).click();
  await page.waitForURL(/\/(dashboard|onboarding)/, { timeout: 45_000 });
  return { context, page };
}

export async function loginNewContext(
  browser: Browser,
  tenantSlug: string,
  email: string,
  contextOptions?: Parameters<Browser["newContext"]>[0],
  password = DEV_PASSWORD,
): Promise<{ context: BrowserContext; page: Page }> {
  const context = await browser.newContext(contextOptions);
  const page = await context.newPage();
  for (let attempt = 0; attempt < 2; attempt += 1) {
    await page.goto("/login");
    await page.getByLabel("Company").fill(tenantSlug);
    await page.getByLabel("Email").fill(email);
    await page.getByLabel("Password").fill(password);
    await expect(page.getByLabel("Company")).toHaveValue(tenantSlug);
    await expect(page.getByLabel("Email")).toHaveValue(email);
    await page.getByRole("button", { name: /sign in/i }).click();
    try {
      await page.waitForURL("**/dashboard", { timeout: 45_000 });
      return { context, page };
    } catch (error) {
      if (attempt === 1) throw error;
      // A cold Next dev server can rebuild/reload the login route between
      // fill and submit. Retry once with fresh fields instead of consuming
      // the entire 180-second workflow timeout on an empty login page.
    }
  }
  throw new Error("Unable to complete the test login flow.");
}

export function loginPilotContext(
  browser: Browser,
  email: string,
  contextOptions?: Parameters<Browser["newContext"]>[0],
): Promise<{ context: BrowserContext; page: Page }> {
  const password = process.env.DEMO_SEED_PASSWORD;
  if (!password) throw new Error("DEMO_SEED_PASSWORD is required for interactive synthetic-pilot browser tests.");
  return loginNewContext(browser, "genbridge-synthetic-fleet-pilot", email, contextOptions, password);
}

/**
 * A brand-new, fully-provisioned tenant with a working login for each role
 * the billing workflow spec needs, created entirely through real APIs
 * (POST /api/platform/tenants, POST .../provision, POST
 * /api/admin/users/invite, POST /api/auth/accept-invitation) — never raw
 * SQL. Because the tenant's slug (and therefore its id) is unique to this
 * one test run, its BillingPeriod is guaranteed never to collide with any
 * other run's, past or future, within the same calendar month — the actual
 * fix for the billing-workflow release-test isolation defect (WS0): the
 * shared, long-lived "acme-logistics" seed tenant could accumulate a stale
 * BillableVehicleSnapshot from an earlier or concurrent run (or an ad-hoc
 * diagnostic script) and — because vehicle-count snapshots are correctly,
 * deliberately idempotent per tenant+calendar-month for accounting
 * integrity — that stale count would then apply for the rest of the month.
 * A dedicated tenant per run removes the possibility of that collision by
 * construction, without weakening the production idempotency guarantee at
 * all.
 */
export async function provisionFreshBillingTenant(
  browser: Browser,
  platformAdminPage: Page,
): Promise<{
  tenantId: string;
  tenantSlug: string;
  admin: { context: BrowserContext; page: Page };
  accountant: { context: BrowserContext; page: Page };
  fleetManager: { context: BrowserContext; page: Page };
  gateOfficer: { context: BrowserContext; page: Page };
  dispatchOfficer: { context: BrowserContext; page: Page };
}> {
  const slug = `e2e-billing-${crypto.randomUUID().slice(0, 8)}`;
  const password = `E2eBill!${crypto.randomUUID().slice(0, 8)}`;

  const tenantRes = await platformAdminPage.request.post("/api/platform/tenants", { data: { name: `E2E Billing ${slug}`, slug } });
  expect(tenantRes.ok()).toBe(true);
  const { tenant } = await tenantRes.json();

  const adminEmail = `admin@${slug}.example.test`;
  const provisionRes = await platformAdminPage.request.post(`/api/platform/tenants/${tenant.id}/provision`, {
    data: { email: adminEmail, name: "E2E Company Administrator" },
  });
  expect(provisionRes.ok()).toBe(true);
  const { temporaryPassword } = await provisionRes.json();

  // R-24: the provisioned administrator holds a temporary credential and must rotate it before any
  // other API call is permitted, so the fixture completes that flow first.
  const admin = await loginAndRotateTemporaryPassword(browser, slug, adminEmail, temporaryPassword, password);

  const rolesRes = await admin.page.request.get("/api/admin/roles");
  expect(rolesRes.ok()).toBe(true);
  const { roles } = await rolesRes.json();
  const roleIdByName = new Map<string, string>(roles.map((r: { id: string; name: string }) => [r.name, r.id]));

  const inviteAndAccept = async (roleName: string, emailPrefix: string) => {
    const roleId = roleIdByName.get(roleName);
    if (!roleId) throw new Error(`Role "${roleName}" was not provisioned for ${slug}.`);
    const email = `${emailPrefix}@${slug}.example.test`;
    const inviteRes = await admin.page.request.post("/api/admin/users/invite", {
      data: { email, name: emailPrefix, roleId },
    });
    expect(inviteRes.ok()).toBe(true);
    const { invitationToken } = await inviteRes.json();

    const context = await browser.newContext();
    const page = await context.newPage();
    const acceptRes = await page.request.post("/api/auth/accept-invitation", { data: { token: invitationToken, password } });
    expect(acceptRes.ok()).toBe(true);
    return { context, page };
  };

  const accountant = await inviteAndAccept("Accountant / Finance and Compliance Officer", "accountant");
  const fleetManager = await inviteAndAccept("Fleet and GPS Manager", "fleet-manager");
  const gateOfficer = await inviteAndAccept("Gate Security Officer", "gate-officer");
  const dispatchOfficer = await inviteAndAccept("Dispatch and Logistics Officer", "dispatch-officer");

  return { tenantId: tenant.id, tenantSlug: slug, admin, accountant, fleetManager, gateOfficer, dispatchOfficer };
}
