import { describe, it, expect } from "vitest";
import { prisma } from "@/lib/db/prisma";
import { MockTelematicsProvider } from "@/lib/telematics/mock-provider";
import { syncVehicleTelematics } from "@/lib/repositories/telematics-repository";
import {
  startGateEvent,
  moveToIdentityPending,
  verifyIdentityForGateEvent,
  beginVehicleChecks,
  recordInspectionResult,
  clearGateEvent,
  completeGateEvent,
} from "@/lib/repositories/gate-event-repository";
import { createMovement } from "@/lib/repositories/movement-repository";
import { reconcileTrackerData } from "@/lib/repositories/reconciliation-repository";
import {
  getGovernanceSettings,
  getGovernanceSettingValue,
  updateGovernanceSetting,
  GovernanceSettingUnknownKeyError,
  GovernanceSettingOutOfRangeError,
} from "@/lib/repositories/governance-settings-repository";
import {
  getTrackerConfiguration,
  selectTrackerProvider,
  TrackerProviderUnknownError,
} from "@/lib/repositories/tracker-provider-config-repository";
import { resolveTrackerProviderAdapter, NotConfiguredTrackerAdapter } from "@/lib/telematics/provider-registry";
import { createTenant, createRole, createUser, createSite, createGate, createDriver, createVehicle } from "./helpers/fixtures";

async function addSyntheticMapping(tenantId: string, vehicleId: string, userId: string) {
  return prisma.trackerVehicleMapping.create({
    data: { tenantId, vehicleId, providerId: "synthetic", providerAssetId: vehicleId, source: "SYNTHETIC", effectiveFrom: new Date("2026-01-01T00:00:00Z"), reason: "Pilot V1 test mapping.", createdByUserId: userId },
  });
}

describe("Pilot V1 — unauthorised movement detection", () => {
  it("raises a HIGH exception when the tracker reports movement with no in-progress authorised departure", async () => {
    const tenant = await createTenant();
    const role = await createRole(tenant.id);
    const user = await createUser({ tenantId: tenant.id, roleId: role.id, email: `${crypto.randomUUID()}@example.test` });
    const vehicle = await createVehicle(tenant.id);
    await addSyntheticMapping(tenant.id, vehicle.id, user.id);

    const provider = new MockTelematicsProvider();
    await syncVehicleTelematics({ tenantId: tenant.id, vehicleId: vehicle.id, actorUserId: user.id }, provider);

    const exception = await prisma.exception.findFirst({ where: { tenantId: tenant.id, vehicleId: vehicle.id, violationType: "UNAUTHORISED_MOVEMENT" } });
    expect(exception).not.toBeNull();
    expect(exception?.severity).toBe("HIGH");
    expect(exception?.gateEventId).toBeNull();
    expect(exception?.resolvedAt).toBeNull();
  });

  it("does not raise an unauthorised-movement exception once an authorised movement is in progress", async () => {
    const tenant = await createTenant();
    const role = await createRole(tenant.id);
    const user = await createUser({ tenantId: tenant.id, roleId: role.id, email: `${crypto.randomUUID()}@example.test` });
    const site = await createSite(tenant.id);
    const driver = await createDriver(tenant.id);
    const vehicle = await createVehicle(tenant.id);
    await addSyntheticMapping(tenant.id, vehicle.id, user.id);

    const movement = await createMovement({ tenantId: tenant.id, siteId: site.id, vehicleId: vehicle.id, driverId: driver.id, movementType: "DELIVERY", requesterUserId: user.id });
    await prisma.movementAuthorisation.update({ where: { id: movement.id }, data: { status: "IN_PROGRESS" } });

    const provider = new MockTelematicsProvider();
    await syncVehicleTelematics({ tenantId: tenant.id, vehicleId: vehicle.id, actorUserId: user.id }, provider);

    const exception = await prisma.exception.findFirst({ where: { tenantId: tenant.id, vehicleId: vehicle.id, violationType: "UNAUTHORISED_MOVEMENT" } });
    expect(exception).toBeNull();
  });
});

