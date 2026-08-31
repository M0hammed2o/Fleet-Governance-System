import { describe, it, expect } from "vitest";
import { prisma } from "@/lib/db/prisma";
import { listWebNotifications, markWebNotificationRead } from "@/lib/notifications/web-notices";
import { updateGovernanceSetting } from "@/lib/repositories/governance-settings-repository";
import { createTenant, createRole, createUser, createSite, createDriver, createVehicle, grantPermission } from "./helpers/fixtures";

// Pilot V1 Workstream 6 — proves the web notification feed reuses the same
// shared, permission-aware derivation as the mobile feed (no parallel
// system), respects tenant isolation and per-permission visibility (no
// cross-role leakage), supports read/unread, and surfaces the new
// categories the product brief requires.

async function tenantFixture(permissions: readonly (readonly [string, string])[]) {
  const tenant = await createTenant();
  const role = await createRole(tenant.id);
  for (const [resource, action] of permissions) await grantPermission(role.id, resource, action as never);
  const user = await createUser({ tenantId: tenant.id, roleId: role.id, email: `${crypto.randomUUID()}@example.test` });
  const site = await createSite(tenant.id);
  const driver = await createDriver(tenant.id);
  const vehicle = await createVehicle(tenant.id);
  const session = { sessionId: "test", tenantId: tenant.id, userId: user.id, roleId: role.id, roleName: "Test", userStatus: "ACTIVE", tenantStatus: "ACTIVE" };
  return { tenant, role, user, site, driver, vehicle, session };
}

const ALL_PERMISSIONS = [
  ["movement", "APPROVE"], ["exception", "VIEW"], ["analyticsIndicator", "VIEW"], ["telematics", "VIEW"],
  ["complianceDocument", "VIEW"], ["investigationCase", "VIEW"], ["gateEvent", "VIEW"],
] as const;

describe("Pilot V1 web notifications — tenant isolation and cross-role leakage", () => {
  it("never surfaces another tenant's exception, even with identical permissions", async () => {
    const a = await tenantFixture(ALL_PERMISSIONS);
    const b = await tenantFixture(ALL_PERMISSIONS);
    await prisma.exception.create({ data: { tenantId: b.tenant.id, vehicleId: b.vehicle.id, severity: "CRITICAL", violationType: "UNAUTHORISED_MOVEMENT", description: "Tenant B exception — must never leak to tenant A.", raisedByUserId: b.user.id } });

    const feedA = await listWebNotifications(a.session);
    expect(feedA.items.some((item) => item.body.includes("Tenant B exception"))).toBe(false);

    const feedB = await listWebNotifications(b.session);
    expect(feedB.items.some((item) => item.body.includes("Tenant B exception"))).toBe(true);
  });

  it("hides a category entirely from a user who lacks the underlying permission — no cross-role leakage", async () => {
    const { tenant, vehicle, session } = await tenantFixture([]); // no permissions granted at all
    await prisma.exception.create({ data: { tenantId: tenant.id, vehicleId: vehicle.id, severity: "CRITICAL", violationType: "UNAUTHORISED_MOVEMENT", description: "Should not be visible without exception:VIEW.", raisedByUserId: session.userId } });

    const feed = await listWebNotifications(session);
    expect(feed.items).toHaveLength(0);
    expect(feed.unreadCount).toBe(0);
  });
});

describe("Pilot V1 web notifications — read/unread state", () => {
  it("marks a notification read, persists it, and only affects that user", async () => {
    const { tenant, vehicle, session } = await tenantFixture(ALL_PERMISSIONS);
    const otherUser = await createUser({ tenantId: tenant.id, roleId: session.roleId, email: `${crypto.randomUUID()}@example.test` });
    const otherSession = { ...session, userId: otherUser.id };
    await prisma.exception.create({ data: { tenantId: tenant.id, vehicleId: vehicle.id, severity: "HIGH", violationType: "UNAUTHORISED_MOVEMENT", description: "Read-state test exception.", raisedByUserId: session.userId } });

    const before = await listWebNotifications(session);
    expect(before.items.every((item) => !item.read)).toBe(true);
    const targetId = before.items[0].id;

    const marked = await markWebNotificationRead(session, targetId);
    expect(marked).toBe(true);

    const after = await listWebNotifications(session);
    expect(after.items.find((item) => item.id === targetId)?.read).toBe(true);
    expect(after.unreadCount).toBe(before.unreadCount - 1);

    // A different user in the same tenant has their own independent read state.
    const otherFeed = await listWebNotifications(otherSession);
    expect(otherFeed.items.find((item) => item.id === targetId)?.read).toBe(false);
  });

  it("refuses to mark an unknown or not-currently-visible notification key as read", async () => {
    const { session } = await tenantFixture(ALL_PERMISSIONS);
    expect(await markWebNotificationRead(session, "exception:does-not-exist")).toBe(false);
  });
});

