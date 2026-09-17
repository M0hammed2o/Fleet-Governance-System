import { describe, it, expect } from "vitest";
import { prisma } from "@/lib/db/prisma";
import { getFleetStatusSummary } from "@/lib/fleet/fleet-status-summary";
import { createMovement } from "@/lib/repositories/movement-repository";
import { createTenant, createRole, createUser, createSite, createDriver, createVehicle } from "./helpers/fixtures";

/**
 * The owner's four numbers and one percentage. Each test pins one of the definitions stated in
 * FLEET_STATUS_DEFINITIONS, because those definitions are shown to the owner on the dashboard
 * and in the Owner app — if the code drifts from them, the screen is lying.
 */
async function baseSetup() {
  const tenant = await createTenant();
  const role = await createRole(tenant.id);
  const user = await createUser({ tenantId: tenant.id, roleId: role.id, email: `${crypto.randomUUID()}@example.test` });
  const site = await createSite(tenant.id);
  const driver = await createDriver(tenant.id);
  return { tenant, user, site, driver };
}

async function sendOut(
  setup: Awaited<ReturnType<typeof baseSetup>>,
  vehicleId: string,
  expectedReturnAt: Date | null,
) {
  const movement = await createMovement({
    tenantId: setup.tenant.id,
    siteId: setup.site.id,
    vehicleId,
    driverId: setup.driver.id,
    movementType: "DELIVERY",
    requesterUserId: setup.user.id,
    expectedReturnAt,
  });
  return prisma.movementAuthorisation.update({ where: { id: movement.id }, data: { status: "IN_PROGRESS" } });
}

const now = new Date("2026-09-17T12:00:00.000Z");

