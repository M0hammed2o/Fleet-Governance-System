import { describe, it, expect } from "vitest";
import { prisma } from "@/lib/db/prisma";
import { getManagementDashboard } from "@/lib/repositories/management-dashboard-repository";
import { updateGovernanceSetting } from "@/lib/repositories/governance-settings-repository";
import { createInvestigationCaseInternal } from "@/lib/repositories/investigation-case-repository";
import { createTenant, createRole, createUser, createSite, createDriver, createVehicle } from "./helpers/fixtures";

// Pilot V1 Workstream 5 — proves the new dashboard tiles are computed from
// real, tenant-scoped records (never fabricated), and correctly reuse the
// governance-setting-aware logic built in Workstream 2 rather than
// duplicating an unaware hardcoded threshold.

async function tenantFixture() {
  const tenant = await createTenant();
  const role = await createRole(tenant.id);
  const user = await createUser({ tenantId: tenant.id, roleId: role.id, email: `${crypto.randomUUID()}@example.test` });
  const site = await createSite(tenant.id);
  const driver = await createDriver(tenant.id);
  const vehicle = await createVehicle(tenant.id);
  const session = { sessionId: "test", tenantId: tenant.id, userId: user.id, roleId: role.id, roleName: "Test", userStatus: "ACTIVE", tenantStatus: "ACTIVE" };
  return { tenant, role, user, site, driver, vehicle, session };
}

describe("Pilot V1 dashboard tiles — movement-state counts", () => {
  it("counts a currently-out vehicle, an awaiting-approval dispatch, and honours the late-return tolerance for overdue", async () => {
    const { tenant, site, driver, vehicle, session } = await tenantFixture();

    await prisma.movementAuthorisation.create({ data: { tenantId: tenant.id, referenceCode: `OUT-${crypto.randomUUID()}`, movementType: "DELIVERY", status: "IN_PROGRESS", vehicleId: vehicle.id, driverId: driver.id, siteId: site.id, requesterUserId: session.userId, purpose: "Dashboard tile test" } });
    await prisma.movementAuthorisation.create({ data: { tenantId: tenant.id, referenceCode: `SUB-${crypto.randomUUID()}`, movementType: "DELIVERY", status: "SUBMITTED", vehicleId: vehicle.id, driverId: driver.id, siteId: site.id, requesterUserId: session.userId, purpose: "Dashboard tile test" } });

    const withoutTolerance = await getManagementDashboard(tenant.id);
    expect(withoutTolerance?.metrics.vehiclesOut).toBe(1);
    expect(withoutTolerance?.metrics.dispatchesAwaitingApproval).toBe(1);

    await updateGovernanceSetting({ tenantId: tenant.id, key: "LATE_RETURN_TOLERANCE_MINUTES", value: 30, reason: "Dashboard tile test.", actorUserId: session.userId });
    await prisma.movementAuthorisation.create({ data: { tenantId: tenant.id, referenceCode: `LATE-${crypto.randomUUID()}`, movementType: "DELIVERY", status: "IN_PROGRESS", vehicleId: vehicle.id, driverId: driver.id, siteId: site.id, requesterUserId: session.userId, purpose: "Dashboard tile test", expectedReturnAt: new Date(Date.now() - 20 * 60_000) } });

    const withTolerance = await getManagementDashboard(tenant.id);
    // 20 minutes late is within the 30-minute tolerance -> not counted overdue.
    expect(withTolerance?.metrics.overdueMovements).toBe(0);

    await prisma.movementAuthorisation.create({ data: { tenantId: tenant.id, referenceCode: `LATE2-${crypto.randomUUID()}`, movementType: "DELIVERY", status: "IN_PROGRESS", vehicleId: vehicle.id, driverId: driver.id, siteId: site.id, requesterUserId: session.userId, purpose: "Dashboard tile test", expectedReturnAt: new Date(Date.now() - 31 * 60_000) } });
    const afterGenuineOverdue = await getManagementDashboard(tenant.id);
    expect(afterGenuineOverdue?.metrics.overdueMovements).toBe(1);
  });
});

