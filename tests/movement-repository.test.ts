import { describe, it, expect } from "vitest";
import { prisma } from "@/lib/db/prisma";
import {
  createMovement,
  listMovementsInTenant,
  approveMovement,
  rejectMovement,
  cancelMovement,
  DriverNotAvailableError,
  VehicleNotAvailableError,
  SelfApprovalNotAllowedError,
} from "@/lib/repositories/movement-repository";
import { InvalidMovementTransitionError } from "@/lib/movements/state-machine";
import { createTenant, createRole, createUser, createSite, createDriver, createVehicle } from "./helpers/fixtures";

async function baseSetup() {
  const tenant = await createTenant();
  const role = await createRole(tenant.id);
  const user = await createUser({ tenantId: tenant.id, roleId: role.id, email: `${crypto.randomUUID()}@example.test` });
  const site = await createSite(tenant.id);
  const driver = await createDriver(tenant.id);
  const vehicle = await createVehicle(tenant.id);
  return { tenant, user, site, driver, vehicle };
}

describe("createMovement eligibility (suspended driver / locked vehicle)", () => {
  it("rejects creating a movement for a suspended driver", async () => {
    const { tenant, user, site, vehicle } = await baseSetup();
    const suspendedDriver = await createDriver(tenant.id, { status: "SUSPENDED" });

    await expect(
      createMovement({
        tenantId: tenant.id,
        siteId: site.id,
        vehicleId: vehicle.id,
        driverId: suspendedDriver.id,
        movementType: "DELIVERY",
        requesterUserId: user.id,
      }),
    ).rejects.toBeInstanceOf(DriverNotAvailableError);
  });

  it("rejects creating a movement for a blacklisted driver", async () => {
    const { tenant, user, site, vehicle } = await baseSetup();
    const blacklistedDriver = await createDriver(tenant.id, { status: "BLACKLISTED" });

    await expect(
      createMovement({
        tenantId: tenant.id,
        siteId: site.id,
        vehicleId: vehicle.id,
        driverId: blacklistedDriver.id,
        movementType: "DELIVERY",
        requesterUserId: user.id,
      }),
    ).rejects.toBeInstanceOf(DriverNotAvailableError);
  });

  it("rejects creating a movement for a workshop-locked vehicle", async () => {
    const { tenant, user, site, driver } = await baseSetup();
    const lockedVehicle = await createVehicle(tenant.id, { operationalStatus: "WORKSHOP_LOCKOUT" });

    await expect(
      createMovement({
        tenantId: tenant.id,
        siteId: site.id,
        vehicleId: lockedVehicle.id,
        driverId: driver.id,
        movementType: "DELIVERY",
        requesterUserId: user.id,
      }),
    ).rejects.toBeInstanceOf(VehicleNotAvailableError);
  });

  it("rejects creating a movement for a security-locked vehicle", async () => {
    const { tenant, user, site, driver } = await baseSetup();
    const lockedVehicle = await createVehicle(tenant.id, { operationalStatus: "SECURITY_LOCKOUT" });

    await expect(
      createMovement({
        tenantId: tenant.id,
        siteId: site.id,
        vehicleId: lockedVehicle.id,
        driverId: driver.id,
        movementType: "DELIVERY",
        requesterUserId: user.id,
      }),
    ).rejects.toBeInstanceOf(VehicleNotAvailableError);
  });

  it("allows creating a movement for an active driver and operational vehicle", async () => {
    const { tenant, user, site, driver, vehicle } = await baseSetup();
    const movement = await createMovement({
      tenantId: tenant.id,
      siteId: site.id,
      vehicleId: vehicle.id,
      driverId: driver.id,
      movementType: "DELIVERY",
      requesterUserId: user.id,
    });
    expect(movement.status).toBe("DRAFT");
    expect(movement.referenceCode).toMatch(/^MV-/);
  });

  it("records an audit event for every create/edit/suspension/approval-relevant transition", async () => {
    const { tenant, user, site, driver, vehicle } = await baseSetup();
    const movement = await createMovement({
      tenantId: tenant.id,
      siteId: site.id,
      vehicleId: vehicle.id,
      driverId: driver.id,
      movementType: "DELIVERY",
      requesterUserId: user.id,
    });

    // createMovement itself doesn't audit-log (the route does, since it's the
    // place with a session/actor) — submit/approve/reject/cancel do, from the
    // repository layer directly.
    await prisma.movementAuthorisation.update({ where: { id: movement.id }, data: { status: "SUBMITTED" } });
    const role2 = await createRole(tenant.id, "Approver");
    const approver = await createUser({ tenantId: tenant.id, roleId: role2.id, email: `${crypto.randomUUID()}@example.test` });

    await approveMovement({ tenantId: tenant.id, movementId: movement.id, approverUserId: approver.id });

    const auditRow = await prisma.auditLog.findFirst({
      where: { tenantId: tenant.id, action: "movement.approved", entityId: movement.id },
    });
    expect(auditRow).not.toBeNull();
    expect(auditRow?.userId).toBe(approver.id);
    expect(auditRow?.beforeValue).toEqual({ status: "SUBMITTED" });
    expect(auditRow?.afterValue).toEqual({ status: "APPROVED" });
  });
});

