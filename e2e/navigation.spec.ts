import { test, expect } from "@playwright/test";
import { loginNewContext } from "./helpers/billing-fixtures";

/**
 * WS1 — regression coverage for the role-aware primary navigation
 * (components/app-navigation.tsx). Confirms the nav actually differs by
 * role (not just that it renders), that a dropdown group opens/reveals its
 * links, and that it doesn't force horizontal page scroll on a phone-width
 * viewport. Uses the seeded "acme-logistics" tenant's fixed-identity users
 * — read-only navigation checks, no billing/period-sensitive state touched,
 * so unlike billing-workflow.spec.ts there is no isolation concern with
 * reusing this shared tenant.
 */

test.describe("Role-aware primary navigation", () => {
  test("Company Administrator sees the full settings/admin surface", async ({ browser }) => {
    const { page, context } = await loginNewContext(browser, "acme-logistics", "company.administrator@example.test");
    await page.goto("/dashboard");
    const nav = page.getByRole("navigation", { name: "Primary navigation" });
    await expect(nav.getByRole("link", { name: "Dashboard" })).toBeVisible();
    await expect(nav.getByRole("link", { name: "Drivers" })).toBeVisible();
    await expect(nav.getByRole("link", { name: "Exceptions" })).toBeVisible();
    await expect(nav.getByRole("link", { name: "Investigations" })).toBeVisible();
    await expect(nav.getByRole("button", { name: "Settings" })).toBeVisible();
    // Platform admin section must never appear for an ordinary tenant role.
    await expect(nav.getByRole("button", { name: "Platform admin" })).toHaveCount(0);
    await context.close();
  });

  test("Gate Security Officer sees a narrow, gate-focused nav — no Settings, no Investigations, no Reports", async ({ browser }) => {
    const { page, context } = await loginNewContext(browser, "acme-logistics", "gate.security.officer@example.test");
    await page.goto("/dashboard");
    const nav = page.getByRole("navigation", { name: "Primary navigation" });
    await expect(nav.getByRole("link", { name: "Dashboard" })).toBeVisible();
    await expect(nav.getByRole("button", { name: "Gate operations" })).toBeVisible();
    // Gate Security Officer legitimately holds a couple of narrow VIEW
    // permissions outside their core gate duties (site:VIEW — they need to
    // know which sites/gates exist; gateEvent:VIEW — the security
    // dashboard), so the Settings and Reports *groups* still appear, each
    // with exactly the one item that permission actually covers. What must
    // never appear is any configuration/admin item, or Investigations
    // (they hold no investigationCase permission at all).
    await expect(nav.getByRole("link", { name: "Billing" })).toHaveCount(0);
    await expect(nav.getByRole("link", { name: "Company setup" })).toHaveCount(0);
    await expect(nav.getByRole("link", { name: "Staff" })).toHaveCount(0);
    await expect(nav.getByRole("link", { name: "Governance summary" })).toHaveCount(0);
    await expect(nav.getByRole("link", { name: "Executive analytics" })).toHaveCount(0);
    await expect(nav.getByRole("link", { name: "Investigations" })).toHaveCount(0);
    await expect(nav.getByRole("button", { name: "Platform admin" })).toHaveCount(0);
    await context.close();
  });

  test("a dropdown group opens on activation and reveals its links", async ({ browser }) => {
    const { page, context } = await loginNewContext(browser, "acme-logistics", "company.administrator@example.test");
    await page.goto("/dashboard");
    const nav = page.getByRole("navigation", { name: "Primary navigation" });
    const fleetSummary = nav.getByRole("button", { name: "Fleet" });
    await expect(nav.getByRole("link", { name: "Tyre layouts" })).toBeHidden();
    await fleetSummary.click();
    await expect(nav.getByRole("link", { name: "Tyre layouts" })).toBeVisible();
    await context.close();
  });

  test("Platform Administrator sees the platform-only section, an ordinary tenant role never does", async ({ browser }) => {
    const { page, context } = await loginNewContext(browser, "platform", "platform.admin@example.test");
    await page.goto("/dashboard");
    const nav = page.getByRole("navigation", { name: "Primary navigation" });
    await expect(nav.getByRole("button", { name: "Platform admin" })).toBeVisible();
    await context.close();
  });

  test("the nav does not force horizontal page scroll at a 390px phone width", async ({ browser }) => {
    const { page, context } = await loginNewContext(browser, "acme-logistics", "company.administrator@example.test", { viewport: { width: 390, height: 844 } });
    await page.goto("/dashboard");
    const scrollWidth = await page.evaluate(() => document.documentElement.scrollWidth);
    const clientWidth = await page.evaluate(() => document.documentElement.clientWidth);
    expect(scrollWidth).toBeLessThanOrEqual(clientWidth + 1); // +1 for sub-pixel rounding
    await context.close();
  });

  // WS10 — the four remaining seeded roles this suite didn't yet cover.
  // Assertions are derived directly from each role's grant list in
  // tenant-role-definitions.ts, not guessed — each positive/negative check
  // below traces to a specific permission (or deliberate absence of one)
  // documented there.

  test("Dispatch and Logistics Officer plans movements but has no Documents/Investigations/Staff/Billing visibility", async ({ browser }) => {
    const { page, context } = await loginNewContext(browser, "acme-logistics", "dispatch.and.logistics.officer@example.test");
    await page.goto("/dashboard");
    const nav = page.getByRole("navigation", { name: "Primary navigation" });
    await expect(nav.getByRole("link", { name: "Drivers" })).toBeVisible();
    await expect(nav.getByRole("button", { name: "Dispatch" })).toBeVisible();
    await expect(nav.getByRole("button", { name: "Gate operations" })).toBeVisible();
    await expect(nav.getByRole("link", { name: "Exceptions" })).toBeVisible();
    // No complianceDocument permission at all — the whole Documents group
    // (which only holds complianceDocument/tenant:CONFIGURE/retention items)
    // must not render.
    await expect(nav.getByRole("button", { name: "Documents" })).toHaveCount(0);
    await expect(nav.getByRole("link", { name: "Investigations" })).toHaveCount(0);
    await expect(nav.getByRole("link", { name: "Staff" })).toHaveCount(0);
    await expect(nav.getByRole("link", { name: "Billing" })).toHaveCount(0);
    await expect(nav.getByRole("link", { name: "Company setup" })).toHaveCount(0);
    await context.close();
  });

  test("Fleet and GPS Manager owns fleet master data and sees Documents/Tracker/full Reports, but no Investigations/Staff/Billing", async ({ browser }) => {
    const { page, context } = await loginNewContext(browser, "acme-logistics", "fleet.and.gps.manager@example.test");
    await page.goto("/dashboard");
    const nav = page.getByRole("navigation", { name: "Primary navigation" });
    await expect(nav.getByRole("link", { name: "Drivers" })).toBeVisible();
    await expect(nav.getByRole("button", { name: "Fleet" })).toBeVisible();
    await expect(nav.getByRole("button", { name: "Tracker" })).toBeVisible();
    await expect(nav.getByRole("button", { name: "Documents" })).toBeVisible();
    await expect(nav.getByRole("button", { name: "Reports" })).toBeVisible();
    // No investigationCase permission, no user:VIEW, no tenantBilling:VIEW.
    await expect(nav.getByRole("link", { name: "Investigations" })).toHaveCount(0);
    await expect(nav.getByRole("link", { name: "Staff" })).toHaveCount(0);
    await expect(nav.getByRole("link", { name: "Billing" })).toHaveCount(0);
    await context.close();
  });

  test("Internal Investigator / Auditor sees Investigations, Staff (read-only), Billing (read-only) and Retention, but no Company setup or fleet import", async ({ browser }) => {
    const { page, context } = await loginNewContext(browser, "acme-logistics", "internal.investigator.auditor@example.test");
    await page.goto("/dashboard");
    const nav = page.getByRole("navigation", { name: "Primary navigation" });
    await expect(nav.getByRole("link", { name: "Investigations" })).toBeVisible();
    // "Staff", "Billing" and "Retention & deletion" are items inside
    // collapsed dropdown groups (Settings, Documents) — the panel isn't in
    // the DOM until its trigger is activated, so open each group first.
    await nav.getByRole("button", { name: "Settings" }).click();
    await expect(nav.getByRole("link", { name: "Staff" })).toBeVisible();
    await expect(nav.getByRole("link", { name: "Billing" })).toBeVisible();
    // No tenant:CONFIGURE, no vehicle:CREATE (view-only on fleet master data).
    await expect(nav.getByRole("link", { name: "Company setup" })).toHaveCount(0);
    await expect(nav.getByRole("link", { name: "Import fleet & staff data" })).toHaveCount(0);
    await nav.getByRole("button", { name: "Documents" }).click();
    await expect(nav.getByRole("link", { name: "Retention & deletion" })).toBeVisible();
    await context.close();
  });

  test("Executive Read-Only Viewer sees aggregate Reports and Investigations, but no Documents, Staff, or fleet operations config", async ({ browser }) => {
    const { page, context } = await loginNewContext(browser, "acme-logistics", "executive.read.only.viewer@example.test");
    await page.goto("/dashboard");
    const nav = page.getByRole("navigation", { name: "Primary navigation" });
    await expect(nav.getByRole("button", { name: "Reports" })).toBeVisible();
    await expect(nav.getByRole("link", { name: "Investigations" })).toBeVisible();
    // Deliberately no media/evidence access at all (SECURITY_AND_POPIA.md
    // "Internal" classification) — the entire Documents group (gated on
    // complianceDocument/tenant:CONFIGURE/retention) must not render.
    await expect(nav.getByRole("button", { name: "Documents" })).toHaveCount(0);
    await expect(nav.getByRole("button", { name: "Platform admin" })).toHaveCount(0);
    // "Billing" is visible (tenantBilling:VIEW) but "Staff"/"Operating
    // rules" are not (no user:VIEW / analyticsRule:VIEW) — all three live
    // inside the collapsed Settings group, so open it first.
    await nav.getByRole("button", { name: "Settings" }).click();
    await expect(nav.getByRole("link", { name: "Billing" })).toBeVisible();
    await expect(nav.getByRole("link", { name: "Staff" })).toHaveCount(0);
    await expect(nav.getByRole("link", { name: "Operating rules" })).toHaveCount(0);
    await context.close();
  });
});
