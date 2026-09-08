import { describe, it, expect } from "vitest";
import { prisma } from "@/lib/db/prisma";
import { evaluateVehiclePolicyCompliance } from "@/lib/repositories/telematics-repository";
import { computeCurrentStopDwellMinutes, isIgnitionOffTransition } from "@/lib/telematics/stop-detection";
import { createTenant, createRole, createUser, createDriver, createVehicle, createSite } from "./helpers/fixtures";

async function makeActor(tenantId: string) {
  const role = await createRole(tenantId);
  return createUser({ tenantId, roleId: role.id, email: `${crypto.randomUUID()}@example.test` });
}

async function sample(tenantId: string, vehicleId: string, recordedAt: Date, speedKmh: number | null, ignitionOn: boolean | null) {
  return prisma.telematicsEvent.create({
    data: { tenantId, vehicleId, source: "SYNTHETIC", recordedAt, speedKmh, ignitionOn },
  });
}

describe("stop-detection (pure)", () => {
  it("requires at least two samples to confirm a stop — a single reading never yields a nonzero dwell", () => {
    const minutes = computeCurrentStopDwellMinutes([{ recordedAt: new Date("2026-01-01T10:00:00Z"), speedKmh: 0, ignitionOn: true }]);
    expect(minutes).toBe(0);
  });

  it("computes dwell minutes across a continuous run of near-zero-speed samples", () => {
    const minutes = computeCurrentStopDwellMinutes([
      { recordedAt: new Date("2026-01-01T10:00:00Z"), speedKmh: 1, ignitionOn: true },
      { recordedAt: new Date("2026-01-01T10:05:00Z"), speedKmh: 0, ignitionOn: true },
      { recordedAt: new Date("2026-01-01T10:10:00Z"), speedKmh: 1.5, ignitionOn: true },
    ]);
    expect(minutes).toBe(10);
  });

  it("ends the run at a large gap instead of extrapolating dwell time across it", () => {
    const minutes = computeCurrentStopDwellMinutes([
      { recordedAt: new Date("2026-01-01T10:00:00Z"), speedKmh: 0, ignitionOn: true },
      { recordedAt: new Date("2026-01-01T13:00:00Z"), speedKmh: 0, ignitionOn: true },
    ]);
    expect(minutes).toBe(0);
  });

  it("returns 0 when the most recent sample is itself moving", () => {
    const minutes = computeCurrentStopDwellMinutes([
      { recordedAt: new Date("2026-01-01T10:00:00Z"), speedKmh: 0, ignitionOn: true },
      { recordedAt: new Date("2026-01-01T10:05:00Z"), speedKmh: 40, ignitionOn: true },
    ]);
    expect(minutes).toBe(0);
  });

  it("ignition-off is a trusted single-transition event, not dwell-gated", () => {
    expect(isIgnitionOffTransition({ recordedAt: new Date(), speedKmh: 0, ignitionOn: true }, { recordedAt: new Date(), speedKmh: 0, ignitionOn: false })).toBe(true);
    expect(isIgnitionOffTransition(null, { recordedAt: new Date(), speedKmh: 0, ignitionOn: false })).toBe(false);
    expect(isIgnitionOffTransition({ recordedAt: new Date(), speedKmh: 0, ignitionOn: false }, { recordedAt: new Date(), speedKmh: 0, ignitionOn: false })).toBe(false);
  });
});