describe("Pilot V1 dashboard tiles — discrepancy category grouping and investigations", () => {
  it("separates tracker-vs-gate mismatches from odometer/fuel discrepancies, and counts unresolved investigations", async () => {
    const { tenant, site, driver, vehicle, session } = await tenantFixture();
    const gate = await prisma.gate.create({ data: { tenantId: tenant.id, siteId: site.id, name: "Reconciliation Test Gate", direction: "BOTH" } });
    const movement = await prisma.movementAuthorisation.create({ data: { tenantId: tenant.id, referenceCode: `REC-${crypto.randomUUID()}`, movementType: "DELIVERY", status: "COMPLETED", vehicleId: vehicle.id, driverId: driver.id, siteId: site.id, requesterUserId: session.userId, purpose: "Dashboard tile test" } });
    const departureGateEvent = await prisma.gateEvent.create({ data: { tenantId: tenant.id, siteId: site.id, gateId: gate.id, direction: "EXIT", vehicleId: vehicle.id, driverId: driver.id, movementAuthorisationId: movement.id, securityOfficerUserId: session.userId, status: "COMPLETED", completedAt: new Date(Date.now() - 3_600_000) } });
    const returnGateEvent = await prisma.gateEvent.create({ data: { tenantId: tenant.id, siteId: site.id, gateId: gate.id, direction: "ENTRY", vehicleId: vehicle.id, driverId: driver.id, movementAuthorisationId: movement.id, securityOfficerUserId: session.userId, status: "COMPLETED", completedAt: new Date() } });
    const reconciliation = await prisma.reconciliation.create({ data: { tenantId: tenant.id, movementAuthorisationId: movement.id, departureGateEventId: departureGateEvent.id, returnGateEventId: returnGateEvent.id } });
    await prisma.reconciliationDiscrepancy.create({ data: { tenantId: tenant.id, reconciliationId: reconciliation.id, category: "TRACKER_ODOMETER_VARIANCE", severity: "HIGH", status: "OPEN", description: "Test tracker mismatch." } });
    await prisma.reconciliationDiscrepancy.create({ data: { tenantId: tenant.id, reconciliationId: reconciliation.id, category: "ODOMETER", severity: "MEDIUM", status: "OPEN", description: "Test odometer variance." } });
    await prisma.reconciliationDiscrepancy.create({ data: { tenantId: tenant.id, reconciliationId: reconciliation.id, category: "FUEL", severity: "HIGH", status: "RESOLVED", description: "Resolved fuel discrepancy — must not be counted." } });

    await createInvestigationCaseInternal(session, { title: "Test case", description: "Test description for dashboard tile coverage.", source: "RECONCILIATION_DISCREPANCY" });

    const dashboard = await getManagementDashboard(tenant.id);
    expect(dashboard?.metrics.trackerMismatchCount).toBe(1);
    expect(dashboard?.metrics.odometerFuelDiscrepancyCount).toBe(1);
    expect(dashboard?.metrics.unresolvedInvestigations).toBe(1);
  });
});

describe("Pilot V1 dashboard tiles — recent severe events resolve a vehicle registration via either relation", () => {
  it("shows the vehicle registration for a direct vehicle exception and for a gate-event exception", async () => {
    const { tenant, site, driver, vehicle, session } = await tenantFixture();
    await prisma.exception.create({ data: { tenantId: tenant.id, vehicleId: vehicle.id, severity: "CRITICAL", violationType: "UNAUTHORISED_MOVEMENT", description: "Direct vehicle exception.", raisedByUserId: session.userId } });

    const gate = await prisma.gate.create({ data: { tenantId: tenant.id, siteId: site.id, name: "Test Gate", direction: "BOTH" } });
    const movement = await prisma.movementAuthorisation.create({ data: { tenantId: tenant.id, referenceCode: `EXC-${crypto.randomUUID()}`, movementType: "DELIVERY", status: "COMPLETED", vehicleId: vehicle.id, driverId: driver.id, siteId: site.id, requesterUserId: session.userId, purpose: "Dashboard tile test" } });
    const gateEvent = await prisma.gateEvent.create({ data: { tenantId: tenant.id, siteId: site.id, gateId: gate.id, vehicleId: vehicle.id, driverId: driver.id, direction: "EXIT", status: "COMPLETED", movementAuthorisationId: movement.id, securityOfficerUserId: session.userId } });
    await prisma.exception.create({ data: { tenantId: tenant.id, gateEventId: gateEvent.id, severity: "HIGH", violationType: "UNAUTHORISED_MOVEMENT", description: "Gate-event exception.", raisedByUserId: session.userId } });

    const dashboard = await getManagementDashboard(tenant.id);
    const registrations = dashboard?.recentSevereEvents.map((e) => e.vehicleRegistration);
    expect(registrations).toContain(vehicle.registrationNumber);
    expect(dashboard?.recentSevereEvents).toHaveLength(2);
  });
});