describe("Pilot V1 — tracker reconciliation backfill", () => {
  async function fullTemplate(tenantId: string) {
    return prisma.inspectionTemplate.create({
      data: {
        tenantId,
        name: `Tracker Recon Template ${crypto.randomUUID()}`,
        version: 1,
        isActive: true,
        items: { create: [{ section: "OPERATIONAL_INFO", label: "Odometer reading recorded", sortOrder: 0, responseType: "READING", unit: "km" }] },
      },
      include: { items: true },
    });
  }

  async function runLeg(tenantId: string, movementId: string, gateId: string, officerId: string, direction: "ENTRY" | "EXIT", templateId: string, items: { id: string; label: string }[], odometer: string) {
    const gateEvent = await startGateEvent({ tenantId, movementAuthorisationId: movementId, gateId, direction, securityOfficerUserId: officerId });
    await prisma.gateEvent.update({ where: { id: gateEvent!.id }, data: { inspectionTemplateId: templateId } });
    await moveToIdentityPending(tenantId, gateEvent!.id, officerId);
    await verifyIdentityForGateEvent(tenantId, gateEvent!.id, officerId, "normal-capture");
    await beginVehicleChecks(tenantId, gateEvent!.id, officerId);
    for (const item of items) {
      await recordInspectionResult({ tenantId, gateEventId: gateEvent!.id, inspectionItemId: item.id, actorUserId: officerId, outcome: "PASS", readingValue: odometer });
    }
    await clearGateEvent({ tenantId, gateEventId: gateEvent!.id, actorUserId: officerId, reason: "All checks passed" });
    return completeGateEvent(tenantId, gateEvent!.id, officerId);
  }

  async function reconciledPairWithTracker() {
    const tenant = await createTenant();
    const role = await createRole(tenant.id);
    const requester = await createUser({ tenantId: tenant.id, roleId: role.id, email: `${crypto.randomUUID()}@example.test` });
    const officer = await createUser({ tenantId: tenant.id, roleId: role.id, email: `${crypto.randomUUID()}@example.test` });
    const site = await createSite(tenant.id);
    const gateOut = await createGate(tenant.id, site.id, "Exit Gate");
    const gateIn = await createGate(tenant.id, site.id, "Entry Gate");
    const driver = await createDriver(tenant.id);
    const vehicle = await createVehicle(tenant.id);
    const template = await fullTemplate(tenant.id);

    const movement = await createMovement({ tenantId: tenant.id, siteId: site.id, vehicleId: vehicle.id, driverId: driver.id, movementType: "DELIVERY", requesterUserId: requester.id });
    await prisma.movementAuthorisation.update({ where: { id: movement.id }, data: { status: "APPROVED" } });

    const departure = await runLeg(tenant.id, movement.id, gateOut.id, officer.id, "EXIT", template.id, template.items, "1000");
    const returnEvent = await runLeg(tenant.id, movement.id, gateIn.id, officer.id, "ENTRY", template.id, template.items, "1100");

    const reconciliation = await prisma.reconciliation.findFirstOrThrow({ where: { tenantId: tenant.id, movementAuthorisationId: movement.id } });
    return { tenant, officer, driver, vehicle, movement, departure: departure!, returnEvent: returnEvent!, reconciliation };
  }

  it("marks trackerDataAvailable false when no telematics data exists at build time (never fabricates a match)", async () => {
    const { tenant, reconciliation } = await reconciledPairWithTracker();
    const fresh = await prisma.reconciliation.findUniqueOrThrow({ where: { id: reconciliation.id } });
    expect(fresh.tenantId).toBe(tenant.id);
    expect(fresh.trackerDataAvailable).toBe(false);
    expect(fresh.trackerReconciledAt).not.toBeNull();
  });

  it("backfills tracker discrepancies once telematics data becomes available, and raises a HIGH exception on the return gate event", async () => {
    const { tenant, returnEvent, vehicle, reconciliation } = await reconciledPairWithTracker();

    // Simulate tracker data arriving late — well outside the original build's
    // window (e.g. a delayed sync), matching the odometer-variance example
    // from the product brief (86,675 gate vs 86,741 tracker -> 66km variance).
    await prisma.telematicsEvent.create({
      data: {
        tenantId: tenant.id,
        vehicleId: vehicle.id,
        source: "SYNTHETIC",
        odometerKm: 1166,
        recordedAt: returnEvent.completedAt!,
        receivedAt: new Date(),
        normalizedAt: new Date(),
        freshness: "FRESH",
        mappingState: "MAPPED",
        isSynthetic: true,
      },
    });

    // Reset the idempotency guard to simulate "tracker data arrived after the
    // first (data-unavailable) pass" — a real backfill job would only do
    // this for reconciliations whose trackerDataAvailable is still false.
    await prisma.reconciliation.update({ where: { id: reconciliation.id }, data: { trackerReconciledAt: null } });

    await reconcileTrackerData({ tenantId: tenant.id, reconciliationId: reconciliation.id, actorUserId: null });

    const updated = await prisma.reconciliation.findUniqueOrThrow({ where: { id: reconciliation.id }, include: { discrepancies: true } });
    expect(updated.trackerDataAvailable).toBe(true);
    const odometerDiscrepancy = updated.discrepancies.find((d) => d.category === "TRACKER_ODOMETER_VARIANCE");
    expect(odometerDiscrepancy).toBeDefined();
    expect(odometerDiscrepancy?.severity).toBe("HIGH");

    const exception = await prisma.exception.findFirst({ where: { tenantId: tenant.id, gateEventId: returnEvent.id, description: odometerDiscrepancy!.description } });
    expect(exception).not.toBeNull();
    expect(exception?.severity).toBe("HIGH");
  });

  it("is idempotent — calling reconcileTrackerData twice does not duplicate discrepancies", async () => {
    const { tenant, reconciliation } = await reconciledPairWithTracker();
    await reconcileTrackerData({ tenantId: tenant.id, reconciliationId: reconciliation.id, actorUserId: null });
    const after = await prisma.reconciliationDiscrepancy.count({ where: { reconciliationId: reconciliation.id } });
    expect(after).toBe(0); // no tracker data existed, so nothing was created, and the second call below must not error or change that
    await reconcileTrackerData({ tenantId: tenant.id, reconciliationId: reconciliation.id, actorUserId: null });
    const stillAfter = await prisma.reconciliationDiscrepancy.count({ where: { reconciliationId: reconciliation.id } });
    expect(stillAfter).toBe(0);
  });
});