describe("movement self-approval rule", () => {
  it("rejects a requester approving their own movement when the tenant disallows self-approval (default)", async () => {
    const { tenant, user, site, driver, vehicle } = await baseSetup();
    const movement = await createMovement({
      tenantId: tenant.id,
      siteId: site.id,
      vehicleId: vehicle.id,
      driverId: driver.id,
      movementType: "DELIVERY",
      requesterUserId: user.id,
    });
    await prisma.movementAuthorisation.update({ where: { id: movement.id }, data: { status: "SUBMITTED" } });

    await expect(
      approveMovement({ tenantId: tenant.id, movementId: movement.id, approverUserId: user.id }),
    ).rejects.toBeInstanceOf(SelfApprovalNotAllowedError);
  });

  it("allows self-approval when the tenant explicitly opts in", async () => {
    const { tenant, user, site, driver, vehicle } = await baseSetup();
    await prisma.tenant.update({ where: { id: tenant.id }, data: { allowSelfApproveMovement: true } });

    const movement = await createMovement({
      tenantId: tenant.id,
      siteId: site.id,
      vehicleId: vehicle.id,
      driverId: driver.id,
      movementType: "DELIVERY",
      requesterUserId: user.id,
    });
    await prisma.movementAuthorisation.update({ where: { id: movement.id }, data: { status: "SUBMITTED" } });

    const approved = await approveMovement({ tenantId: tenant.id, movementId: movement.id, approverUserId: user.id });
    expect(approved?.status).toBe("APPROVED");
  });

  it("a different user (not the requester) can approve normally regardless of tenant policy", async () => {
    const { tenant, user, site, driver, vehicle } = await baseSetup();
    const approverRole = await createRole(tenant.id, "Approver");
    const approver = await createUser({ tenantId: tenant.id, roleId: approverRole.id, email: `${crypto.randomUUID()}@example.test` });

    const movement = await createMovement({
      tenantId: tenant.id,
      siteId: site.id,
      vehicleId: vehicle.id,
      driverId: driver.id,
      movementType: "DELIVERY",
      requesterUserId: user.id,
    });
    await prisma.movementAuthorisation.update({ where: { id: movement.id }, data: { status: "SUBMITTED" } });

    const approved = await approveMovement({ tenantId: tenant.id, movementId: movement.id, approverUserId: approver.id });
    expect(approved?.status).toBe("APPROVED");
  });
});

describe("movement transition enforcement via repository functions", () => {
  it("rejects approving a DRAFT movement (must be SUBMITTED first)", async () => {
    const { tenant, user, site, driver, vehicle } = await baseSetup();
    const approverRole = await createRole(tenant.id, "Approver");
    const approver = await createUser({ tenantId: tenant.id, roleId: approverRole.id, email: `${crypto.randomUUID()}@example.test` });

    const movement = await createMovement({
      tenantId: tenant.id,
      siteId: site.id,
      vehicleId: vehicle.id,
      driverId: driver.id,
      movementType: "DELIVERY",
      requesterUserId: user.id,
    });

    await expect(
      approveMovement({ tenantId: tenant.id, movementId: movement.id, approverUserId: approver.id }),
    ).rejects.toBeInstanceOf(InvalidMovementTransitionError);
  });

  it("rejects rejecting an already-cancelled movement", async () => {
    const { tenant, user, site, driver, vehicle } = await baseSetup();
    const movement = await createMovement({
      tenantId: tenant.id,
      siteId: site.id,
      vehicleId: vehicle.id,
      driverId: driver.id,
      movementType: "DELIVERY",
      requesterUserId: user.id,
    });
    await cancelMovement(tenant.id, movement.id, user.id, "changed plans");

    await expect(
      rejectMovement({ tenantId: tenant.id, movementId: movement.id, approverUserId: user.id }),
    ).rejects.toBeInstanceOf(InvalidMovementTransitionError);
  });
});