describe("fleet status summary", () => {
  it("splits the fleet into out and on site, with available a subset of on site", async () => {
    const setup = await baseSetup();
    const outVehicle = await createVehicle(setup.tenant.id);
    await createVehicle(setup.tenant.id); // on site, operational
    await createVehicle(setup.tenant.id, { operationalStatus: "WORKSHOP_LOCKOUT" });
    await sendOut(setup, outVehicle.id, null);

    const summary = await getFleetStatusSummary(setup.tenant.id, now);

    expect(summary.fleetSize).toBe(3);
    expect(summary.out).toBe(1);
    // On site includes the workshop vehicle — it is on the premises, just not dispatchable.
    expect(summary.onSite).toBe(2);
    expect(summary.available).toBe(1);
    expect(summary.out + summary.onSite).toBe(summary.fleetSize);
  });

  it("does not count an out vehicle as available even when it is operational", async () => {
    const setup = await baseSetup();
    const vehicle = await createVehicle(setup.tenant.id);
    await sendOut(setup, vehicle.id, null);

    const summary = await getFleetStatusSummary(setup.tenant.id, now);
    expect(summary.available).toBe(0);
  });

  it("counts overdue as a subset of out, using the tenant's grace period", async () => {
    const setup = await baseSetup();
    const late = await createVehicle(setup.tenant.id);
    const onTime = await createVehicle(setup.tenant.id);
    await sendOut(setup, late.id, new Date("2026-09-17T10:00:00.000Z"));
    await sendOut(setup, onTime.id, new Date("2026-09-17T18:00:00.000Z"));

    const zeroGrace = await getFleetStatusSummary(setup.tenant.id, now);
    expect(zeroGrace.out).toBe(2);
    expect(zeroGrace.overdue).toBe(1);
    expect(zeroGrace.lateReturnToleranceMinutes).toBe(0);

    await prisma.tenantGovernanceSetting.create({
      data: {
        tenantId: setup.tenant.id,
        key: "LATE_RETURN_TOLERANCE_MINUTES",
        numericValue: 240,
        isDefault: false,
      },
    });
    const withGrace = await getFleetStatusSummary(setup.tenant.id, now);
    expect(withGrace.overdue).toBe(0);
    expect(withGrace.out).toBe(2);
  });

  it("counts a vehicle out once however many movements it has", async () => {
    const setup = await baseSetup();
    const vehicle = await createVehicle(setup.tenant.id);
    await sendOut(setup, vehicle.id, new Date("2026-09-17T09:00:00.000Z"));
    await sendOut(setup, vehicle.id, new Date("2026-09-17T10:00:00.000Z"));

    const summary = await getFleetStatusSummary(setup.tenant.id, now);
    expect(summary.out).toBe(1);
    expect(summary.overdue).toBe(1);
    expect(summary.onSite).toBe(0);
  });

  it("ignores archived vehicles entirely", async () => {
    const setup = await baseSetup();
    const archived = await createVehicle(setup.tenant.id);
    await sendOut(setup, archived.id, new Date("2026-09-17T09:00:00.000Z"));
    await prisma.vehicle.update({ where: { id: archived.id }, data: { archivedAt: now } });

    const summary = await getFleetStatusSummary(setup.tenant.id, now);
    expect(summary.fleetSize).toBe(0);
    expect(summary.out).toBe(0);
    expect(summary.overdue).toBe(0);
  });

  it("reports compliance as the share of vehicles with no expired document", async () => {
    const setup = await baseSetup();
    const expiredVehicle = await createVehicle(setup.tenant.id);
    const validVehicle = await createVehicle(setup.tenant.id);
    const noDocuments = await createVehicle(setup.tenant.id);
    const validVehicleFourth = await createVehicle(setup.tenant.id);

    await prisma.complianceDocument.createMany({
      data: [
        {
          tenantId: setup.tenant.id,
          ownerType: "VEHICLE",
          vehicleId: expiredVehicle.id,
          documentType: "VEHICLE_LICENCE",
          expiryDate: new Date("2026-08-01T00:00:00.000Z"),
        },
        {
          tenantId: setup.tenant.id,
          ownerType: "VEHICLE",
          vehicleId: validVehicle.id,
          documentType: "VEHICLE_LICENCE",
          expiryDate: new Date("2027-01-01T00:00:00.000Z"),
        },
        {
          tenantId: setup.tenant.id,
          ownerType: "VEHICLE",
          vehicleId: validVehicleFourth.id,
          documentType: "VEHICLE_LICENCE",
          expiryDate: new Date("2027-01-01T00:00:00.000Z"),
        },
      ],
    });

    const summary = await getFleetStatusSummary(setup.tenant.id, now);

    // 3 of 4 vehicles have no expired document. The one with nothing loaded is not counted
    // against the tenant, but is reported so the percentage cannot be misread.
    expect(summary.compliance.percentage).toBe(75);
    expect(summary.compliance.vehiclesWithExpiredDocuments).toBe(1);
    expect(summary.compliance.vehiclesWithoutDocuments).toBe(1);
    expect(noDocuments.id).toBeTruthy();
  });

  it("reports unknown, not 100%, for an empty fleet", async () => {
    const setup = await baseSetup();
    const summary = await getFleetStatusSummary(setup.tenant.id, now);
    expect(summary.compliance.percentage).toBeNull();
  });

  it("never counts another company's vehicles, movements or documents", async () => {
    const setupA = await baseSetup();
    const setupB = await baseSetup();
    const vehicleA = await createVehicle(setupA.tenant.id);
    await sendOut(setupA, vehicleA.id, new Date("2026-09-17T09:00:00.000Z"));
    await prisma.complianceDocument.create({
      data: {
        tenantId: setupA.tenant.id,
        ownerType: "VEHICLE",
        vehicleId: vehicleA.id,
        documentType: "VEHICLE_LICENCE",
        expiryDate: new Date("2026-08-01T00:00:00.000Z"),
      },
    });

    const summaryB = await getFleetStatusSummary(setupB.tenant.id, now);
    expect(summaryB).toMatchObject({
      fleetSize: 0,
      out: 0,
      onSite: 0,
      available: 0,
      overdue: 0,
    });
    expect(summaryB.compliance.vehiclesWithExpiredDocuments).toBe(0);
  });
});