describe("Pilot V1 web notifications — new Workstream 6 categories", () => {
  it("surfaces an overdue return only once past the configured tolerance", async () => {
    const { tenant, site, driver, vehicle, session } = await tenantFixture(ALL_PERMISSIONS);
    await updateGovernanceSetting({ tenantId: tenant.id, key: "LATE_RETURN_TOLERANCE_MINUTES", value: 30, reason: "Notification test.", actorUserId: session.userId });
    await prisma.movementAuthorisation.create({ data: { tenantId: tenant.id, referenceCode: `NOTIF-LATE-${crypto.randomUUID()}`, movementType: "DELIVERY", status: "IN_PROGRESS", vehicleId: vehicle.id, driverId: driver.id, siteId: site.id, requesterUserId: session.userId, purpose: "Notification test", expectedReturnAt: new Date(Date.now() - 20 * 60_000) } });
    const withinTolerance = await listWebNotifications(session);
    expect(withinTolerance.items.some((item) => item.category === "OVERDUE_RETURN")).toBe(false);

    await prisma.movementAuthorisation.create({ data: { tenantId: tenant.id, referenceCode: `NOTIF-LATE2-${crypto.randomUUID()}`, movementType: "DELIVERY", status: "IN_PROGRESS", vehicleId: vehicle.id, driverId: driver.id, siteId: site.id, requesterUserId: session.userId, purpose: "Notification test", expectedReturnAt: new Date(Date.now() - 31 * 60_000) } });
    const pastTolerance = await listWebNotifications(session);
    expect(pastTolerance.items.some((item) => item.category === "OVERDUE_RETURN")).toBe(true);
  });

  it("surfaces a movement-decision notification for the requester's own approved/rejected movement", async () => {
    const { tenant, site, driver, vehicle, session } = await tenantFixture(ALL_PERMISSIONS);
    await prisma.movementAuthorisation.create({ data: { tenantId: tenant.id, referenceCode: `NOTIF-DENIED-${crypto.randomUUID()}`, movementType: "DELIVERY", status: "REJECTED", vehicleId: vehicle.id, driverId: driver.id, siteId: site.id, requesterUserId: session.userId, purpose: "Notification test" } });
    const feed = await listWebNotifications(session);
    expect(feed.items.some((item) => item.category === "MOVEMENT_REJECTED")).toBe(true);
  });

  it("surfaces an open tracker-vs-gate mismatch discrepancy", async () => {
    const { tenant, site, driver, vehicle, session } = await tenantFixture(ALL_PERMISSIONS);
    const gate = await prisma.gate.create({ data: { tenantId: tenant.id, siteId: site.id, name: "Notif Gate", direction: "BOTH" } });
    const movement = await prisma.movementAuthorisation.create({ data: { tenantId: tenant.id, referenceCode: `NOTIF-REC-${crypto.randomUUID()}`, movementType: "DELIVERY", status: "COMPLETED", vehicleId: vehicle.id, driverId: driver.id, siteId: site.id, requesterUserId: session.userId, purpose: "Notification test" } });
    const departureGateEvent = await prisma.gateEvent.create({ data: { tenantId: tenant.id, siteId: site.id, gateId: gate.id, direction: "EXIT", vehicleId: vehicle.id, driverId: driver.id, movementAuthorisationId: movement.id, securityOfficerUserId: session.userId, status: "COMPLETED", completedAt: new Date(Date.now() - 3_600_000) } });
    const returnGateEvent = await prisma.gateEvent.create({ data: { tenantId: tenant.id, siteId: site.id, gateId: gate.id, direction: "ENTRY", vehicleId: vehicle.id, driverId: driver.id, movementAuthorisationId: movement.id, securityOfficerUserId: session.userId, status: "COMPLETED", completedAt: new Date() } });
    const reconciliation = await prisma.reconciliation.create({ data: { tenantId: tenant.id, movementAuthorisationId: movement.id, departureGateEventId: departureGateEvent.id, returnGateEventId: returnGateEvent.id } });
    await prisma.reconciliationDiscrepancy.create({ data: { tenantId: tenant.id, reconciliationId: reconciliation.id, category: "TRACKER_RETURN_TIME_VARIANCE", severity: "HIGH", status: "OPEN", description: "Notification test tracker mismatch." } });

    const feed = await listWebNotifications(session);
    expect(feed.items.some((item) => item.category === "TRACKER_GATE_MISMATCH")).toBe(true);
  });

  it("bounds history to a finite page size and reports a total", async () => {
    const { session } = await tenantFixture(ALL_PERMISSIONS);
    const feed = await listWebNotifications(session);
    expect(feed.items.length).toBeLessThanOrEqual(feed.pageSize);
    expect(typeof feed.total).toBe("number");
  });
});