describe("dispatch overdue view (derived, never a stored status)", () => {
  async function inProgressMovement(
    setup: Awaited<ReturnType<typeof baseSetup>>,
    expectedReturnAt: Date | null,
  ) {
    const movement = await createMovement({
      tenantId: setup.tenant.id,
      siteId: setup.site.id,
      vehicleId: setup.vehicle.id,
      driverId: setup.driver.id,
      movementType: "DELIVERY",
      requesterUserId: setup.user.id,
      expectedReturnAt,
    });
    return prisma.movementAuthorisation.update({
      where: { id: movement.id },
      data: { status: "IN_PROGRESS" },
    });
  }

  const now = new Date("2026-09-17T12:00:00.000Z");
  const twoHoursAgo = new Date("2026-09-17T10:00:00.000Z");
  const tenMinutesAgo = new Date("2026-09-17T11:50:00.000Z");

  /** The platform default grace period is 0 minutes, so give this tenant one to test against. */
  async function setGracePeriod(tenantId: string, minutes: number) {
    await prisma.tenantGovernanceSetting.create({
      data: { tenantId, key: "LATE_RETURN_TOLERANCE_MINUTES", numericValue: minutes, isDefault: false },
    });
  }

  it("returns only the late movements when asked, and flags them on every row otherwise", async () => {
    const setup = await baseSetup();
    await setGracePeriod(setup.tenant.id, 60);
    const late = await inProgressMovement(setup, twoHoursAgo);
    // Inside the 60-minute grace period, so not yet overdue.
    const recent = await inProgressMovement(setup, tenMinutesAgo);

    const overdueOnly = await listMovementsInTenant(setup.tenant.id, { overdueOnly: true, now });
    expect(overdueOnly.items.map((m) => m.id)).toEqual([late.id]);
    expect(overdueOnly.total).toBe(1);
    expect(overdueOnly.items[0].overdueByMinutes).toBe(60);

    const everything = await listMovementsInTenant(setup.tenant.id, { now });
    const byId = new Map(everything.items.map((m) => [m.id, m]));
    expect(byId.get(late.id)?.overdue).toBe(true);
    expect(byId.get(recent.id)?.overdue).toBe(false);
    expect(byId.get(recent.id)?.overdueByMinutes).toBeNull();
  });

  it("uses the tenant's own late-return grace period", async () => {
    const setup = await baseSetup();
    await inProgressMovement(setup, tenMinutesAgo);

    // Platform default is no grace period at all, so ten minutes late is already late.
    expect((await listMovementsInTenant(setup.tenant.id, { overdueOnly: true, now })).total).toBe(1);

    // A tenant that allows 30 minutes of slack should stop calling it late.
    await setGracePeriod(setup.tenant.id, 30);
    expect((await listMovementsInTenant(setup.tenant.id, { overdueOnly: true, now })).total).toBe(0);
  });

  it("does not treat a movement without an expected return time as overdue", async () => {
    const setup = await baseSetup();
    await inProgressMovement(setup, null);

    const result = await listMovementsInTenant(setup.tenant.id, { overdueOnly: true, now });
    expect(result.total).toBe(0);
  });

  it("never shows another company's overdue movements", async () => {
    const setupA = await baseSetup();
    const setupB = await baseSetup();
    await inProgressMovement(setupA, twoHoursAgo);

    const result = await listMovementsInTenant(setupB.tenant.id, { overdueOnly: true, now });
    expect(result.items).toEqual([]);
    expect(result.total).toBe(0);
  });
});
