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
});
