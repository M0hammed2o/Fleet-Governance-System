import { describe, it, expect } from "vitest";
import { prisma } from "@/lib/db/prisma";
import { updateGovernanceSetting } from "@/lib/repositories/governance-settings-repository";
import { calculateDriverGovernanceRating } from "@/lib/ratings/driver-rating";
import { getMobileOwnerOverview } from "@/lib/mobile/owner-overview";
import { getSecurityDashboardData } from "@/lib/repositories/security-dashboard-repository";
import { getManagementDashboard } from "@/lib/repositories/management-dashboard-repository";
import { createTenant, createRole, createUser, createDriver, createVehicle, createSite, grantPermission } from "./helpers/fixtures";

// Pilot V1 Workstream 2 — proves LATE_RETURN_TOLERANCE_MINUTES and
// DOCUMENT_EXPIRY_WARNING_DAYS are consumed by real determination logic,
// not merely stored as inert settings. Worked examples match the product
// brief exactly: 0min tolerance/1min late -> late; 30min tolerance/20min
// late -> not late; 30min tolerance/31min late -> late.

describe("Pilot V1 — LATE_RETURN_TOLERANCE_MINUTES end-to-end", () => {
  const session = (tenantId: string, userId: string, roleId: string) => ({
    sessionId: "test-session",
    tenantId,
    userId,
    roleId,
    roleName: "Test Role",
    userStatus: "ACTIVE" as const,
    tenantStatus: "ACTIVE" as const,
  });

  async function tenantFixture() {
    const tenant = await createTenant();
    const role = await createRole(tenant.id);
    await grantPermission(role.id, "governanceAnalytics", "VIEW");
    const user = await createUser({ tenantId: tenant.id, roleId: role.id, email: `${crypto.randomUUID()}@example.test` });
    const driver = await createDriver(tenant.id);
    const vehicle = await createVehicle(tenant.id);
    const site = await createSite(tenant.id);
    return { tenant, role, user, driver, vehicle, site };
  }

  async function overdueMovement(tenantId: string, siteId: string, vehicleId: string, driverId: string, requesterUserId: string, minutesLate: number) {
    return prisma.movementAuthorisation.create({
      data: {
        tenantId,
        referenceCode: `LATE-${crypto.randomUUID()}`,
        movementType: "DELIVERY",
        status: "IN_PROGRESS",
        vehicleId,
        driverId,
        siteId,
        requesterUserId,
        expectedReturnAt: new Date(Date.now() - minutesLate * 60_000),
        purpose: "Pilot V1 late-return tolerance test",
      },
    });
  }

  it("0 minute tolerance: a return 1 minute late is overdue", async () => {
    const { tenant, user, driver, vehicle, site } = await tenantFixture();
    await updateGovernanceSetting({ tenantId: tenant.id, key: "LATE_RETURN_TOLERANCE_MINUTES", value: 0, reason: "Pilot V1 test — no grace period.", actorUserId: user.id });
    await overdueMovement(tenant.id, site.id, vehicle.id, driver.id, user.id, 1);
    const overview = await getMobileOwnerOverview(session(tenant.id, user.id, user.roleId));
    expect(overview.counts.overdue).toBe(1);
  });

  it("30 minute tolerance: a return 20 minutes late is NOT overdue", async () => {
    const { tenant, user, driver, vehicle, site } = await tenantFixture();
    await updateGovernanceSetting({ tenantId: tenant.id, key: "LATE_RETURN_TOLERANCE_MINUTES", value: 30, reason: "Pilot V1 test — 30 minute grace period.", actorUserId: user.id });
    await overdueMovement(tenant.id, site.id, vehicle.id, driver.id, user.id, 20);
    const overview = await getMobileOwnerOverview(session(tenant.id, user.id, user.roleId));
    expect(overview.counts.overdue).toBe(0);
  });

  it("30 minute tolerance: a return 31 minutes late IS overdue", async () => {
    const { tenant, user, driver, vehicle, site } = await tenantFixture();
    await updateGovernanceSetting({ tenantId: tenant.id, key: "LATE_RETURN_TOLERANCE_MINUTES", value: 30, reason: "Pilot V1 test — 30 minute grace period.", actorUserId: user.id });
    await overdueMovement(tenant.id, site.id, vehicle.id, driver.id, user.id, 31);
    const overview = await getMobileOwnerOverview(session(tenant.id, user.id, user.roleId));
    expect(overview.counts.overdue).toBe(1);
  });
});

