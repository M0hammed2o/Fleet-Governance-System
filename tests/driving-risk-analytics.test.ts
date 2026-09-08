import { describe, expect, it } from "vitest";
import { prisma } from "@/lib/db/prisma";
import { calculateAnalyticsForTenant } from "@/lib/repositories/analytics-calculation-repository";
import { createOperationalAnalyticsFixture, makeAnalyticsManagerSession } from "./helpers/analytics-fixtures";

async function telematicsSample(input: {
  tenantId: string;
  vehicleId: string;
  recordedAt: Date;
  speedKmh?: number | null;
  ignitionOn?: boolean | null;
}) {
  return prisma.telematicsEvent.create({
    data: {
      tenantId: input.tenantId,
      vehicleId: input.vehicleId,
      source: "SYNTHETIC",
      speedKmh: input.speedKmh ?? null,
      ignitionOn: input.ignitionOn ?? null,
      recordedAt: input.recordedAt,
    },
  });
}

describe("Phase 5: Driving Risk indicators — built from raw TelematicsEvent samples", () => {
  it("flags repeated speeding once the configured km/h threshold is exceeded on 3+ samples, and never uses accusatory language", async () => {
    const { tenant, user } = await makeAnalyticsManagerSession();
    const now = new Date("2026-09-01T12:00:00Z");
    const fixture = await createOperationalAnalyticsFixture(tenant, user.id, new Date(now.getTime() - 60_000));

    for (let i = 0; i < 3; i += 1) {
      await telematicsSample({ tenantId: tenant.id, vehicleId: fixture.vehicle.id, recordedAt: new Date(now.getTime() - i * 60_000), speedKmh: 135 });
    }

    await calculateAnalyticsForTenant(tenant.id, now);
    const indicators = await prisma.analyticsIndicator.findMany({ where: { tenantId: tenant.id, ruleCode: "SPEEDING" } });
    expect(indicators).toHaveLength(1);
    expect(indicators[0].subjectId).toBe(fixture.vehicle.id);
    expect(indicators[0].occurrenceCount).toBe(3);
    expect(indicators[0].explanation).toMatch(/120 km\/h/);
    expect(`${indicators[0].title} ${indicators[0].explanation}`).not.toMatch(/negligent|reckless|guilty|fraudulent/i);
  });

  it("does not flag speeding below the threshold, and does not flag a single reading (minimum sample not met)", async () => {
    const { tenant, user } = await makeAnalyticsManagerSession();
    const now = new Date("2026-09-01T13:00:00Z");
    const fixture = await createOperationalAnalyticsFixture(tenant, user.id, new Date(now.getTime() - 60_000));

    await telematicsSample({ tenantId: tenant.id, vehicleId: fixture.vehicle.id, recordedAt: new Date(now.getTime() - 60_000), speedKmh: 60 });
    await telematicsSample({ tenantId: tenant.id, vehicleId: fixture.vehicle.id, recordedAt: now, speedKmh: 135 });

    await calculateAnalyticsForTenant(tenant.id, now);
    expect(await prisma.analyticsIndicator.count({ where: { tenantId: tenant.id, ruleCode: "SPEEDING" } })).toBe(0);
  });

  it("flags excessive idling only once the vehicle has repeated (3+) qualifying idle runs, each a continuous ignition-on, near-zero-speed period past the configured minute threshold", async () => {
    const { tenant, user } = await makeAnalyticsManagerSession();
    const now = new Date("2026-09-02T12:00:00Z");
    const fixture = await createOperationalAnalyticsFixture(tenant, user.id, new Date(now.getTime() - 60_000));

    // Three separate 20-minute idle runs (each sampled every 5 minutes, so each
    // exceeds the 15-minute default threshold), spaced hours apart so they are
    // three distinct occurrences, not one continuous run.
    for (let run = 0; run < 3; run += 1) {
      const runEndOffset = run * 3 * 60 * 60_000; // 3 hours apart
      for (let i = 0; i < 5; i += 1) {
        await telematicsSample({
          tenantId: tenant.id,
          vehicleId: fixture.vehicle.id,
          recordedAt: new Date(now.getTime() - runEndOffset - (20 - i * 5) * 60_000),
          speedKmh: 0,
          ignitionOn: true,
        });
      }
    }

    await calculateAnalyticsForTenant(tenant.id, now);
    const indicators = await prisma.analyticsIndicator.findMany({ where: { tenantId: tenant.id, ruleCode: "EXCESSIVE_IDLING" } });
    expect(indicators).toHaveLength(1);
    expect(indicators[0].occurrenceCount).toBe(3);
    const supportingRecords = indicators[0].supportingRecords as Array<{ summary: string }>;
    expect(supportingRecords.every((r) => /20 minutes/.test(r.summary))).toBe(true);
  });

  it("does not treat a sparse, large gap between two idle samples as a continuous idle run", async () => {
    const { tenant, user } = await makeAnalyticsManagerSession();
    const now = new Date("2026-09-02T13:00:00Z");
    const fixture = await createOperationalAnalyticsFixture(tenant, user.id, new Date(now.getTime() - 60_000));

    // Two idle samples 3 hours apart — must NOT be read as 3 hours of continuous idling.
    await telematicsSample({ tenantId: tenant.id, vehicleId: fixture.vehicle.id, recordedAt: new Date(now.getTime() - 3 * 60 * 60_000), speedKmh: 0, ignitionOn: true });
    await telematicsSample({ tenantId: tenant.id, vehicleId: fixture.vehicle.id, recordedAt: now, speedKmh: 0, ignitionOn: true });

    await calculateAnalyticsForTenant(tenant.id, now);
    expect(await prisma.analyticsIndicator.count({ where: { tenantId: tenant.id, ruleCode: "EXCESSIVE_IDLING" } })).toBe(0);
  });

  it("flags repeated driving activity outside the configured operating-hours window", async () => {
    const { tenant, user } = await makeAnalyticsManagerSession();
    // 02:00 UTC = 04:00 in the tenant's default Africa/Johannesburg (UTC+2) timezone, outside the default 06:00-20:00 window.
    const now = new Date("2026-09-03T02:00:00Z");
    const fixture = await createOperationalAnalyticsFixture(tenant, user.id, new Date(now.getTime() - 60_000));

    for (let i = 0; i < 3; i += 1) {
      await telematicsSample({ tenantId: tenant.id, vehicleId: fixture.vehicle.id, recordedAt: new Date(now.getTime() - i * 60_000), speedKmh: 40 });
    }

    await calculateAnalyticsForTenant(tenant.id, now);
    const indicators = await prisma.analyticsIndicator.findMany({ where: { tenantId: tenant.id, ruleCode: "AFTER_HOURS_DRIVING_ACTIVITY" } });
    expect(indicators).toHaveLength(1);
    expect(indicators[0].subjectId).toBe(fixture.vehicle.id);
  });

  it("flags unauthorised movement when a vehicle is tracked in motion with no covering movement authorisation window", async () => {
    const { tenant, user } = await makeAnalyticsManagerSession();
    const now = new Date("2026-09-04T12:00:00Z");
    const fixture = await createOperationalAnalyticsFixture(tenant, user.id, new Date(now.getTime() - 60_000));
    // The fixture's own movement/gateEvent is ENTRY-only, so no EXIT leg exists — no authorised window at all for this vehicle.

    await telematicsSample({ tenantId: tenant.id, vehicleId: fixture.vehicle.id, recordedAt: now, speedKmh: 40 });

    await calculateAnalyticsForTenant(tenant.id, now);
    const indicators = await prisma.analyticsIndicator.findMany({ where: { tenantId: tenant.id, ruleCode: "UNAUTHORISED_MOVEMENT" } });
    expect(indicators).toHaveLength(1);
    const supportingRecords = indicators[0].supportingRecords as Array<{ summary: string }>;
    expect(supportingRecords[0].summary).toMatch(/no in-progress or completed movement authorisation/);
  });

  it("does not flag movement that falls within an authorised EXIT-to-ENTRY movement window", async () => {
    const { tenant, user } = await makeAnalyticsManagerSession();
    const now = new Date("2026-09-05T12:00:00Z");
    const fixture = await createOperationalAnalyticsFixture(tenant, user.id, new Date(now.getTime() - 5 * 60 * 60_000));
    // The fixture pre-creates one ENTRY-direction completed gate event, which would otherwise
    // predate the EXIT leg below and invert the computed authorised window — remove it first.
    await prisma.gateEvent.delete({ where: { id: fixture.gateEvent.id } });

    const exitAt = new Date(now.getTime() - 4 * 60 * 60_000);
    await prisma.gateEvent.create({
      data: {
        tenantId: tenant.id, siteId: fixture.site.id, gateId: fixture.gate.id, direction: "EXIT",
        vehicleId: fixture.vehicle.id, driverId: fixture.driver.id, movementAuthorisationId: fixture.movement.id,
        securityOfficerUserId: user.id, status: "COMPLETED", startedAt: new Date(exitAt.getTime() - 60_000), completedAt: exitAt,
        decision: "CLEARED", decisionByUserId: user.id, decisionAt: exitAt,
      },
    });
    await prisma.movementAuthorisation.update({ where: { id: fixture.movement.id }, data: { status: "IN_PROGRESS" } });

    // Movement sample 2 hours after the EXIT leg, before any return — within the open (IN_PROGRESS) authorised window.
    await telematicsSample({ tenantId: tenant.id, vehicleId: fixture.vehicle.id, recordedAt: new Date(exitAt.getTime() + 2 * 60 * 60_000), speedKmh: 40 });

    await calculateAnalyticsForTenant(tenant.id, now);
    expect(await prisma.analyticsIndicator.count({ where: { tenantId: tenant.id, ruleCode: "UNAUTHORISED_MOVEMENT" } })).toBe(0);
  });
});
