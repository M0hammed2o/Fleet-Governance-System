import { describe, it, expect } from "vitest";
import { prisma } from "@/lib/db/prisma";
import { calculateBillableFees } from "@/lib/billing/money";
import { countBillableUsersForTenant, generateBillableVehicleSnapshot } from "@/lib/repositories/billable-vehicle-repository";
import { generateInvoiceForBillingPeriod } from "@/lib/repositories/invoice-repository";
import { updatePlatformBillingSettings, createPlatformPricingVersion } from "@/lib/repositories/platform-billing-repository";
import { createVehicle, createRole, createUser } from "./helpers/fixtures";
import { makeSession } from "./helpers/billing-session";

describe("Phase 10: calculateBillableFees — user seats", () => {
  it("charges nothing extra when billable users are at or under the included allowance", () => {
    const atLimit = calculateBillableFees({ baseFeeMinorUnits: 399_900, perVehicleFeeMinorUnits: 12_900, vehicleCount: 1, includedUsers: 5, perUserFeeMinorUnits: 7_900, billableUserCount: 5 });
    expect(atLimit.userFeeMinorUnits).toBe(0);

    const underLimit = calculateBillableFees({ baseFeeMinorUnits: 399_900, perVehicleFeeMinorUnits: 12_900, vehicleCount: 1, includedUsers: 5, perUserFeeMinorUnits: 7_900, billableUserCount: 2 });
    expect(underLimit.userFeeMinorUnits).toBe(0);
  });

  it("charges only for users beyond the included allowance", () => {
    const result = calculateBillableFees({ baseFeeMinorUnits: 399_900, perVehicleFeeMinorUnits: 12_900, vehicleCount: 1, includedUsers: 5, perUserFeeMinorUnits: 7_900, billableUserCount: 8 });
    expect(result.userFeeMinorUnits).toBe(3 * 7_900); // 8 - 5 = 3 additional users
    expect(result.subtotalMinorUnits).toBe(399_900 + 12_900 + 3 * 7_900);
  });

  it("defaults to no user fee at all when user fields are omitted — every pre-Phase-10 caller is unaffected", () => {
    const result = calculateBillableFees({ baseFeeMinorUnits: 399_900, perVehicleFeeMinorUnits: 12_900, vehicleCount: 1 });
    expect(result.userFeeMinorUnits).toBe(0);
    expect(result.billableUserCount).toBe(0);
  });
});

describe("Phase 10: countBillableUsersForTenant", () => {
  it("counts only ACTIVE users, excluding SUSPENDED and INVITED", async () => {
    const { tenant } = await makeSession("Owner");
    const role = await createRole(tenant.id);
    const suspended = await createUser({ tenantId: tenant.id, roleId: role.id, email: `${crypto.randomUUID()}@example.test` });
    await prisma.user.update({ where: { id: suspended.id }, data: { status: "SUSPENDED" } });
    const invited = await createUser({ tenantId: tenant.id, roleId: role.id, email: `${crypto.randomUUID()}@example.test` });
    await prisma.user.update({ where: { id: invited.id }, data: { status: "INVITED" } });
    await createUser({ tenantId: tenant.id, roleId: role.id, email: `${crypto.randomUUID()}@example.test` }); // ACTIVE

    const result = await countBillableUsersForTenant(tenant.id);
    // makeSession's own actor is also ACTIVE, so 1 (actor) + 1 (extra active) = 2.
    expect(result.count).toBe(2);
    expect(result.userIds).not.toContain(suspended.id);
    expect(result.userIds).not.toContain(invited.id);
  });
});

describe("Phase 10: end-to-end user-fee invoicing", () => {
  it("adds a USER_FEE line item only once billable users exceed the configured included allowance", async () => {
    const { tenant, session } = await makeSession("Platform Administrator", [["platformBilling", "CONFIGURE"]]);
    await updatePlatformBillingSettings(session, { vatEnabled: false, vatRateBasisPoints: null });
    const reference = new Date(Date.UTC(2027, 5, 1));
    // A PlatformPricingVersion (once any exists — other test files create
    // them too, and they're an intentionally-never-cleaned-up append-only
    // ledger) always takes precedence over PlatformBillingSettings'
    // defaults, so pricing must be pinned via a version dated just before
    // this test's reference month, not via updatePlatformBillingSettings.
    await createPlatformPricingVersion(session, {
      baseFeeMinorUnits: 100_000, perVehicleFeeMinorUnits: 10_000,
      includedUsers: 2, perUserFeeMinorUnits: 5_000,
      effectiveFrom: new Date(reference.getTime() - 24 * 60 * 60 * 1000),
    });
    await createVehicle(tenant.id);
    const role = await createRole(tenant.id);
    // makeSession's actor is 1 ACTIVE user; add 3 more ACTIVE users -> 4 total, 2 billable beyond the included 2.
    await createUser({ tenantId: tenant.id, roleId: role.id, email: `${crypto.randomUUID()}@example.test` });
    await createUser({ tenantId: tenant.id, roleId: role.id, email: `${crypto.randomUUID()}@example.test` });
    await createUser({ tenantId: tenant.id, roleId: role.id, email: `${crypto.randomUUID()}@example.test` });

    const snapshot = await generateBillableVehicleSnapshot(tenant.id, reference, null);
    expect(snapshot.billableUserCount).toBe(4);
    expect(snapshot.includedUsersApplied).toBe(2);

    const invoice = await generateInvoiceForBillingPeriod(snapshot.billingPeriodId, null);
    const userFeeLine = invoice.lineItems.find((li) => li.kind === "USER_FEE");
    expect(userFeeLine).toBeDefined();
    expect(userFeeLine!.quantity).toBe(2);
    expect(userFeeLine!.unitPriceMinorUnits).toBe(5_000);
    expect(userFeeLine!.lineTotalMinorUnits).toBe(10_000);
    expect(invoice.totalMinorUnits).toBe(100_000 + 10_000 + 10_000); // base + 1 vehicle + 2 additional users
  });

  it("omits the USER_FEE line item entirely when billable users are within the included allowance", async () => {
    const { tenant, session } = await makeSession("Platform Administrator", [["platformBilling", "CONFIGURE"]]);
    await updatePlatformBillingSettings(session, { vatEnabled: false, vatRateBasisPoints: null });
    const reference = new Date(Date.UTC(2027, 6, 1));
    await createPlatformPricingVersion(session, {
      baseFeeMinorUnits: 100_000, perVehicleFeeMinorUnits: 10_000,
      includedUsers: 5, perUserFeeMinorUnits: 5_000,
      effectiveFrom: new Date(reference.getTime() - 24 * 60 * 60 * 1000),
    });
    await createVehicle(tenant.id);

    const snapshot = await generateBillableVehicleSnapshot(tenant.id, reference, null);
    const invoice = await generateInvoiceForBillingPeriod(snapshot.billingPeriodId, null);

    expect(invoice.lineItems.some((li) => li.kind === "USER_FEE")).toBe(false);
    expect(invoice.totalMinorUnits).toBe(100_000 + 10_000);
  });
});
