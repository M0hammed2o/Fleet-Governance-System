import { describe, expect, it } from "vitest";
import { prisma } from "@/lib/db/prisma";
import { calculateRatingsForTenant } from "@/lib/repositories/driver-rating-repository";
import { createTenant, createRole, createUser, createSite, createGate, createDriver, createVehicle } from "./helpers/fixtures";

/**
 * Regression coverage for calculateRatingsForTenant()'s per-driver signal
 * grouping. Rewritten (design-system Phase 2 dashboard-performance pass) from
 * O(drivers × rows) repeated .filter() calls to a single O(rows) grouping
 * pass per signal type — this test exists to catch exactly the class of bug
 * that refactor could introduce: a signal leaking onto the wrong driver, or
 * a discrepancy where the same driver drove both legs being double-counted
 * instead of counted once.
 */

async function movementFor(tenantId: string, siteId: string, vehicleId: string, driverId: string, requesterUserId: string) {
  return prisma.movementAuthorisation.create({
    data: {
      tenantId, siteId, vehicleId, driverId, requesterUserId,
      referenceCode: `RATE-${crypto.randomUUID()}`,
      movementType: "DELIVERY",
      status: "COMPLETED",
      purpose: "Driver rating repository test",
    },
  });
}

describe("calculateRatingsForTenant — per-driver signal isolation", () => {
  it("attributes exceptions, denied gate events and discrepancies to the correct driver only", async () => {
    const tenant = await createTenant();
    const site = await createSite(tenant.id);
    const gate = await createGate(tenant.id, site.id);
    const vehicle = await createVehicle(tenant.id);
    const driverA = await createDriver(tenant.id, { name: "Rating Test Driver A" });
    const driverB = await createDriver(tenant.id, { name: "Rating Test Driver B" });
    const driverC = await createDriver(tenant.id, { name: "Rating Test Driver C — clean" });

    // A user record is required as raisedByUserId/requesterUserId/securityOfficerUserId.
    const role = await createRole(tenant.id);
    const user = await createUser({ tenantId: tenant.id, roleId: role.id, email: `${crypto.randomUUID()}@example.test` });

    // Driver A: one CRITICAL exception, via a gate event that also has a
    // DENIED decision.
    const movementDeniedA = await movementFor(tenant.id, site.id, vehicle.id, driverA.id, user.id);
    const gateEventA = await prisma.gateEvent.create({
      data: { tenantId: tenant.id, siteId: site.id, gateId: gate.id, vehicleId: vehicle.id, driverId: driverA.id, direction: "EXIT", status: "COMPLETED", decision: "DENIED", movementAuthorisationId: movementDeniedA.id, securityOfficerUserId: user.id },
    });
    await prisma.exception.create({ data: { tenantId: tenant.id, gateEventId: gateEventA.id, severity: "CRITICAL", violationType: "UNAUTHORISED_MOVEMENT", description: "Driver A critical exception.", raisedByUserId: user.id } });

    // Driver B: one HIGH exception, via a different gate event — must never
    // pick up driver A's critical exception or denied decision.
    const movementForB = await movementFor(tenant.id, site.id, vehicle.id, driverB.id, user.id);
    const gateEventB = await prisma.gateEvent.create({
      data: { tenantId: tenant.id, siteId: site.id, gateId: gate.id, vehicleId: vehicle.id, driverId: driverB.id, direction: "EXIT", status: "COMPLETED", movementAuthorisationId: movementForB.id, securityOfficerUserId: user.id },
    });
    await prisma.exception.create({ data: { tenantId: tenant.id, gateEventId: gateEventB.id, severity: "HIGH", violationType: "UNAUTHORISED_MOVEMENT", description: "Driver B high exception.", raisedByUserId: user.id } });

    // Discrepancy #1: driver A on both legs (departure and return) — must
    // count once for A, not twice.
    const movementA = await movementFor(tenant.id, site.id, vehicle.id, driverA.id, user.id);
    const departureA = await prisma.gateEvent.create({ data: { tenantId: tenant.id, siteId: site.id, gateId: gate.id, vehicleId: vehicle.id, driverId: driverA.id, direction: "EXIT", status: "COMPLETED", movementAuthorisationId: movementA.id, securityOfficerUserId: user.id, completedAt: new Date(Date.now() - 3_600_000) } });
    const returnA = await prisma.gateEvent.create({ data: { tenantId: tenant.id, siteId: site.id, gateId: gate.id, vehicleId: vehicle.id, driverId: driverA.id, direction: "ENTRY", status: "COMPLETED", movementAuthorisationId: movementA.id, securityOfficerUserId: user.id, completedAt: new Date() } });
    const reconciliationA = await prisma.reconciliation.create({ data: { tenantId: tenant.id, movementAuthorisationId: movementA.id, departureGateEventId: departureA.id, returnGateEventId: returnA.id } });
    await prisma.reconciliationDiscrepancy.create({ data: { tenantId: tenant.id, reconciliationId: reconciliationA.id, category: "ODOMETER", severity: "MEDIUM", status: "OPEN", description: "Same-driver both-legs discrepancy." } });

    // Discrepancy #2: driver A departed, driver B returned — must count for
    // both A and B (one each), not just one of them.
    const movementAB = await movementFor(tenant.id, site.id, vehicle.id, driverA.id, user.id);
    const departureAB = await prisma.gateEvent.create({ data: { tenantId: tenant.id, siteId: site.id, gateId: gate.id, vehicleId: vehicle.id, driverId: driverA.id, direction: "EXIT", status: "COMPLETED", movementAuthorisationId: movementAB.id, securityOfficerUserId: user.id, completedAt: new Date(Date.now() - 3_600_000) } });
    const returnAB = await prisma.gateEvent.create({ data: { tenantId: tenant.id, siteId: site.id, gateId: gate.id, vehicleId: vehicle.id, driverId: driverB.id, direction: "ENTRY", status: "COMPLETED", movementAuthorisationId: movementAB.id, securityOfficerUserId: user.id, completedAt: new Date() } });
    const reconciliationAB = await prisma.reconciliation.create({ data: { tenantId: tenant.id, movementAuthorisationId: movementAB.id, departureGateEventId: departureAB.id, returnGateEventId: returnAB.id } });
    await prisma.reconciliationDiscrepancy.create({ data: { tenantId: tenant.id, reconciliationId: reconciliationAB.id, category: "FUEL", severity: "MEDIUM", status: "OPEN", description: "Cross-driver discrepancy." } });

    const ratings = await calculateRatingsForTenant(tenant.id);
    const byId = new Map(ratings.map((entry) => [entry.driver.id, entry]));
    const codesFor = (driverId: string) => byId.get(driverId)!.rating.factors.map((f) => f.code);
    const labelFor = (driverId: string, code: string) => byId.get(driverId)!.rating.factors.find((f) => f.code === code)?.label;

    // Driver A: the critical exception, denied gate event, and TWO
    // discrepancies (one deduped from the same-driver leg, one shared with B).
    expect(codesFor(driverA.id)).toContain("CRITICAL_EXCEPTIONS");
    expect(codesFor(driverA.id)).not.toContain("HIGH_EXCEPTIONS");
    expect(codesFor(driverA.id)).toContain("DENIED_GATE_EVENTS");
    expect(labelFor(driverA.id, "OPEN_DISCREPANCIES")).toMatch(/^2 /);

    // Driver B: only its own high exception and the one shared discrepancy —
    // never A's critical exception, denied decision, or the same-driver-only discrepancy.
    expect(codesFor(driverB.id)).toContain("HIGH_EXCEPTIONS");
    expect(codesFor(driverB.id)).not.toContain("CRITICAL_EXCEPTIONS");
    expect(codesFor(driverB.id)).not.toContain("DENIED_GATE_EVENTS");
    expect(labelFor(driverB.id, "OPEN_DISCREPANCIES")).toMatch(/^1 /);

    // Driver C: no gate activity at all — must show none of these attention factors.
    expect(codesFor(driverC.id)).not.toContain("CRITICAL_EXCEPTIONS");
    expect(codesFor(driverC.id)).not.toContain("HIGH_EXCEPTIONS");
    expect(codesFor(driverC.id)).not.toContain("DENIED_GATE_EVENTS");
    expect(codesFor(driverC.id)).not.toContain("OPEN_DISCREPANCIES");
  });
});

