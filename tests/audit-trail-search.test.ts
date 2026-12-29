import { describe, expect, it } from "vitest";
import { recordAudit } from "@/lib/audit/record-audit";
import { prisma } from "@/lib/db/prisma";
import { exportAuditTrailRows, listAuditTrail } from "@/lib/repositories/audit-trail-repository";
import { createMovement } from "@/lib/repositories/movement-repository";
import { createDriver, createGate, createRole, createSite, createTenant, createUser, createVehicle } from "./helpers/fixtures";

async function tenantWithAuditedTrip(name: string) {
  const tenant = await createTenant(name);
  const role = await createRole(tenant.id);
  const user = await createUser({ tenantId: tenant.id, roleId: role.id, email: `${crypto.randomUUID()}@example.test` });
  const site = await createSite(tenant.id);
  const gate = await createGate(tenant.id, site.id);
  const driver = await createDriver(tenant.id);
  const vehicle = await createVehicle(tenant.id);
  const trip = await createMovement({ tenantId: tenant.id, siteId: site.id, vehicleId: vehicle.id, driverId: driver.id, movementType: "DELIVERY", requesterUserId: user.id });
  const template = await prisma.inspectionTemplate.create({ data: { tenantId: tenant.id, name: "Checks" } });
  const event = await prisma.gateEvent.create({ data: { tenantId: tenant.id, siteId: site.id, movementAuthorisationId: trip.id, gateId: gate.id, vehicleId: vehicle.id, driverId: driver.id, direction: "EXIT", securityOfficerUserId: user.id, inspectionTemplateId: template.id } });
  const audit = (action: string, entityType: string, entityId: string) => recordAudit({ tenantId: tenant.id, userId: user.id, action, entityType, entityId });
  await audit("movement.approved", "MovementAuthorisation", trip.id);
  await audit("gateEvent.cleared", "GateEvent", event.id);
  await audit("vehicle.updated", "Vehicle", vehicle.id);
  return { tenant, trip };
}

describe("audit trail search by trip number", () => {
  it("finds the trip's own entries and its gate events, and nothing else", async () => {
    const { tenant, trip } = await tenantWithAuditedTrip("Audit search A");
    const { items, total } = await listAuditTrail(tenant.id, { q: ` ${trip.referenceCode.toLowerCase()} ` });
    expect(items.map((item) => item.action).sort()).toEqual(["gateEvent.cleared", "movement.approved"]);
    expect(total).toBe(2);
    expect(await exportAuditTrailRows(tenant.id, { q: trip.referenceCode })).toHaveLength(2);
  });

  it("never matches another company's trip number, and keeps the existing searches", async () => {
    const a = await tenantWithAuditedTrip("Audit search B");
    const b = await tenantWithAuditedTrip("Audit search C");
    expect((await listAuditTrail(a.tenant.id, { q: b.trip.referenceCode })).total).toBe(0);
    expect((await listAuditTrail(a.tenant.id, { q: "vehicle.updated" })).total).toBe(1);
    expect((await listAuditTrail(a.tenant.id, { q: "VEHICLE", entityType: "Vehicle" })).total).toBe(1);
  });
});
