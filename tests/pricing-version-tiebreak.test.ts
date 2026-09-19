import { describe, it, expect } from "vitest";
import { prisma } from "@/lib/db/prisma";
import { getCurrentPlatformPricing } from "@/lib/repositories/platform-billing-repository";
import { getEffectivePricingForTenant } from "@/lib/repositories/tenant-billing-repository";
import { createTenant } from "./helpers/fixtures";

/**
 * Two pricing rows can legitimately share one effective date — a same-day correction, or two
 * administrators scheduling the same date. PlatformPricingVersion and TenantPricingAgreement
 * are both append-only ledgers with a caller-supplied effectiveFrom, so this is reachable in
 * production, not only in tests.
 *
 * Ordering by effectiveFrom alone left the winner to the database's row order, which made the
 * amount a customer is charged non-deterministic for identical inputs. These tests pin the
 * tie-break: latest effectiveFrom wins, and among equals the most recently created wins.
 *
 * Found on 2026-09-19 when tests/billable-vehicle-repository.test.ts resolved 12900 from a
 * ledger whose newest row for that date said 19900.
 */
describe("pricing resolution is deterministic when effective dates tie", () => {
  const effectiveFrom = new Date("2026-04-01T00:00:00.000Z");
  const at = new Date("2026-04-15T00:00:00.000Z");

  it("takes the most recently created platform version among equal effective dates", async () => {
    // Deliberately created oldest-first, with the losing value created first.
    const older = await prisma.platformPricingVersion.create({
      data: {
        baseFeeMinorUnits: 399_900,
        perVehicleFeeMinorUnits: 11_111,
        includedUsers: 5,
        perUserFeeMinorUnits: 7_900,
        currency: "ZAR",
        effectiveFrom,
        createdAt: new Date("2026-03-01T00:00:00.000Z"),
      },
    });
    const newer = await prisma.platformPricingVersion.create({
      data: {
        baseFeeMinorUnits: 399_900,
        perVehicleFeeMinorUnits: 22_222,
        includedUsers: 5,
        perUserFeeMinorUnits: 9_900,
        currency: "ZAR",
        effectiveFrom,
        createdAt: new Date("2026-03-02T00:00:00.000Z"),
      },
    });

    try {
      const resolved = await getCurrentPlatformPricing(at);
      expect(resolved.perVehicleFeeMinorUnits).toBe(22_222);
      expect(resolved.perUserFeeMinorUnits).toBe(9_900);
    } finally {
      await prisma.platformPricingVersion.deleteMany({ where: { id: { in: [older.id, newer.id] } } });
    }
  });

  it("takes the most recently created tenant agreement among equal effective dates", async () => {
    const tenant = await createTenant();
    await prisma.tenantPricingAgreement.create({
      data: {
        tenantId: tenant.id,
        baseFeeMinorUnits: 100_000,
        perVehicleFeeMinorUnits: 11_111,
        includedUsers: 5,
        perUserFeeMinorUnits: 7_900,
        currency: "ZAR",
        effectiveFrom,
        createdAt: new Date("2026-03-01T00:00:00.000Z"),
      },
    });
    await prisma.tenantPricingAgreement.create({
      data: {
        tenantId: tenant.id,
        baseFeeMinorUnits: 200_000,
        perVehicleFeeMinorUnits: 22_222,
        includedUsers: 5,
        perUserFeeMinorUnits: 9_900,
        currency: "ZAR",
        effectiveFrom,
        createdAt: new Date("2026-03-02T00:00:00.000Z"),
      },
    });

    const resolved = await getEffectivePricingForTenant(tenant.id, at);
    expect(resolved.perVehicleFeeMinorUnits).toBe(22_222);
    expect(resolved.baseFeeMinorUnits).toBe(200_000);
  });

  it("still prefers a later effective date over a more recently created earlier one", async () => {
    const earlierDateCreatedLater = await prisma.platformPricingVersion.create({
      data: {
        baseFeeMinorUnits: 399_900,
        perVehicleFeeMinorUnits: 33_333,
        includedUsers: 5,
        perUserFeeMinorUnits: 9_900,
        currency: "ZAR",
        effectiveFrom: new Date("2026-04-02T00:00:00.000Z"),
        createdAt: new Date("2026-03-01T00:00:00.000Z"),
      },
    });
    const laterDateCreatedEarlier = await prisma.platformPricingVersion.create({
      data: {
        baseFeeMinorUnits: 399_900,
        perVehicleFeeMinorUnits: 44_444,
        includedUsers: 5,
        perUserFeeMinorUnits: 9_900,
        currency: "ZAR",
        effectiveFrom: new Date("2026-04-03T00:00:00.000Z"),
        createdAt: new Date("2026-02-01T00:00:00.000Z"),
      },
    });

    try {
      const resolved = await getCurrentPlatformPricing(at);
      // effectiveFrom is the primary key of the ordering; createdAt only breaks its ties.
      expect(resolved.perVehicleFeeMinorUnits).toBe(44_444);
    } finally {
      await prisma.platformPricingVersion.deleteMany({
        where: { id: { in: [earlierDateCreatedLater.id, laterDateCreatedEarlier.id] } },
      });
    }
  });
});