describe("Pilot V1 — governance settings repository", () => {
  it("returns conservative defaults matching the engine's original hard-coded behaviour for an unconfigured tenant", async () => {
    const tenant = await createTenant();
    const settings = await getGovernanceSettings(tenant.id);
    const odometer = settings.find((s) => s.key === "ODOMETER_VARIANCE_TOLERANCE_PERCENT");
    expect(odometer?.value).toBe(15);
    expect(odometer?.isDefault).toBe(true);
    const fuel = await getGovernanceSettingValue(tenant.id, "FUEL_DROP_THRESHOLD_PERCENT");
    expect(fuel).toBe(75);
  });

  it("supersedes rather than mutates on update, and validates range", async () => {
    const tenant = await createTenant();
    const role = await createRole(tenant.id);
    const user = await createUser({ tenantId: tenant.id, roleId: role.id, email: `${crypto.randomUUID()}@example.test` });

    await updateGovernanceSetting({ tenantId: tenant.id, key: "ODOMETER_VARIANCE_TOLERANCE_PERCENT", value: 25, reason: "Longer routes for this customer.", actorUserId: user.id });
    const value = await getGovernanceSettingValue(tenant.id, "ODOMETER_VARIANCE_TOLERANCE_PERCENT");
    expect(value).toBe(25);

    const rows = await prisma.tenantGovernanceSetting.findMany({ where: { tenantId: tenant.id, key: "ODOMETER_VARIANCE_TOLERANCE_PERCENT" } });
    expect(rows).toHaveLength(1);
    expect(rows[0].supersededAt).toBeNull();

    await updateGovernanceSetting({ tenantId: tenant.id, key: "ODOMETER_VARIANCE_TOLERANCE_PERCENT", value: 30, reason: "Further adjustment.", actorUserId: user.id });
    const rowsAfterSecondChange = await prisma.tenantGovernanceSetting.findMany({ where: { tenantId: tenant.id, key: "ODOMETER_VARIANCE_TOLERANCE_PERCENT" }, orderBy: { createdAt: "asc" } });
    expect(rowsAfterSecondChange).toHaveLength(2);
    expect(rowsAfterSecondChange[0].supersededAt).not.toBeNull();
    expect(rowsAfterSecondChange[1].supersededAt).toBeNull();
  });

  it("rejects an unknown key and an out-of-range value", async () => {
    const tenant = await createTenant();
    const role = await createRole(tenant.id);
    const user = await createUser({ tenantId: tenant.id, roleId: role.id, email: `${crypto.randomUUID()}@example.test` });
    await expect(
      updateGovernanceSetting({ tenantId: tenant.id, key: "NOT_A_REAL_KEY", value: 10, reason: "test", actorUserId: user.id }),
    ).rejects.toBeInstanceOf(GovernanceSettingUnknownKeyError);
    await expect(
      updateGovernanceSetting({ tenantId: tenant.id, key: "FUEL_DROP_THRESHOLD_PERCENT", value: 500, reason: "test", actorUserId: user.id }),
    ).rejects.toBeInstanceOf(GovernanceSettingOutOfRangeError);
  });
});

