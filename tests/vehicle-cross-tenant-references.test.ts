import { describe, it, expect } from "vitest";
import { prisma } from "@/lib/db/prisma";
import {
  createVehicle as createVehicleInRepo,
  updateVehicle,
  CrossTenantReferenceError,
} from "@/lib/repositories/vehicle-repository";
import { createTenant, createDriver, createVehicle } from "./helpers/fixtures";

describe("vehicle writes reject references to another tenant's rows", () => {
  it("createVehicle refuses a driver that belongs to a different tenant", async () => {
    const tenantA = await createTenant("Ref Tenant A");
    const tenantB = await createTenant("Ref Tenant B");
    const foreignDriver = await createDriver(tenantB.id, { name: "Other Tenant Driver" });

    await expect(
      createVehicleInRepo(tenantA.id, { registrationNumber: `XREF${Date.now()}`, assignedDriverId: foreignDriver.id }),
    ).rejects.toBeInstanceOf(CrossTenantReferenceError);
    expect(await prisma.vehicle.count({ where: { tenantId: tenantA.id } })).toBe(0);
  });

  it("updateVehicle refuses a foreign driver and leaves the vehicle unchanged", async () => {
    const tenantA = await createTenant("Ref Tenant A2");
    const tenantB = await createTenant("Ref Tenant B2");
    const vehicle = await createVehicle(tenantA.id);
    const foreignDriver = await createDriver(tenantB.id);

    await expect(updateVehicle(tenantA.id, vehicle.id, { assignedDriverId: foreignDriver.id })).rejects.toBeInstanceOf(
      CrossTenantReferenceError,
    );
    const after = await prisma.vehicle.findUniqueOrThrow({ where: { id: vehicle.id } });
    expect(after.assignedDriverId).toBeNull();
  });

  it("updateVehicle refuses attaching a trailer from another tenant", async () => {
    const tenantA = await createTenant("Ref Tenant A3");
    const tenantB = await createTenant("Ref Tenant B3");
    const vehicle = await createVehicle(tenantA.id);
    const foreignTrailer = await createVehicle(tenantB.id);

    await expect(updateVehicle(tenantA.id, vehicle.id, { attachedToVehicleId: foreignTrailer.id })).rejects.toBeInstanceOf(
      CrossTenantReferenceError,
    );
  });

  it("same-tenant driver assignment still works", async () => {
    const tenantA = await createTenant("Ref Tenant A4");
    const vehicle = await createVehicle(tenantA.id);
    const driver = await createDriver(tenantA.id);

    expect(await updateVehicle(tenantA.id, vehicle.id, { assignedDriverId: driver.id })).toBe(true);
    const after = await prisma.vehicle.findUniqueOrThrow({ where: { id: vehicle.id } });
    expect(after.assignedDriverId).toBe(driver.id);
  });
});