describe("Pilot V1 — DOCUMENT_EXPIRY_WARNING_DAYS end-to-end", () => {
  it("a 30-day warning window surfaces a licence expiring in 20 days on the security dashboard", async () => {
    const tenant = await createTenant();
    const role = await createRole(tenant.id);
    const user = await createUser({ tenantId: tenant.id, roleId: role.id, email: `${crypto.randomUUID()}@example.test` });
    const driver = await createDriver(tenant.id);
    await updateGovernanceSetting({ tenantId: tenant.id, key: "DOCUMENT_EXPIRY_WARNING_DAYS", value: 30, reason: "Pilot V1 test.", actorUserId: user.id });
    await prisma.complianceDocument.create({
      data: { tenantId: tenant.id, ownerType: "DRIVER", driverId: driver.id, documentType: "DRIVER_LICENCE", expiryDate: new Date(Date.now() + 20 * 86_400_000) },
    });

    const dashboard = await getSecurityDashboardData(tenant.id);
    expect(dashboard.expiringDocuments.some((d) => d.ownerName === driver.name)).toBe(true);
  });

  it("a 45-day-out licence is hidden under a 30-day warning window but shown once the window is widened to 60 days — proves the warning is genuinely configurable, not hardcoded", async () => {
    const tenant = await createTenant();
    const role = await createRole(tenant.id);
    const user = await createUser({ tenantId: tenant.id, roleId: role.id, email: `${crypto.randomUUID()}@example.test` });
    const driver = await createDriver(tenant.id);
    await prisma.complianceDocument.create({
      data: { tenantId: tenant.id, ownerType: "DRIVER", driverId: driver.id, documentType: "DRIVER_LICENCE", expiryDate: new Date(Date.now() + 45 * 86_400_000) },
    });

    await updateGovernanceSetting({ tenantId: tenant.id, key: "DOCUMENT_EXPIRY_WARNING_DAYS", value: 30, reason: "Pilot V1 test — narrow window.", actorUserId: user.id });
    const narrow = await getSecurityDashboardData(tenant.id);
    expect(narrow.expiringDocuments.some((d) => d.ownerName === driver.name)).toBe(false);

    await updateGovernanceSetting({ tenantId: tenant.id, key: "DOCUMENT_EXPIRY_WARNING_DAYS", value: 60, reason: "Pilot V1 test — wide window.", actorUserId: user.id });
    const wide = await getSecurityDashboardData(tenant.id);
    expect(wide.expiringDocuments.some((d) => d.ownerName === driver.name)).toBe(true);
  });

  it("the management dashboard's expiringDocuments count also honours the configured warning window", async () => {
    const tenant = await createTenant();
    const role = await createRole(tenant.id);
    const user = await createUser({ tenantId: tenant.id, roleId: role.id, email: `${crypto.randomUUID()}@example.test` });
    const driver = await createDriver(tenant.id);
    await prisma.complianceDocument.create({
      data: { tenantId: tenant.id, ownerType: "DRIVER", driverId: driver.id, documentType: "DRIVER_LICENCE", expiryDate: new Date(Date.now() + 40 * 86_400_000) },
    });

    await updateGovernanceSetting({ tenantId: tenant.id, key: "DOCUMENT_EXPIRY_WARNING_DAYS", value: 30, reason: "Pilot V1 test — narrow window.", actorUserId: user.id });
    const narrow = await getManagementDashboard(tenant.id);
    expect(narrow?.metrics.expiringDocuments).toBe(0);

    await updateGovernanceSetting({ tenantId: tenant.id, key: "DOCUMENT_EXPIRY_WARNING_DAYS", value: 60, reason: "Pilot V1 test — wide window.", actorUserId: user.id });
    const wide = await getManagementDashboard(tenant.id);
    expect(wide?.metrics.expiringDocuments).toBe(1);
  });

  it("calculateDriverGovernanceRating's licence/PDP expiry warning honours the configured window (pure-function proof)", () => {
    const now = new Date("2026-01-01T00:00:00Z");
    const licenceIn45Days = new Date(now.getTime() + 45 * 86_400_000);
    const baseInput = {
      employeeNumber: "E1", contactPhone: "0800000000", contactEmail: null,
      licenceNumber: "L1", licenceExpiry: licenceIn45Days,
      pdpStatus: "NOT_REQUIRED" as const, pdpExpiry: null,
      hasCurrentVehicle: true, openCriticalExceptions: 0, openHighExceptions: 0,
      failedInspections: 0, deniedGateEvents: 0, openDiscrepancies: 0, seriousGovernanceIndicators: 0,
    };

    const narrow = calculateDriverGovernanceRating(baseInput, now, 30);
    expect(narrow.factors.some((f) => f.code === "LICENCE_EXPIRING")).toBe(false);

    const wide = calculateDriverGovernanceRating(baseInput, now, 60);
    expect(wide.factors.some((f) => f.code === "LICENCE_EXPIRING")).toBe(true);
  });
});