describe("Pilot V1 — tracker provider registry and configuration", () => {
  it("resolves synthetic to a real working adapter and every unimplemented real provider to a fail-closed stub", async () => {
    const synthetic = resolveTrackerProviderAdapter("synthetic");
    expect(synthetic).not.toBeInstanceOf(NotConfiguredTrackerAdapter);

    for (const provider of ["ctrack", "netstar", "mix-powerfleet", "cartrack", "tracker", "custom"]) {
      const adapter = resolveTrackerProviderAdapter(provider);
      expect(adapter).toBeInstanceOf(NotConfiguredTrackerAdapter);
      expect(adapter.capabilities().size).toBe(0);
      await expect(adapter.healthCheck({} as never, {} as never)).resolves.toBe(false);
      await expect(
        adapter.latestPosition({ tenantId: "t", connectionId: "c", providerId: provider, customerAuthorizationReference: "r", credentialVersion: 1 }, "asset-1", { correlationId: "x", signal: new AbortController().signal }),
      ).rejects.toThrow(/not configured/i);
    }
  });

  it("never reports CONNECTED merely because a real provider name was selected", async () => {
    const tenant = await createTenant();
    const role = await createRole(tenant.id);
    const user = await createUser({ tenantId: tenant.id, roleId: role.id, email: `${crypto.randomUUID()}@example.test` });

    const withoutCredentials = await selectTrackerProvider({ tenantId: tenant.id, provider: "ctrack", credentialsConfigured: false, actorUserId: user.id });
    expect(withoutCredentials.connectionState).toBe("AWAITING_CREDENTIALS");

    const withCredentials = await selectTrackerProvider({ tenantId: tenant.id, provider: "ctrack", credentialsConfigured: true, actorUserId: user.id });
    // Credentials configured but no real adapter built yet -> honestly UNAVAILABLE, never CONNECTED.
    expect(withCredentials.connectionState).toBe("UNAVAILABLE");
  });

  it("reports NOT_CONFIGURED when no provider has ever been selected", async () => {
    const tenant = await createTenant();
    const configuration = await getTrackerConfiguration(tenant.id);
    expect(configuration.provider).toBe("disabled");
    expect(configuration.connectionState).toBe("NOT_CONFIGURED");
  });

  it("reports MAPPING_REQUIRED for synthetic once selected against an unmapped vehicle", async () => {
    const tenant = await createTenant();
    const role = await createRole(tenant.id);
    const user = await createUser({ tenantId: tenant.id, roleId: role.id, email: `${crypto.randomUUID()}@example.test` });
    await createVehicle(tenant.id);

    const configuration = await selectTrackerProvider({ tenantId: tenant.id, provider: "synthetic", credentialsConfigured: false, actorUserId: user.id });
    expect(configuration.connectionState).toBe("MAPPING_REQUIRED");
    expect(configuration.unmappedVehicleCount).toBe(1);
  });

  it("rejects an unrecognised provider name", async () => {
    const tenant = await createTenant();
    const role = await createRole(tenant.id);
    const user = await createUser({ tenantId: tenant.id, roleId: role.id, email: `${crypto.randomUUID()}@example.test` });
    await expect(
      selectTrackerProvider({ tenantId: tenant.id, provider: "not-a-real-provider", credentialsConfigured: false, actorUserId: user.id }),
    ).rejects.toBeInstanceOf(TrackerProviderUnknownError);
  });
});
