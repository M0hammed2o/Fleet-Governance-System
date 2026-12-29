import { test, expect, type Page } from "@playwright/test";
import { loginNewContext } from "./helpers/billing-fixtures";

/**
 * Regression coverage for the role-aware navigation (components/app-navigation.tsx).
 *
 * 2026-11-01: the header moved to the approved v0.3 design. Core modules are
 * top-level pills in "Primary navigation"; every other surface is grouped
 * under a "More" menu. The role-by-role allow/deny assertions below are the
 * same ones the previous sidebar suite made, now looked up in whichever of
 * the two places the item lives. Each traces to a grant (or deliberate
 * absence of one) in tenant-role-definitions.ts.
 */

const primary = (page: Page) => page.getByRole("navigation", { name: "Primary navigation" });

async function openMore(page: Page) {
  await primary(page).getByRole("button", { name: "More" }).click();
  const menu = page.getByRole("menu", { name: "More modules" });
  await expect(menu).toBeVisible();
  return menu;
}

/** Group headings in the More menu are plain text, items are menuitem links. */
const groupHeading = (menu: ReturnType<Page["getByRole"]>, label: string) => menu.locator(".fg-menu-head", { hasText: new RegExp(`^${label}$`) });

test.describe("Role-aware primary navigation", () => {
  test("Company Administrator sees the core modules and the full settings/admin surface", async ({ browser }) => {
    const { page, context } = await loginNewContext(browser, "acme-logistics", "company.administrator@example.test");
    await page.goto("/dashboard");
    const nav = primary(page);
    for (const label of ["Dashboard", "Vehicles", "Dispatch", "Gate Security", "Inspections", "Audit Trail"]) {
      await expect(nav.getByRole("link", { name: label })).toBeVisible();
    }
    const menu = await openMore(page);
    await expect(menu.getByRole("menuitem", { name: "Drivers" })).toBeVisible();
    await expect(menu.getByRole("menuitem", { name: "Exceptions" })).toBeVisible();
    await expect(menu.getByRole("menuitem", { name: "Investigations" })).toBeVisible();
    await expect(groupHeading(menu, "Settings")).toBeVisible();
    // Platform admin section must never appear for an ordinary tenant role.
    await expect(groupHeading(menu, "Platform admin")).toHaveCount(0);
    await context.close();
  });

  test("Gate Security Officer sees a narrow, gate-focused nav: no Settings config, no Investigations, no Reports", async ({ browser }) => {
    const { page, context } = await loginNewContext(browser, "acme-logistics", "gate.security.officer@example.test");
    await page.goto("/dashboard");
    const nav = primary(page);
    await expect(nav.getByRole("link", { name: "Dashboard" })).toBeVisible();
    await expect(nav.getByRole("link", { name: "Gate Security" })).toBeVisible();
    await expect(nav.getByRole("link", { name: "Audit Trail" })).toHaveCount(0);
    const menu = await openMore(page);
    await expect(menu.getByRole("menuitem", { name: "Billing" })).toHaveCount(0);
    await expect(menu.getByRole("menuitem", { name: "Company setup" })).toHaveCount(0);
    await expect(menu.getByRole("menuitem", { name: "Staff", exact: true })).toHaveCount(0);
    await expect(menu.getByRole("menuitem", { name: "Governance summary" })).toHaveCount(0);
    await expect(menu.getByRole("menuitem", { name: "Executive analytics" })).toHaveCount(0);
    await expect(menu.getByRole("menuitem", { name: "Investigations" })).toHaveCount(0);
    await expect(groupHeading(menu, "Platform admin")).toHaveCount(0);
    await context.close();
  });

  test("the More menu opens on activation and reveals its links", async ({ browser }) => {
    const { page, context } = await loginNewContext(browser, "acme-logistics", "company.administrator@example.test");
    await page.goto("/dashboard");
    await expect(page.getByRole("menuitem", { name: "Tyre layouts" })).toHaveCount(0);
    const menu = await openMore(page);
    await expect(menu.getByRole("menuitem", { name: "Tyre layouts" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("menu", { name: "More modules" })).toHaveCount(0);
    await context.close();
  });

  test("Platform Administrator sees the platform-only section, an ordinary tenant role never does", async ({ browser }) => {
    const { page, context } = await loginNewContext(browser, "platform", "platform.admin@example.test");
    await page.goto("/dashboard");
    const menu = await openMore(page);
    await expect(groupHeading(menu, "Platform admin")).toBeVisible();
    await context.close();
  });

  test("the header does not force horizontal page scroll at a 390px phone width", async ({ browser }) => {
    const { page, context } = await loginNewContext(browser, "acme-logistics", "company.administrator@example.test", { viewport: { width: 390, height: 844 } });
    await page.goto("/dashboard");
    const scrollWidth = await page.evaluate(() => document.documentElement.scrollWidth);
    const clientWidth = await page.evaluate(() => document.documentElement.clientWidth);
    expect(scrollWidth).toBeLessThanOrEqual(clientWidth + 1); // +1 for sub-pixel rounding
    await context.close();
  });

  test("Dispatch and Logistics Officer plans movements but has no Documents/Investigations/Staff/Billing visibility", async ({ browser }) => {
    const { page, context } = await loginNewContext(browser, "acme-logistics", "dispatch.and.logistics.officer@example.test");
    await page.goto("/dashboard");
    const nav = primary(page);
    await expect(nav.getByRole("link", { name: "Dispatch" })).toBeVisible();
    await expect(nav.getByRole("link", { name: "Gate Security" })).toBeVisible();
    const menu = await openMore(page);
    await expect(menu.getByRole("menuitem", { name: "Drivers" })).toBeVisible();
    await expect(menu.getByRole("menuitem", { name: "Exceptions" })).toBeVisible();
    // No complianceDocument permission at all: the whole Documents group must not render.
    await expect(groupHeading(menu, "Documents")).toHaveCount(0);
    await expect(menu.getByRole("menuitem", { name: "Investigations" })).toHaveCount(0);
    await expect(menu.getByRole("menuitem", { name: "Staff", exact: true })).toHaveCount(0);
    await expect(menu.getByRole("menuitem", { name: "Billing" })).toHaveCount(0);
    await expect(menu.getByRole("menuitem", { name: "Company setup" })).toHaveCount(0);
    await context.close();
  });

  test("Fleet and GPS Manager owns fleet master data and sees Documents/Tracker/full Reports, but no Investigations/Staff/Billing", async ({ browser }) => {
    const { page, context } = await loginNewContext(browser, "acme-logistics", "fleet.and.gps.manager@example.test");
    await page.goto("/dashboard");
    await expect(primary(page).getByRole("link", { name: "Vehicles" })).toBeVisible();
    const menu = await openMore(page);
    await expect(menu.getByRole("menuitem", { name: "Drivers" })).toBeVisible();
    for (const group of ["Fleet", "Tracker", "Documents", "Reports"]) await expect(groupHeading(menu, group)).toBeVisible();
    // No investigationCase permission, no user:VIEW, no tenantBilling:VIEW.
    await expect(menu.getByRole("menuitem", { name: "Investigations" })).toHaveCount(0);
    await expect(menu.getByRole("menuitem", { name: "Staff", exact: true })).toHaveCount(0);
    await expect(menu.getByRole("menuitem", { name: "Billing" })).toHaveCount(0);
    await context.close();
  });

  test("Internal Investigator / Auditor sees Investigations, Audit Trail, Staff (read-only), Billing (read-only) and Retention, but no Company setup or fleet import", async ({ browser }) => {
    const { page, context } = await loginNewContext(browser, "acme-logistics", "internal.investigator.auditor@example.test");
    await page.goto("/dashboard");
    await expect(primary(page).getByRole("link", { name: "Audit Trail" })).toBeVisible();
    const menu = await openMore(page);
    await expect(menu.getByRole("menuitem", { name: "Investigations" })).toBeVisible();
    await expect(menu.getByRole("menuitem", { name: "Staff" })).toBeVisible();
    await expect(menu.getByRole("menuitem", { name: "Billing" })).toBeVisible();
    // No tenant:CONFIGURE, no vehicle:CREATE (view-only on fleet master data).
    await expect(menu.getByRole("menuitem", { name: "Company setup" })).toHaveCount(0);
    await expect(menu.getByRole("menuitem", { name: "Import fleet & staff data" })).toHaveCount(0);
    await expect(menu.getByRole("menuitem", { name: "Retention & deletion" })).toBeVisible();
    await context.close();
  });

  test("Executive Read-Only Viewer sees aggregate Reports and Investigations, but no Documents, Staff, or fleet operations config", async ({ browser }) => {
    const { page, context } = await loginNewContext(browser, "acme-logistics", "executive.read.only.viewer@example.test");
    await page.goto("/dashboard");
    const menu = await openMore(page);
    await expect(groupHeading(menu, "Reports")).toBeVisible();
    await expect(menu.getByRole("menuitem", { name: "Investigations" })).toBeVisible();
    // Deliberately no media/evidence access at all: the entire Documents group must not render.
    await expect(groupHeading(menu, "Documents")).toHaveCount(0);
    await expect(groupHeading(menu, "Platform admin")).toHaveCount(0);
    // Billing visible (tenantBilling:VIEW); Staff / Operating rules not (no user:VIEW / analyticsRule:VIEW).
    await expect(menu.getByRole("menuitem", { name: "Billing" })).toBeVisible();
    await expect(menu.getByRole("menuitem", { name: "Staff", exact: true })).toHaveCount(0);
    await expect(menu.getByRole("menuitem", { name: "Operating rules" })).toHaveCount(0);
    await context.close();
  });
});
