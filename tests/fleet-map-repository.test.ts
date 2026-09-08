import { describe, it, expect } from "vitest";
import { prisma } from "@/lib/db/prisma";
import { getFleetMapSnapshot } from "@/lib/repositories/fleet-map-repository";
import { createTenant, createDriver, createVehicle, createSite, createRole, createUser } from "./helpers/fixtures";

async function sample(tenantId: string, vehicleId: string, recordedAt: Date, overrides: Partial<{ latitude: number; longitude: number; speedKmh: number | null; ignitionOn: boolean | null }> = {}) {
  return prisma.telematicsEvent.create({
    data: {
      tenantId,
      vehicleId,
      source: "SYNTHETIC",
      recordedAt,
      latitude: overrides.latitude ?? null,
      longitude: overrides.longitude ?? null,
      speedKmh: overrides.speedKmh ?? null,
      ignitionOn: overrides.ignitionOn ?? null,
    },
  });
}

describe("Phase 7: getFleetMapSnapshot", () => {
  it("returns position/speed/ignition from the latest sample, and null position for a vehicle with no telematics data at all", async () => {
    const tenant = await createTenant();
    const trackedVehicle = await createVehicle(tenant.id);
    const untrackedVehicle = await createVehicle(tenant.id);
    const now = new Date("2026-06-01T12:00:00Z");

    await sample(tenant.id, trackedVehicle.id, new Date(now.getTime() - 60_000), { latitude: -26.1, longitude: 28.0, speedKmh: 20, ignitionOn: true });
    await sample(tenant.id, trackedVehicle.id, now, { latitude: -26.2, longitude: 28.1, speedKmh: 45, ignitionOn: true });

    const snapshot = await getFleetMapSnapshot(tenant.id, now);
    const tracked = snapshot.find((v) => v.vehicleId === trackedVehicle.id)!;
    const untracked = snapshot.find((v) => v.vehicleId === untrackedVehicle.id)!;

    expect(tracked.position).toEqual({ latitude: -26.2, longitude: 28.1 });
    expect(tracked.speedKmh).toBe(45);
    expect(tracked.ignitionOn).toBe(true);
    expect(tracked.trackerHealth).toBe("FRESH");

    expect(untracked.position).toBeNull();
    expect(untracked.trackerHealth).toBe("UNAVAILABLE");
    expect(untracked.stopDurationMinutes).toBe(0);
  });

  it("reports the active movement's driver distinctly from the vehicle's default assigned driver", async () => {
    const tenant = await createTenant();
    const site = await createSite(tenant.id);
    const assignedDriver = await createDriver(tenant.id, { name: "Assigned Driver" });
    const activeDriver = await createDriver(tenant.id, { name: "Active Driver" });
    const vehicle = await createVehicle(tenant.id);
    await prisma.vehicle.update({ where: { id: vehicle.id }, data: { assignedDriverId: assignedDriver.id } });
    const role = await createRole(tenant.id);
    const requesterUser = await createUser({ tenantId: tenant.id, roleId: role.id, email: `${crypto.randomUUID()}@example.test` });

    await prisma.movementAuthorisation.create({
      data: {
        tenantId: tenant.id, siteId: site.id, vehicleId: vehicle.id, driverId: activeDriver.id,
        movementType: "DELIVERY", referenceCode: `MAP-${crypto.randomUUID()}`, requesterUserId: requesterUser.id, status: "IN_PROGRESS",
      },
    });

    const snapshot = await getFleetMapSnapshot(tenant.id, new Date());
    const entry = snapshot.find((v) => v.vehicleId === vehicle.id)!;
    expect(entry.assignedDriver?.name).toBe("Assigned Driver");
    expect(entry.activeMovement?.driver?.name).toBe("Active Driver");
    expect(entry.activeMovement?.movementType).toBe("DELIVERY");
  });

  it("computes stop duration using the same dwell-run logic as the live policy check, bounded to recent samples", async () => {
    const tenant = await createTenant();
    const vehicle = await createVehicle(tenant.id);
    const now = new Date("2026-06-02T12:00:00Z");

    await sample(tenant.id, vehicle.id, new Date(now.getTime() - 20 * 60_000), { latitude: -26.1, longitude: 28.0, speedKmh: 0, ignitionOn: true });
    await sample(tenant.id, vehicle.id, new Date(now.getTime() - 10 * 60_000), { latitude: -26.1, longitude: 28.0, speedKmh: 0, ignitionOn: true });
    await sample(tenant.id, vehicle.id, now, { latitude: -26.1, longitude: 28.0, speedKmh: 0, ignitionOn: true });

    const snapshot = await getFleetMapSnapshot(tenant.id, now);
    const entry = snapshot.find((v) => v.vehicleId === vehicle.id)!;
    expect(entry.stopDurationMinutes).toBe(20);
  });

  it("never includes an archived vehicle", async () => {
    const tenant = await createTenant();
    const vehicle = await createVehicle(tenant.id);
    await prisma.vehicle.update({ where: { id: vehicle.id }, data: { archivedAt: new Date() } });

    const snapshot = await getFleetMapSnapshot(tenant.id, new Date());
    expect(snapshot.find((v) => v.vehicleId === vehicle.id)).toBeUndefined();
  });
});