describe("Phase 6: live stop/ignition dwell detection wired into evaluateVehiclePolicyCompliance", () => {
  it("raises STOPPED_BEYOND_DWELL_LIMIT once a continuous stop exceeds the configured (default 15-minute) threshold, and not before", async () => {
    const tenant = await createTenant();
    const user = await makeActor(tenant.id);
    const vehicle = await createVehicle(tenant.id);
    const start = new Date("2026-05-01T09:00:00Z");

    // 10-minute stop so far — below the 15-minute default threshold.
    await sample(tenant.id, vehicle.id, start, 0, true);
    const at10 = new Date(start.getTime() + 10 * 60_000);
    await sample(tenant.id, vehicle.id, at10, 0, true);
    await evaluateVehiclePolicyCompliance(tenant.id, vehicle.id, { latitude: null, longitude: null, recordedAt: at10, speedKmh: 0, ignitionOn: true }, user.id);
    expect(await prisma.exception.findFirst({ where: { tenantId: tenant.id, vehicleId: vehicle.id, violationType: "STOPPED_BEYOND_DWELL_LIMIT" } })).toBeNull();

    // Now 20 minutes stopped — past the threshold.
    const at20 = new Date(start.getTime() + 20 * 60_000);
    await sample(tenant.id, vehicle.id, at20, 0, true);
    await evaluateVehiclePolicyCompliance(tenant.id, vehicle.id, { latitude: null, longitude: null, recordedAt: at20, speedKmh: 0, ignitionOn: true }, user.id);
    const exception = await prisma.exception.findFirst({ where: { tenantId: tenant.id, vehicleId: vehicle.id, violationType: "STOPPED_BEYOND_DWELL_LIMIT" } });
    expect(exception).not.toBeNull();
    expect(exception!.description).toMatch(/20 minutes/);
  });

  it("raises the more specific STOPPED_DURING_ACTIVE_DELIVERY instead of the generic dwell alert when a DELIVERY movement is in progress", async () => {
    const tenant = await createTenant();
    const user = await makeActor(tenant.id);
    const site = await createSite(tenant.id);
    const driver = await createDriver(tenant.id);
    const vehicle = await createVehicle(tenant.id);
    await prisma.movementAuthorisation.create({
      data: {
        tenantId: tenant.id, siteId: site.id, vehicleId: vehicle.id, driverId: driver.id,
        movementType: "DELIVERY", referenceCode: `DWELL-${crypto.randomUUID()}`, requesterUserId: user.id, status: "IN_PROGRESS",
      },
    });

    const start = new Date("2026-05-02T09:00:00Z");
    await sample(tenant.id, vehicle.id, start, 0, true);
    const at10 = new Date(start.getTime() + 10 * 60_000);
    await sample(tenant.id, vehicle.id, at10, 0, true);
    const at20 = new Date(start.getTime() + 20 * 60_000);
    await sample(tenant.id, vehicle.id, at20, 0, true);
    await evaluateVehiclePolicyCompliance(tenant.id, vehicle.id, { latitude: null, longitude: null, recordedAt: at20, speedKmh: 0, ignitionOn: true }, user.id);

    expect(await prisma.exception.findFirst({ where: { tenantId: tenant.id, vehicleId: vehicle.id, violationType: "STOPPED_DURING_ACTIVE_DELIVERY" } })).not.toBeNull();
    expect(await prisma.exception.findFirst({ where: { tenantId: tenant.id, vehicleId: vehicle.id, violationType: "STOPPED_BEYOND_DWELL_LIMIT" } })).toBeNull();
  });

  it("raises ENGINE_OFF_DURING_ACTIVE_DISPATCH on a genuine ignition on->off transition while a movement is in progress", async () => {
    const tenant = await createTenant();
    const user = await makeActor(tenant.id);
    const site = await createSite(tenant.id);
    const driver = await createDriver(tenant.id);
    const vehicle = await createVehicle(tenant.id);
    await prisma.movementAuthorisation.create({
      data: {
        tenantId: tenant.id, siteId: site.id, vehicleId: vehicle.id, driverId: driver.id,
        movementType: "COLLECTION", referenceCode: `DWELL-${crypto.randomUUID()}`, requesterUserId: user.id, status: "IN_PROGRESS",
      },
    });

    const t0 = new Date("2026-05-03T09:00:00Z");
    await sample(tenant.id, vehicle.id, t0, 30, true);
    const t1 = new Date(t0.getTime() + 60_000);
    await sample(tenant.id, vehicle.id, t1, 0, false);
    await evaluateVehiclePolicyCompliance(tenant.id, vehicle.id, { latitude: null, longitude: null, recordedAt: t1, speedKmh: 0, ignitionOn: false }, user.id);

    expect(await prisma.exception.findFirst({ where: { tenantId: tenant.id, vehicleId: vehicle.id, violationType: "ENGINE_OFF_DURING_ACTIVE_DISPATCH" } })).not.toBeNull();
  });

  it("does not raise ENGINE_OFF_DURING_ACTIVE_DISPATCH with no movement in progress", async () => {
    const tenant = await createTenant();
    const user = await makeActor(tenant.id);
    const vehicle = await createVehicle(tenant.id);

    const t0 = new Date("2026-05-04T09:00:00Z");
    await sample(tenant.id, vehicle.id, t0, 30, true);
    const t1 = new Date(t0.getTime() + 60_000);
    await sample(tenant.id, vehicle.id, t1, 0, false);
    await evaluateVehiclePolicyCompliance(tenant.id, vehicle.id, { latitude: null, longitude: null, recordedAt: t1, speedKmh: 0, ignitionOn: false }, user.id);

    expect(await prisma.exception.findFirst({ where: { tenantId: tenant.id, vehicleId: vehicle.id, violationType: "ENGINE_OFF_DURING_ACTIVE_DISPATCH" } })).toBeNull();
  });
});
