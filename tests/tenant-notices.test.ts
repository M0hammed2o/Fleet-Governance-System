import { describe, it, expect } from "vitest";
import { prisma } from "@/lib/db/prisma";
import { buildTenantNotices } from "@/lib/notifications/tenant-notices";
import { makeSessionForTenant } from "./helpers/billing-session";
import { createTenant, createVehicle, createSite, createGate, createDriver, createUser, createRole } from "./helpers/fixtures";

describe("buildTenantNotices — exception categorisation (Phase 8 prerequisite)", () => {
  it("labels a gate-raised exception GATE_EXCEPTION with a gate-event deep link", async () => {
    const tenant = await createTenant();
    const { session } = await makeSessionForTenant(tenant, "Viewer", [["exception", "VIEW"]]);
    const site = await createSite(tenant.id);
    const gate = await createGate(tenant.id, site.id);
    const driver = await createDriver(tenant.id);
    const vehicle = await createVehicle(tenant.id);
    const role = await createRole(tenant.id);
    const officer = await createUser({ tenantId: tenant.id, roleId: role.id, email: `${crypto.randomUUID()}@example.test` });
    const movement = await prisma.movementAuthorisation.create({
      data: { tenantId: tenant.id, siteId: site.id, vehicleId: vehicle.id, driverId: driver.id, movementType: "DELIVERY", referenceCode: `TN-${crypto.randomUUID()}`, requesterUserId: officer.id, status: "IN_PROGRESS" },
    });
    const gateEvent = await prisma.gateEvent.create({
      data: { tenantId: tenant.id, siteId: site.id, gateId: gate.id, direction: "EXIT", vehicleId: vehicle.id, driverId: driver.id, movementAuthorisationId: movement.id, securityOfficerUserId: officer.id, status: "VEHICLE_CHECKS_IN_PROGRESS", startedAt: new Date() },
    });
    await prisma.exception.create({
      data: { tenantId: tenant.id, gateEventId: gateEvent.id, description: "Gate-raised issue", severity: "HIGH", raisedByUserId: officer.id },
    });

    const notices = await buildTenantNotices(session);
    const notice = notices.find((n) => n.category === "GATE_EXCEPTION")!;
    expect(notice).toBeDefined();
    expect(notice.webDeepLink).toBe(`/gate/events/${gateEvent.id}`);
  });

  it("labels a stop-dwell telematics exception UNEXPECTED_STOP with a vehicle deep link, not GATE_EXCEPTION", async () => {
    const tenant = await createTenant();
    const { session } = await makeSessionForTenant(tenant, "Viewer", [["exception", "VIEW"]]);
    const vehicle = await createVehicle(tenant.id);
    const role = await createRole(tenant.id);
    const actor = await createUser({ tenantId: tenant.id, roleId: role.id, email: `${crypto.randomUUID()}@example.test` });
    await prisma.exception.create({
      data: { tenantId: tenant.id, vehicleId: vehicle.id, violationType: "STOPPED_BEYOND_DWELL_LIMIT", description: "Stopped too long", severity: "MEDIUM", raisedByUserId: actor.id },
    });

    const notices = await buildTenantNotices(session);
    expect(notices.some((n) => n.category === "GATE_EXCEPTION")).toBe(false);
    const notice = notices.find((n) => n.category === "UNEXPECTED_STOP")!;
    expect(notice).toBeDefined();
    expect(notice.title).toBe("Unexpected stop");
    expect(notice.webDeepLink).toBe(`/admin/vehicles/${vehicle.id}`);
  });

  it("labels a geofence/policy telematics exception VEHICLE_POLICY_VIOLATION", async () => {
    const tenant = await createTenant();
    const { session } = await makeSessionForTenant(tenant, "Viewer", [["exception", "VIEW"]]);
    const vehicle = await createVehicle(tenant.id);
    const role = await createRole(tenant.id);
    const actor = await createUser({ tenantId: tenant.id, roleId: role.id, email: `${crypto.randomUUID()}@example.test` });
    await prisma.exception.create({
      data: { tenantId: tenant.id, vehicleId: vehicle.id, violationType: "OUTSIDE_APPROVED_GEOFENCE", description: "Outside geofence", severity: "HIGH", raisedByUserId: actor.id },
    });

    const notices = await buildTenantNotices(session);
    const notice = notices.find((n) => n.category === "VEHICLE_POLICY_VIOLATION")!;
    expect(notice).toBeDefined();
    expect(notice.title).toBe("Vehicle policy violation");
  });
});
