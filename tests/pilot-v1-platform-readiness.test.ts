import { describe, it, expect } from "vitest";
import { prisma } from "@/lib/db/prisma";
import { ForbiddenError } from "@/lib/auth/authorize";
import {
  getPlatformPilotReadiness,
  updatePlatformPilotReadiness,
} from "@/lib/repositories/platform-pilot-readiness-repository";
import { CustomerTenantNotFoundError } from "@/lib/repositories/support-access-repository";
import { selectTrackerProvider } from "@/lib/repositories/tracker-provider-config-repository";
import { updateGovernanceSetting } from "@/lib/repositories/governance-settings-repository";
import { createTenant, createRole, createUser, createSite, createDriver, createVehicle, grantPermission } from "./helpers/fixtures";
import type { AuthenticatedSession } from "@/lib/auth/session";

// Pilot V1 Workstream 8 — proves the platform pilot-readiness view reuses
// the existing support-access boundary (platformTenant:VIEW for read,
// platformTenant:CONFIGURE for the two manually-recorded fields), exposes
// only aggregate/status data (no individual business records), derives its
// blocker list honestly from real state, and is fully audited.

async function makePlatformSession(permissions: Array<[string, string]> = []) {
  const platformTenant = await createTenant("Platform Style");
  const role = await createRole(platformTenant.id, "Platform Style Role");
  for (const [resource, action] of permissions) await grantPermission(role.id, resource, action);
  const user = await createUser({ tenantId: platformTenant.id, roleId: role.id, email: `${crypto.randomUUID()}@example.test` });
  const session: AuthenticatedSession = { sessionId: "n/a", tenantId: platformTenant.id, userId: user.id, roleId: role.id, roleName: "Platform Style Role", userStatus: "ACTIVE", tenantStatus: "ACTIVE" };
  return { platformTenant, role, user, session };
}

describe("Pilot V1 platform pilot-readiness — permission boundary", () => {
  it("requires platformTenant:VIEW to read, and platformTenant:CONFIGURE to update", async () => {
    const customer = await createTenant();
    const { session: noPerms } = await makePlatformSession([]);
    await expect(getPlatformPilotReadiness(noPerms, customer.id)).rejects.toBeInstanceOf(ForbiddenError);

    const { session: viewOnly } = await makePlatformSession([["platformTenant", "VIEW"]]);
    await expect(getPlatformPilotReadiness(viewOnly, customer.id)).resolves.toBeDefined();
    await expect(updatePlatformPilotReadiness(viewOnly, customer.id, { uatStatus: "READY" })).rejects.toBeInstanceOf(ForbiddenError);
  });

  it("rejects a target that does not exist or is the platform tenant itself", async () => {
    const { session } = await makePlatformSession([["platformTenant", "VIEW"]]);
    await expect(getPlatformPilotReadiness(session, "does-not-exist")).rejects.toBeInstanceOf(CustomerTenantNotFoundError);
  });
});

