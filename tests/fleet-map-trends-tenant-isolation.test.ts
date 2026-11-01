import { describe, it, expect } from "vitest";
import { prisma } from "@/lib/db/prisma";
import { getFleetMapState, getTripTrack, getVehicleTripHistory } from "@/lib/repositories/fleet-map-experience-repository";
import { getFleetTrends } from "@/lib/repositories/fleet-trends-repository";
import { createMovement } from "@/lib/repositories/movement-repository";
import { createTenant, createRole, createUser, createSite, createDriver, createVehicle } from "./helpers/fixtures";

async function tenantWithPosition(label: string) {
  const tenant = await createTenant(label);
  const role = await createRole(tenant.id);
  const user = await createUser({ tenantId: tenant.id, roleId: role.id, email: `${crypto.randomUUID()}@example.test` });
  const site = await createSite(tenant.id);
  const driver = await createDriver(tenant.id);
  const vehicle = await createVehicle(tenant.id);
  const movement = await createMovement({ tenantId: tenant.id, siteId: site.id, vehicleId: vehicle.id, driverId: driver.id, movementType: "DELIVERY", requesterUserId: user.id });
  await prisma.telematicsEvent.create({
    data: { tenantId: tenant.id, vehicleId: vehicle.id, source: "SYNTHETIC", latitude: -29.86, longitude: 31.03, recordedAt: new Date(), isSynthetic: true, providerReference: movement.id },
  });
  return { tenant, vehicle, movement };
}

describe("Fleet Map and trends are tenant-scoped", () => {
  it("map state lists only the caller's vehicles and flags synthetic positions as simulation", async () => {
    const a = await tenantWithPosition("Map A");
    const b = await tenantWithPosition("Map B");
    const state = await getFleetMapState(a.tenant.id);
    expect(state.vehicles.map((v) => v.id)).toEqual([a.vehicle.id]);
    expect(state.vehicles.some((v) => v.id === b.vehicle.id)).toBe(false);
    expect(state.simulation).toBe(true);
    expect(state.vehicles[0].position?.synthetic).toBe(true);
  });

  it("trip history and track refuse another tenant's vehicle or trip", async () => {
    const a = await tenantWithPosition("Map A2");
    const b = await tenantWithPosition("Map B2");
    const range = [new Date(Date.now() - 86_400_000), new Date(Date.now() + 86_400_000)] as const;
    expect(await getVehicleTripHistory(a.tenant.id, b.vehicle.id, ...range)).toBeNull();
    expect(await getTripTrack(a.tenant.id, b.movement.id)).toBeNull();
    expect(await getVehicleTripHistory(a.tenant.id, a.vehicle.id, ...range)).toEqual([]);
  });

  it("trends count only the caller's fleet", async () => {
    const a = await tenantWithPosition("Trend A");
    await tenantWithPosition("Trend B");
    const trends = await getFleetTrends(a.tenant.id);
    expect(trends.fleetSize).toBe(1);
    expect(trends.months).toHaveLength(12);
    expect(trends.totals.trips).toBe(0);
  });
});