describe("calculateRatingsForTenant — performance tripwire", () => {
  it("stays fast as driver/exception count grows (guards against reintroducing O(drivers x rows) filtering)", async () => {
    const tenant = await createTenant();
    const site = await createSite(tenant.id);
    const gate = await createGate(tenant.id, site.id);
    const vehicle = await createVehicle(tenant.id);
    const role = await createRole(tenant.id);
    const user = await createUser({ tenantId: tenant.id, roleId: role.id, email: `${crypto.randomUUID()}@example.test` });
    // One shared movement authorisation backs every synthetic gate event
    // below — its own driver is irrelevant to the assertion, this just
    // avoids the cost of one movement per driver for a scenario that only
    // needs realistic row *counts*, not realistic movement/reconciliation
    // chains (the isolation test above already covers discrepancy dedup).
    const sharedMovement = await movementFor(tenant.id, site.id, vehicle.id, (await createDriver(tenant.id)).id, user.id);

    const DRIVER_COUNT = 60;
    const drivers = await Promise.all(Array.from({ length: DRIVER_COUNT }, () => createDriver(tenant.id)));
    for (const driver of drivers) {
      const gateEvent = await prisma.gateEvent.create({
        data: { tenantId: tenant.id, siteId: site.id, gateId: gate.id, vehicleId: vehicle.id, driverId: driver.id, direction: "EXIT", status: "COMPLETED", movementAuthorisationId: sharedMovement.id, securityOfficerUserId: user.id },
      });
      await prisma.exception.create({ data: { tenantId: tenant.id, gateEventId: gateEvent.id, severity: "HIGH", violationType: "UNAUTHORISED_MOVEMENT", description: "Perf tripwire exception.", raisedByUserId: user.id } });
    }

    const startedAt = Date.now();
    const ratings = await calculateRatingsForTenant(tenant.id);
    const elapsedMs = Date.now() - startedAt;

    expect(ratings.length).toBeGreaterThanOrEqual(DRIVER_COUNT);
    expect(ratings.filter((r) => r.rating.factors.some((f) => f.code === "HIGH_EXCEPTIONS")).length).toBe(DRIVER_COUNT);
    // Deliberately generous, not an SLA: this machine's absolute timings are
    // not trustworthy (see project memory on shared-machine contention) — the
    // point is to catch an accidental return to O(drivers x rows) repeated
    // .filter() calls, which would make this scale quadratically, not to
    // enforce a tight budget. On a quiet machine this runs in well under a
    // second for 60 drivers.
    expect(elapsedMs).toBeLessThan(20_000);
  }, 120_000);
});