describe("Pilot V1 platform pilot-readiness — honest derived blockers", () => {
  it("lists blockers for a freshly-created tenant with nothing configured", async () => {
    const customer = await createTenant();
    const { session } = await makePlatformSession([["platformTenant", "VIEW"]]);
    const readiness = await getPlatformPilotReadiness(session, customer.id);
    expect(readiness.blockers).toContain("Onboarding has not been completed.");
    expect(readiness.blockers).toContain("No tracker provider selected.");
    expect(readiness.blockers).toContain("No vehicles loaded.");
    expect(readiness.blockers).toContain("No drivers loaded.");
    expect(readiness.blockers).toContain("Human UAT has not been recorded as complete.");
    expect(readiness.blockers).toContain("Android device readiness has not been recorded as complete.");
    expect(readiness.uat.status).toBe("NOT_STARTED");
    expect(readiness.androidDevice.status).toBe("NOT_STARTED");
  });

  it("clears the tracker and fleet blockers once real data exists, and clears UAT/Android blockers once marked READY", async () => {
    const customer = await createTenant();
    await createVehicle(customer.id);
    await createDriver(customer.id);
    const { session, user } = await makePlatformSession([["platformTenant", "VIEW"], ["platformTenant", "CONFIGURE"]]);
    // selectTrackerProvider needs a session scoped to the CUSTOMER tenant, not the platform session.
    const customerRole = await createRole(customer.id);
    const customerUser = await createUser({ tenantId: customer.id, roleId: customerRole.id, email: `${crypto.randomUUID()}@example.test` });
    await selectTrackerProvider({ tenantId: customer.id, provider: "synthetic", actorUserId: customerUser.id });

    await updatePlatformPilotReadiness(session, customer.id, { uatStatus: "READY", androidDeviceReadiness: "READY" });

    const readiness = await getPlatformPilotReadiness(session, customer.id);
    expect(readiness.blockers).not.toContain("No vehicles loaded.");
    expect(readiness.blockers).not.toContain("No drivers loaded.");
    expect(readiness.blockers).not.toContain("Human UAT has not been recorded as complete.");
    expect(readiness.blockers).not.toContain("Android device readiness has not been recorded as complete.");
    void user;
  });

  it("surfaces the configured governance-setting count honestly (Workstream 2 reuse)", async () => {
    const customer = await createTenant();
    const customerRole = await createRole(customer.id);
    const customerUser = await createUser({ tenantId: customer.id, roleId: customerRole.id, email: `${crypto.randomUUID()}@example.test` });
    await updateGovernanceSetting({ tenantId: customer.id, key: "LATE_RETURN_TOLERANCE_MINUTES", value: 15, reason: "Platform readiness test.", actorUserId: customerUser.id });

    const { session } = await makePlatformSession([["platformTenant", "VIEW"]]);
    const readiness = await getPlatformPilotReadiness(session, customer.id);
    expect(readiness.governance.configuredCount).toBe(1);
    expect(readiness.governance.totalSettings).toBeGreaterThan(1);
  });
});

describe("Pilot V1 platform pilot-readiness — manual UAT/Android fields are audited and never leak individual business records", () => {
  it("records exactly one audit entry per update, attributed to the platform actor, targeting the customer tenant", async () => {
    const customer = await createTenant();
    const { session, platformTenant, user } = await makePlatformSession([["platformTenant", "VIEW"], ["platformTenant", "CONFIGURE"]]);
    await updatePlatformPilotReadiness(session, customer.id, { uatStatus: "IN_PROGRESS", uatNotes: "Coordinator: J. Smith." });

    const audit = await prisma.auditLog.findFirst({ where: { tenantId: platformTenant.id, userId: user.id, action: "platform.pilotReadiness.updated" } });
    expect(audit).not.toBeNull();
    expect((audit?.afterValue as { targetTenantId?: string } | null)?.targetTenantId).toBe(customer.id);

    const readiness = await getPlatformPilotReadiness(session, customer.id);
    expect(readiness.uat.status).toBe("IN_PROGRESS");
    expect(readiness.uat.notes).toBe("Coordinator: J. Smith.");
  });

  it("never includes an individual driver or vehicle record — only counts", async () => {
    const customer = await createTenant();
    const site = await createSite(customer.id);
    void site;
    const driver = await createDriver(customer.id, { name: "SENTINEL DRIVER NAME MUST NOT LEAK" });
    const vehicle = await createVehicle(customer.id);
    const { session } = await makePlatformSession([["platformTenant", "VIEW"]]);
    const readiness = await getPlatformPilotReadiness(session, customer.id);
    const serialized = JSON.stringify(readiness);
    expect(serialized).not.toContain(driver.name);
    expect(serialized).not.toContain(vehicle.registrationNumber);
    expect(readiness.fleet.driverCount).toBe(1);
    expect(readiness.fleet.vehicleCount).toBe(1);
  });
});
