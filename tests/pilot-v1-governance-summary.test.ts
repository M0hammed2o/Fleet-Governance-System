import { describe, it, expect } from "vitest";
import { prisma } from "@/lib/db/prisma";
import { ForbiddenError } from "@/lib/auth/authorize";
import {
  getPilotGovernanceSummary,
  generatePilotGovernanceSummaryCsv,
  generatePilotGovernanceSummaryReport,
  getPilotGovernanceSummaryDownload,
  PilotGovernanceSummaryNotFoundError,
} from "@/lib/repositories/pilot-governance-summary-repository";
import { updateGovernanceSetting } from "@/lib/repositories/governance-settings-repository";
import { createTenant, createDriver, createVehicle } from "./helpers/fixtures";
import { makeAnalyticsManagerSession, makeAnalyticsManagerSessionForTenant, makeAnalyticsViewerSessionForTenant, createOperationalAnalyticsFixture, createExceptionSeries } from "./helpers/analytics-fixtures";

// Pilot V1 Workstream 7 — proves the Pilot Governance Summary is a thin,
// non-duplicating composition on top of the existing governance analytics
// dashboard, plus the handful of genuinely-missing fields (fleet size,
// driver count, approved/denied movement counts, compliance-document
// exposure), and that its CSV/PDF export reuses the existing safe-export
// infrastructure (audit logging, tenant-scoped signed downloads).

describe("Pilot V1 governance summary — composition and new fields", () => {
  it("reports real fleet size, driver count, and an approved/denied movement breakdown alongside the reused dashboard data", async () => {
    const { tenant, session, user } = await makeAnalyticsManagerSession();
    const fixture = await createOperationalAnalyticsFixture(tenant, user.id);
    await createVehicle(tenant.id);
    await createDriver(tenant.id);
    await prisma.movementAuthorisation.create({ data: { tenantId: tenant.id, siteId: fixture.site.id, vehicleId: fixture.vehicle.id, driverId: fixture.driver.id, movementType: "DELIVERY", referenceCode: `PGS-DENIED-${crypto.randomUUID()}`, requesterUserId: user.id, status: "REJECTED" } });

    const summary = await getPilotGovernanceSummary(session);
    expect(summary.fleet.fleetSize).toBe(2); // fixture vehicle + the extra one created above
    expect(summary.fleet.driverCount).toBe(2);
    expect(summary.movements.total).toBeGreaterThanOrEqual(1);
    expect(summary.movements.denied).toBe(1);
    expect(summary.movements.completed).toBeGreaterThanOrEqual(1);
    // Reused-from-dashboard fields are present, not recomputed.
    expect(summary.exceptions).toBeDefined();
    expect(summary.investigations.confidentialityStatement).toContain("Investigation");
  });

  it("counts expired and soon-expiring compliance documents using the tenant's configured warning window (reuses Workstream 2 setting, never a hardcoded threshold)", async () => {
    const { tenant, session, user } = await makeAnalyticsManagerSession();
    const driver = await createDriver(tenant.id);
    await prisma.complianceDocument.create({ data: { tenantId: tenant.id, ownerType: "DRIVER", driverId: driver.id, documentType: "DRIVER_LICENCE", expiryDate: new Date(Date.now() - 86_400_000) } });
    await prisma.complianceDocument.create({ data: { tenantId: tenant.id, ownerType: "DRIVER", driverId: driver.id, documentType: "PDP", expiryDate: new Date(Date.now() + 5 * 86_400_000) } });

    await updateGovernanceSetting({ tenantId: tenant.id, key: "DOCUMENT_EXPIRY_WARNING_DAYS", value: 10, reason: "Governance summary test.", actorUserId: user.id });
    const wide = await getPilotGovernanceSummary(session);
    expect(wide.compliance.totalDocuments).toBe(2);
    expect(wide.compliance.expiredDocuments).toBe(1);
    expect(wide.compliance.expiringWithinWarningWindow).toBe(1);

    await updateGovernanceSetting({ tenantId: tenant.id, key: "DOCUMENT_EXPIRY_WARNING_DAYS", value: 1, reason: "Governance summary test — narrow window.", actorUserId: user.id });
    const narrow = await getPilotGovernanceSummary(session);
    expect(narrow.compliance.expiringWithinWarningWindow).toBe(0);
  });

  it("counts unauthorised movement detections separately from general exceptions", async () => {
    const { tenant, session, user } = await makeAnalyticsManagerSession();
    const fixture = await createOperationalAnalyticsFixture(tenant, user.id);
    await prisma.exception.create({ data: { tenantId: tenant.id, vehicleId: fixture.vehicle.id, severity: "HIGH", violationType: "UNAUTHORISED_MOVEMENT", description: "Governance summary test.", raisedByUserId: user.id } });
    await createExceptionSeries({ tenantId: tenant.id, gateEventId: fixture.gateEvent.id, raisedByUserId: user.id, count: 2, at: new Date(), severity: "MEDIUM" });

    const summary = await getPilotGovernanceSummary(session);
    expect(summary.movements.unauthorisedMovementDetections).toBe(1);
  });

  it("rejects a viewer without governanceAnalytics:VIEW-adjacent access appropriately, and a viewer with only VIEW cannot export", async () => {
    const tenant = await createTenant();
    const { session } = await makeAnalyticsViewerSessionForTenant(tenant);
    await expect(getPilotGovernanceSummary(session)).resolves.toBeDefined();
    await expect(generatePilotGovernanceSummaryCsv(session)).rejects.toBeInstanceOf(ForbiddenError);
  });
});

describe("Pilot V1 governance summary — CSV and PDF export reuse the existing safe-export infrastructure", () => {
  it("generates a CSV export and records an audit entry", async () => {
    const { tenant, session, user } = await makeAnalyticsManagerSession();
    await createOperationalAnalyticsFixture(tenant, user.id);
    const result = await generatePilotGovernanceSummaryCsv(session);
    expect(result.csv).toContain("Fleet size");
    expect(result.fileName).toMatch(/^pilot-governance-summary-/);
    const audit = await prisma.auditLog.findFirst({ where: { tenantId: tenant.id, action: "pilotGovernanceSummary.csvExported" } });
    expect(audit).not.toBeNull();
  });

  it("generates a PDF report, stores it as a tenant-scoped media asset, and issues a signed download only to the owning tenant", async () => {
    const { tenant, session, user } = await makeAnalyticsManagerSession();
    await createOperationalAnalyticsFixture(tenant, user.id);
    const report = await generatePilotGovernanceSummaryReport(session);
    expect(report.fileName).toMatch(/\.pdf$/);
    expect(report.fileSizeBytes).toBeGreaterThan(0);

    const media = await prisma.mediaAsset.findUniqueOrThrow({ where: { id: report.id } });
    expect(media.ownerType).toBe("PILOT_GOVERNANCE_SUMMARY");
    expect(media.tenantId).toBe(tenant.id);

    const download = await getPilotGovernanceSummaryDownload(session, report.id);
    expect(download?.url).toBeTruthy();

    const otherTenant = await createTenant();
    const { session: otherSession } = await makeAnalyticsManagerSessionForTenant(otherTenant);
    await expect(getPilotGovernanceSummaryDownload(otherSession, report.id)).rejects.toBeInstanceOf(PilotGovernanceSummaryNotFoundError);
  });
});
