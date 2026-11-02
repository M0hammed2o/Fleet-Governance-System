import { describe, it, expect } from "vitest";
import { prisma } from "@/lib/db/prisma";
import { getFleetFuelEstimate } from "@/lib/repositories/fleet-fuel-estimate-repository";
import { DEMO_FUEL_TENANT_SLUG } from "@/lib/fleet-demo/demo-fuel-assumptions";
import { createTenant, createVehicle } from "./helpers/fixtures";

async function demoTenantWithSedan() {
  const tenant = await createTenant("Fuel demo");
  await prisma.tenant.update({ where: { id: tenant.id }, data: { slug: DEMO_FUEL_TENANT_SLUG, demoWorkspace: true } });
  const vehicle = await createVehicle(tenant.id);
  await prisma.vehicle.update({ where: { id: vehicle.id }, data: { bodyType: "SEDAN", fuelType: "PETROL", tankCapacityLitres: 50, fuelConsumptionLper100km: 7 } });
  return { tenant, vehicle };
}

describe("Estimated / simulated fuel overview", () => {
  it("is produced only for the demonstration tenant", async () => {
    const plain = await createTenant("Fuel plain");
    await createVehicle(plain.id);
    expect(await getFleetFuelEstimate(plain.id, { includeCost: true })).toBeNull();

    const flaggedButOtherSlug = await createTenant("Fuel other demo");
    await prisma.tenant.update({ where: { id: flaggedButOtherSlug.id }, data: { demoWorkspace: true } });
    expect(await getFleetFuelEstimate(flaggedButOtherSlug.id, { includeCost: true })).toBeNull();
  });

  it("omits every rand amount for roles without financial visibility, and counts only the caller's fleet", async () => {
    const other = await createTenant("Fuel other");
    await createVehicle(other.id);
    const { tenant } = await demoTenantWithSedan();

    const withCost = await getFleetFuelEstimate(tenant.id, { includeCost: true });
    expect(withCost?.estimated).toBe(true);
    expect(withCost?.last30).toHaveProperty("costZar");
    expect(withCost?.prices?.length).toBe(3);
    expect(withCost?.groups.reduce((n, g) => n + g.vehicles, 0)).toBe(1);

    const noCost = await getFleetFuelEstimate(tenant.id, { includeCost: false });
    const json = JSON.stringify(noCost);
    expect(noCost?.includesCost).toBe(false);
    expect(json).not.toMatch(/costZar|costPerKm|"prices"|diesel|petrol|"cost"/i);
    expect(noCost?.months).toHaveLength(12);
    expect(noCost?.groups.map((g) => g.key)).toEqual(["sales"]);
  });
});
