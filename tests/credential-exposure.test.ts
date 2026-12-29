import { describe, it, expect } from "vitest";
import { prisma } from "@/lib/db/prisma";
import { getGateEventInTenant, listGateEventsInTenant, startGateEvent } from "@/lib/repositories/gate-event-repository";
import { createMovement, getMovementInTenant, listMovementsInTenant } from "@/lib/repositories/movement-repository";
import { findUserForLogin } from "@/lib/repositories/user-repository";
import { createTenant, createRole, createUser, createSite, createGate, createDriver, createVehicle } from "./helpers/fixtures";

/**
 * Routes return repository rows as JSON, and several repositories include whole User rows. No such
 * payload may carry a password hash, whichever role is asking.
 */
describe("credentials are never part of a serialised record", () => {
  it("gate event and movement payloads contain staff names but no password hash", async () => {
    const tenant = await createTenant("Credential exposure");
    const role = await createRole(tenant.id);
    const user = await createUser({ tenantId: tenant.id, roleId: role.id, email: `${crypto.randomUUID()}@example.test`, password: "Correct-Horse-Battery-9" });
    const site = await createSite(tenant.id);
    const gate = await createGate(tenant.id, site.id);
    const driver = await createDriver(tenant.id);
    const vehicle = await createVehicle(tenant.id);
    const movement = await createMovement({ tenantId: tenant.id, siteId: site.id, vehicleId: vehicle.id, driverId: driver.id, movementType: "DELIVERY", requesterUserId: user.id });
    await prisma.movementAuthorisation.update({ where: { id: movement.id }, data: { status: "APPROVED" } });
    const event = await startGateEvent({ tenantId: tenant.id, movementAuthorisationId: movement.id, gateId: gate.id, direction: "EXIT", securityOfficerUserId: user.id });

    const payloads = [
      await getGateEventInTenant(tenant.id, event!.id),
      await listGateEventsInTenant(tenant.id),
      await getMovementInTenant(tenant.id, movement.id),
      await listMovementsInTenant(tenant.id),
      await prisma.user.findMany({ where: { tenantId: tenant.id } }),
    ].map((payload) => JSON.stringify(payload));
    expect(payloads[0]).toContain(user.id); // the officer really is in the payload
    for (const payload of payloads) {
      expect(payload).not.toMatch(/passwordHash|mfaSecret|\$2[aby]\$/);
    }

    // Login still gets what it needs.
    const login = await findUserForLogin(tenant.slug, user.email);
    expect(login?.passwordHash).toMatch(/^\$2[aby]\$/);
  });
});
