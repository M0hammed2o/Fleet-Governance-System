import { describe, it, expect } from "vitest";
import { prisma } from "@/lib/db/prisma";
import { getDriverMyDay } from "@/lib/driver/my-day";
import { createMobileBootstrap } from "@/lib/mobile/bootstrap";
import { hasPermission } from "@/lib/auth/authorize";
import { TENANT_ROLE_DEFINITIONS } from "@/lib/auth/tenant-role-definitions";
import { PERMISSION_CATALOGUE, type PermissionAction, type PermissionResource } from "@/lib/auth/permissions";
import { createMovement } from "@/lib/repositories/movement-repository";
import { createTenant, createRole, createUser, createSite, createDriver, createVehicle, grantPermission } from "./helpers/fixtures";
import type { AuthenticatedSession } from "@/lib/auth/session";

/**
 * Phase 1B, Option B: a read-only driver experience. These tests exist to prove the two
 * properties the decision rests on — a driver sees their own day and only their own day, and a
 * driver cannot do anything at all.
 */

const DRIVER_ROLE = "Driver (Mobile)";

async function driverSetup() {
  const tenant = await createTenant();
  const role = await createRole(tenant.id, DRIVER_ROLE);
  for (const permission of TENANT_ROLE_DEFINITIONS[DRIVER_ROLE].permissions) {
    await grantPermission(role.id, permission.resource, permission.action);
  }
  const adminRole = await createRole(tenant.id);
  const user = await createUser({ tenantId: tenant.id, roleId: role.id, email: `${crypto.randomUUID()}@example.test` });
  const dispatcher = await createUser({ tenantId: tenant.id, roleId: adminRole.id, email: `${crypto.randomUUID()}@example.test` });
  const site = await createSite(tenant.id);
  const vehicle = await createVehicle(tenant.id);
  const driver = await createDriver(tenant.id);
  await prisma.driver.update({ where: { id: driver.id }, data: { userId: user.id } });
  // A real Session row, because createMobileBootstrap reads the session's expiry.
  const sessionRow = await prisma.session.create({
    data: {
      tenantId: tenant.id,
      userId: user.id,
      tokenHash: `driver-test-${crypto.randomUUID()}`,
      expiresAt: new Date(Date.now() + 3_600_000),
    },
  });
  const session: AuthenticatedSession = {
    sessionId: sessionRow.id,
    tenantId: tenant.id,
    userId: user.id,
    roleId: role.id,
    roleName: role.name,
    userStatus: "ACTIVE",
    tenantStatus: "ACTIVE",
  };
  return { tenant, role, user, dispatcher, site, vehicle, driver, session };
}

async function movementFor(
  setup: Awaited<ReturnType<typeof driverSetup>>,
  driverId: string,
  vehicleId: string,
  overrides: { destination?: string; expectedReturnAt?: Date } = {},
) {
  return createMovement({
    tenantId: setup.tenant.id,
    siteId: setup.site.id,
    vehicleId,
    driverId,
    movementType: "DELIVERY",
    requesterUserId: setup.dispatcher.id,
    destination: overrides.destination ?? "Springfield depot",
    expectedReturnAt: overrides.expectedReturnAt ?? null,
  });
}

describe("driver role permissions", () => {
  it("grants exactly one permission, and it is a read", () => {
    expect(TENANT_ROLE_DEFINITIONS[DRIVER_ROLE].permissions).toEqual([
      { resource: "driverSelfService", action: "VIEW" },
    ]);
  });

  it("holds no other permission in the entire catalogue", async () => {
    const setup = await driverSetup();
    const forbidden: string[] = [];
    for (const resource of Object.keys(PERMISSION_CATALOGUE) as PermissionResource[]) {
      for (const action of PERMISSION_CATALOGUE[resource] as readonly PermissionAction[]) {
        if (resource === "driverSelfService") continue;
        if (await hasPermission(setup.session, resource, action)) forbidden.push(`${resource}:${action}`);
      }
    }
    expect(forbidden).toEqual([]);
  });

  it("specifically cannot approve, clear a gate, change documents or configure inspections", async () => {
    const setup = await driverSetup();
    const mustNotHold: Array<[PermissionResource, PermissionAction]> = [
      ["movement", "APPROVE"],
      ["movement", "VIEW"],
      ["movement", "EDIT"],
      ["gateEvent", "VIEW"],
      ["gateEvent", "EDIT"],
      ["exception", "VIEW"],
      ["exception", "APPROVE"],
      ["complianceDocument", "EDIT"],
      ["inspectionTemplate", "CONFIGURE"],
      ["driver", "VIEW"],
      ["vehicle", "VIEW"],
      ["telematics", "VIEW"],
      ["mediaAsset", "VIEW"],
      ["investigationCase", "VIEW"],
    ];
    for (const [resource, action] of mustNotHold) {
      expect(await hasPermission(setup.session, resource, action), `${resource}:${action}`).toBe(false);
    }
  });

  it("turns on the driver capability in the existing Staff app and nothing else", async () => {
    const setup = await driverSetup();
    const bootstrap = await createMobileBootstrap(setup.session);
    expect(bootstrap.capabilities).toMatchObject({
      driverSelfService: true,
      guard: false,
      ownerOverview: false,
      approvals: false,
      investigations: false,
      confidentialInvestigations: false,
    });
  });
});

