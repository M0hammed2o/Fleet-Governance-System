import { describe, it, expect } from "vitest";
import { prisma } from "@/lib/db/prisma";
import { getCargoRegister } from "@/lib/repositories/cargo-register-repository";
import { createMovement } from "@/lib/repositories/movement-repository";
import { createTenant, createRole, createUser, createSite, createGate, createDriver, createVehicle } from "./helpers/fixtures";

async function tenantWithTrip(name: string, cargo: string | null, outcome?: "PASS" | "FAIL") {
  const tenant = await createTenant(name);
  const role = await createRole(tenant.id);
  const user = await createUser({ tenantId: tenant.id, roleId: role.id, email: `${crypto.randomUUID()}@example.test` });
  const site = await createSite(tenant.id);
  const gate = await createGate(tenant.id, site.id);
  const driver = await createDriver(tenant.id);
  const vehicle = await createVehicle(tenant.id);
  const movement = await createMovement({ tenantId: tenant.id, siteId: site.id, vehicleId: vehicle.id, driverId: driver.id, movementType: "DELIVERY", requesterUserId: user.id });
  await prisma.movementAuthorisation.update({ where: { id: movement.id }, data: { status: "IN_PROGRESS", approvedCargoSummary: cargo, sealOrContainerReference: "SEAL-77" } });
  if (outcome) {
    const template = await prisma.inspectionTemplate.create({ data: { tenantId: tenant.id, name: "Load", items: { create: [{ section: "LOAD_VERIFICATION", label: "Seal matches", sortOrder: 1 }] } }, include: { items: true } });
    const event = await prisma.gateEvent.create({ data: { tenantId: tenant.id, siteId: site.id, movementAuthorisationId: movement.id, gateId: gate.id, vehicleId: vehicle.id, driverId: driver.id, direction: "EXIT", status: "COMPLETED", securityOfficerUserId: user.id, inspectionTemplateId: template.id } });
    await prisma.gateEventInspectionItem.create({ data: { tenantId: tenant.id, gateEventId: event.id, inspectionItemId: template.items[0]!.id, outcome, recordedByUserId: user.id } });
  }
  return { tenant, movement };
}

describe("cargo register", () => {
  it("shows only the tenant's own cargo, even when searching for another tenant's seal", async () => {
    const a = await tenantWithTrip("Cargo A", "20 pallets maize meal", "PASS");
    const b = await tenantWithTrip("Cargo B", "Steel coils");
    const own = await getCargoRegister(a.tenant.id, { view: "all", page: 1 });
    expect(own.rows.map((r) => r.id)).toEqual([a.movement.id]);
    expect(own.counts.all).toBe(1);
    expect((await getCargoRegister(a.tenant.id, { view: "all", search: b.movement.referenceCode, page: 1 })).rows).toEqual([]);
  });

  it("reports the gate's load check for the leg that was inspected and leaves the return pending", async () => {
    const { tenant } = await tenantWithTrip("Cargo failed", "Electronics", "FAIL");
    const { rows, counts } = await getCargoRegister(tenant.id, { view: "problem", page: 1 });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ seal: "SEAL-77", departure: { check: "MISMATCH" }, arrival: { check: "PENDING" } });
    expect(counts).toMatchObject({ in_transit: 1, problem: 1, delivered: 0 });
  });

  it("never shows a denied attempt as a departure, and uses the cleared leg once there is one", async () => {
    const { tenant, movement } = await tenantWithTrip("Cargo denied", "Copper cable", "FAIL");
    const denied = await prisma.gateEvent.findFirstOrThrow({ where: { movementAuthorisationId: movement.id } });
    await prisma.gateEvent.update({ where: { id: denied.id }, data: { decision: "DENIED", completedAt: new Date("2026-12-01T08:00:00Z") } });
    const read = async () => (await getCargoRegister(tenant.id, { view: "all", page: 1 })).rows[0]!;
    expect(await read()).toMatchObject({ departedAt: null, returnedAt: null, departure: { check: "MISMATCH", gateEventId: denied.id } });

    const at = new Date("2026-12-01T10:00:00Z");
    const { siteId, gateId, vehicleId, driverId, securityOfficerUserId } = denied;
    const cleared = await prisma.gateEvent.create({ data: { tenantId: tenant.id, siteId, gateId, vehicleId, driverId, securityOfficerUserId, movementAuthorisationId: movement.id, direction: "EXIT", status: "COMPLETED", decision: "CLEARED", completedAt: at } });
    expect(await read()).toMatchObject({ departedAt: at, returnedAt: null, departure: { gateEventId: cleared.id } });
  });

  it("leaves out trips without cargo", async () => {
    const { tenant } = await tenantWithTrip("No cargo", null);
    expect((await getCargoRegister(tenant.id, { view: "all", page: 1 })).total).toBe(0);
  });
});