describe("driver my day", () => {
  it("shows the driver their own vehicle, movement and references", async () => {
    const setup = await driverSetup();
    await prisma.driverVehicleAssignment.create({
      data: {
        tenantId: setup.tenant.id,
        driverId: setup.driver.id,
        vehicleId: setup.vehicle.id,
        effectiveFrom: new Date("2026-09-01T06:00:00.000Z"),
        status: "ACTIVE",
        reason: "Primary vehicle",
        assignedByUserId: setup.dispatcher.id,
      },
    });
    const movement = await movementFor(setup, setup.driver.id, setup.vehicle.id, {
      destination: "Klerksdorp yard",
    });
    await prisma.movementAuthorisation.update({
      where: { id: movement.id },
      data: {
        status: "APPROVED",
        approvedCargoSummary: "12 pallets",
        customerProjectJobReference: "JOB-77",
        deliveryOrCollectionReference: "DN-99",
      },
    });

    const myDay = await getDriverMyDay(setup.session);

    expect(myDay?.driver.id).toBe(setup.driver.id);
    expect(myDay?.assignedVehicle?.registrationNumber).toBe(setup.vehicle.registrationNumber);
    expect(myDay?.movements).toHaveLength(1);
    expect(myDay?.movements[0]).toMatchObject({
      referenceCode: movement.referenceCode,
      destination: "Klerksdorp yard",
      cargoSummary: "12 pallets",
      customerReference: "JOB-77",
      deliveryReference: "DN-99",
      blocked: false,
    });
    expect(myDay?.escalationInstruction).toMatch(/tell the gate officer/i);
  });

  it("never shows another driver's movements", async () => {
    const setup = await driverSetup();
    const colleague = await createDriver(setup.tenant.id);
    const colleagueVehicle = await createVehicle(setup.tenant.id);
    await movementFor(setup, colleague.id, colleagueVehicle.id, { destination: "Not my job" });

    const myDay = await getDriverMyDay(setup.session);
    expect(myDay?.movements).toEqual([]);
  });

  it("returns nothing at all for a user in another company, even with the same driver name", async () => {
    const setupA = await driverSetup();
    const setupB = await driverSetup();
    await movementFor(setupA, setupA.driver.id, setupA.vehicle.id);

    // Company B's driver session asking for company A's tenant id gets nothing: the lookup is
    // tenant-scoped AND user-scoped, so neither half alone is enough.
    const crossTenant = await getDriverMyDay({ ...setupB.session, tenantId: setupA.tenant.id });
    expect(crossTenant).toBeNull();
  });

  it("returns null for a signed-in user who is not linked to a driver record", async () => {
    const setup = await driverSetup();
    await prisma.driver.update({ where: { id: setup.driver.id }, data: { userId: null } });

    expect(await getDriverMyDay(setup.session)).toBeNull();
  });

  it("explains why a job is held instead of showing the exception behind it", async () => {
    const setup = await driverSetup();
    const movement = await movementFor(setup, setup.driver.id, setup.vehicle.id);
    await prisma.movementAuthorisation.update({ where: { id: movement.id }, data: { status: "APPROVED" } });
    await prisma.vehicle.update({
      where: { id: setup.vehicle.id },
      data: { operationalStatus: "WORKSHOP_LOCKOUT" },
    });

    const myDay = await getDriverMyDay(setup.session);
    expect(myDay?.movements[0].blocked).toBe(true);
    expect(myDay?.movements[0].blockedReason).toMatch(/not available for movement/i);
  });

  it("flags a movement the driver is late back from", async () => {
    const setup = await driverSetup();
    const now = new Date("2026-09-17T12:00:00.000Z");
    const movement = await movementFor(setup, setup.driver.id, setup.vehicle.id, {
      expectedReturnAt: new Date("2026-09-17T09:00:00.000Z"),
    });
    await prisma.movementAuthorisation.update({ where: { id: movement.id }, data: { status: "IN_PROGRESS" } });

    const myDay = await getDriverMyDay(setup.session, now);
    expect(myDay?.movements[0].overdue).toBe(true);
  });
});
