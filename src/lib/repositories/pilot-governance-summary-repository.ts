import "server-only";
import crypto from "node:crypto";
import { prisma } from "@/lib/db/prisma";
import { requirePermission } from "@/lib/auth/authorize";
import { recordAudit } from "@/lib/audit/record-audit";
import { getGovernanceAnalyticsDashboard } from "@/lib/repositories/analytics-dashboard-repository";
import { getGovernanceSettingValue, GOVERNANCE_SETTING_KEYS } from "@/lib/repositories/governance-settings-repository";
import { renderPilotGovernanceSummaryPdf } from "@/lib/analytics/pilot-governance-summary-pdf";
import { csvCell } from "@/lib/repositories/analytics-export-repository";
import { uploadMediaAsset, mintSignedUrlForMediaAsset } from "@/lib/repositories/media-asset-repository";
import type { AuthenticatedSession } from "@/lib/auth/session";
import type { AnalyticsFilterInput } from "@/lib/validation/analytics";

/**
 * Pilot V1 Workstream 7 — the customer-facing "Pilot Governance Summary".
 * Deliberately built as a thin composition on top of the existing
 * governanceAnalytics dashboard (analytics-dashboard-repository.ts) rather
 * than a parallel calculation engine: everything that dashboard already
 * computes for a reporting period (movement/gate/inspection/exception/
 * investigation/tracking analytics, data-quality disclosures) is reused
 * as-is. Only the handful of fields genuinely absent from that
 * movement-and-exception-focused dashboard are computed here: fleet size,
 * driver count, an approved/denied movement breakdown, and a compliance-
 * document summary (which the dashboard never touches at all).
 */
export class PilotGovernanceSummaryNotFoundError extends Error {
  constructor() { super("Pilot governance summary report not found."); this.name = "PilotGovernanceSummaryNotFoundError"; }
}

export async function getPilotGovernanceSummary(session: AuthenticatedSession, filters: AnalyticsFilterInput = {}, now = new Date()) {
  await requirePermission(session, "governanceAnalytics", "VIEW");
  const dashboard = await getGovernanceAnalyticsDashboard(session, filters, now);
  const expiryWarningDays = await getGovernanceSettingValue(session.tenantId, GOVERNANCE_SETTING_KEYS.DOCUMENT_EXPIRY_WARNING_DAYS);
  const expiryWarningDate = new Date(now.getTime() + expiryWarningDays * 86_400_000);

  const [
    fleetSize, driverCount, approvedMovements, deniedMovements,
    totalComplianceDocuments, expiredComplianceDocuments, expiringComplianceDocuments,
    unauthorisedMovementDetections,
  ] = await Promise.all([
    prisma.vehicle.count({ where: { tenantId: session.tenantId, archivedAt: null } }),
    prisma.driver.count({ where: { tenantId: session.tenantId, archivedAt: null } }),
    prisma.movementAuthorisation.count({ where: { tenantId: session.tenantId, createdAt: { gte: dashboard.period.startUtc, lt: dashboard.period.endExclusiveUtc }, status: { in: ["APPROVED", "IN_PROGRESS", "COMPLETED"] } } }),
    prisma.movementAuthorisation.count({ where: { tenantId: session.tenantId, createdAt: { gte: dashboard.period.startUtc, lt: dashboard.period.endExclusiveUtc }, status: "REJECTED" } }),
    prisma.complianceDocument.count({ where: { tenantId: session.tenantId, archivedAt: null } }),
    prisma.complianceDocument.count({ where: { tenantId: session.tenantId, archivedAt: null, expiryDate: { lt: now } } }),
    prisma.complianceDocument.count({ where: { tenantId: session.tenantId, archivedAt: null, expiryDate: { gte: now, lte: expiryWarningDate } } }),
    prisma.exception.count({ where: { tenantId: session.tenantId, raisedAt: { gte: dashboard.period.startUtc, lt: dashboard.period.endExclusiveUtc }, violationType: "UNAUTHORISED_MOVEMENT" } }),
  ]);

  return {
    tenant: dashboard.tenant,
    period: dashboard.period,
    filters: dashboard.filters,
    dataQuality: dashboard.dataQuality,
    fleet: {
      fleetSize,
      driverCount,
      trackedVehicleCount: dashboard.tracking.trackedVehicleCount,
      trackerCoveragePercent: fleetSize > 0 ? Math.round((dashboard.tracking.trackedVehicleCount / fleetSize) * 1000) / 10 : null,
    },
    movements: {
      total: dashboard.executive.totalAuthorisedMovements,
      approved: approvedMovements,
      denied: deniedMovements,
      completed: dashboard.executive.completedMovements,
      lateDepartures: dashboard.operational.lateDepartures,
      lateReturns: dashboard.operational.lateReturns,
      unauthorisedMovementDetections,
    },
    compliance: {
      totalDocuments: totalComplianceDocuments,
      expiredDocuments: expiredComplianceDocuments,
      expiringWithinWarningWindow: expiringComplianceDocuments,
      documentExpiryWarningDays: expiryWarningDays,
      checklistFailures: dashboard.operational.inspectionFailuresByCategory,
      gateOverridesAndDeniedMovements: dashboard.operational.gateOverridesAndDeniedMovements,
    },
    trackerAndDiscrepancies: {
      dataQuality: dashboard.tracking.dataQuality,
      trackedVehicleCount: dashboard.tracking.trackedVehicleCount,
      activeCount: dashboard.tracking.activeCount,
      staleOrUnavailableCount: dashboard.tracking.staleOrUnavailableCount,
      limitation: dashboard.tracking.limitation,
      discrepanciesByCategory: dashboard.operational.discrepanciesByCategory,
    },
    exceptions: {
      open: dashboard.executive.openGovernanceExceptions,
      criticalAndHigh: dashboard.executive.criticalAndHighExceptions,
      reconciliationDiscrepancies: dashboard.executive.reconciliationDiscrepancies,
    },
    investigations: dashboard.investigations,
    highRisk: {
      vehiclesWithRepeatedExceptions: dashboard.executive.vehiclesWithRepeatedExceptions,
      driversWithRepeatedReviewIndicators: dashboard.executive.driversWithRepeatedReviewIndicators,
      sitesOrGatesWithUnusualActivity: dashboard.executive.sitesOrGatesWithUnusualActivity,
      indicators: dashboard.indicators,
    },
  };
}

export type PilotGovernanceSummary = Awaited<ReturnType<typeof getPilotGovernanceSummary>>;

export async function generatePilotGovernanceSummaryCsv(session: AuthenticatedSession, filters: AnalyticsFilterInput = {}, now = new Date()) {
  await requirePermission(session, "analyticsExport", "EXPORT");
  const summary = await getPilotGovernanceSummary(session, filters, now);
  const row = (...values: unknown[]) => `${values.map(csvCell).join(",")}\r\n`;
  let csv = "﻿";
  csv += row("Section", "Metric", "Value");
  csv += row("Fleet", "Fleet size", summary.fleet.fleetSize);
  csv += row("Fleet", "Driver count", summary.fleet.driverCount);
  csv += row("Fleet", "Tracker coverage %", summary.fleet.trackerCoveragePercent ?? "Not available");
  csv += row("Movements", "Total", summary.movements.total);
  csv += row("Movements", "Approved", summary.movements.approved);
  csv += row("Movements", "Denied", summary.movements.denied);
  csv += row("Movements", "Completed", summary.movements.completed);
  csv += row("Movements", "Late departures", summary.movements.lateDepartures);
  csv += row("Movements", "Late returns", summary.movements.lateReturns);
  csv += row("Movements", "Unauthorised movement detections", summary.movements.unauthorisedMovementDetections);
  csv += row("Compliance", "Total documents", summary.compliance.totalDocuments);
  csv += row("Compliance", "Expired documents", summary.compliance.expiredDocuments);
  csv += row("Compliance", `Expiring within ${summary.compliance.documentExpiryWarningDays} days`, summary.compliance.expiringWithinWarningWindow);
  csv += row("Compliance", "Gate overrides and denied movements", summary.compliance.gateOverridesAndDeniedMovements);
  csv += row("Tracker", "Data quality", summary.trackerAndDiscrepancies.dataQuality);
  csv += row("Tracker", "Tracked vehicles", summary.trackerAndDiscrepancies.trackedVehicleCount);
  csv += row("Tracker", "Active", summary.trackerAndDiscrepancies.activeCount);
  csv += row("Tracker", "Stale or unavailable", summary.trackerAndDiscrepancies.staleOrUnavailableCount);
  csv += row("Exceptions", "Open", summary.exceptions.open);
  csv += row("Exceptions", "Critical and high", summary.exceptions.criticalAndHigh);
  csv += row("Exceptions", "Reconciliation discrepancies", summary.exceptions.reconciliationDiscrepancies);
  csv += row("Investigations", "Open (by status)", JSON.stringify(summary.investigations.byStatus));
  csv += row("Investigations", "Overdue tasks", summary.investigations.overdueTasks);
  csv += row("High risk", "Vehicles with repeated exceptions", summary.highRisk.vehiclesWithRepeatedExceptions);
  csv += row("High risk", "Drivers with repeated review indicators", summary.highRisk.driversWithRepeatedReviewIndicators);
  csv += row("High risk", "Sites/gates with unusual activity", summary.highRisk.sitesOrGatesWithUnusualActivity);
  csv += row("Data quality", "Status", summary.dataQuality.status);
  csv += row("Data quality", "Statement", summary.dataQuality.statement);
  for (const item of summary.compliance.checklistFailures) csv += row("Checklist failures by category", item.category, item.count);
  for (const item of summary.trackerAndDiscrepancies.discrepanciesByCategory) csv += row("Discrepancies by category", item.category, item.count);

  await recordAudit({ tenantId: session.tenantId, userId: session.userId, action: "pilotGovernanceSummary.csvExported", entityType: "Tenant", entityId: session.tenantId, afterValue: { filters, reportingPeriod: summary.period } });
  return { fileName: `pilot-governance-summary-${summary.period.startDate}-to-${summary.period.endDate}.csv`, csv };
}

export async function generatePilotGovernanceSummaryReport(session: AuthenticatedSession, filters: AnalyticsFilterInput = {}, now = new Date()) {
  await requirePermission(session, "analyticsExport", "EXPORT");
  const summary = await getPilotGovernanceSummary(session, filters, now);
  const user = await prisma.user.findFirst({ where: { id: session.userId, tenantId: session.tenantId }, select: { name: true } });
  const pdf = await renderPilotGovernanceSummaryPdf(summary, user?.name ?? "Authorised user", now);
  const media = await uploadMediaAsset({
    tenantId: session.tenantId,
    actorUserId: session.userId,
    ownerType: "PILOT_GOVERNANCE_SUMMARY",
    ownerId: session.tenantId,
    fileName: `pilot-governance-summary-${summary.period.startDate}-to-${summary.period.endDate}.pdf`,
    contentType: "application/pdf",
    data: pdf,
    idempotencyKey: `pilot-governance-summary:${crypto.randomUUID()}`,
    category: "GENERATED_REPORT",
  });
  await recordAudit({ tenantId: session.tenantId, userId: session.userId, action: "pilotGovernanceSummary.reportGenerated", entityType: "MediaAsset", entityId: media.id, afterValue: { filters, reportingPeriod: summary.period, dataQuality: summary.dataQuality.status } });
  return { id: media.id, fileName: media.fileName, fileSizeBytes: media.fileSizeBytes, createdAt: media.createdAt };
}

export async function getPilotGovernanceSummaryDownload(session: AuthenticatedSession, mediaAssetId: string) {
  await requirePermission(session, "analyticsExport", "EXPORT");
  const media = await prisma.mediaAsset.findFirst({ where: { id: mediaAssetId, tenantId: session.tenantId, ownerType: "PILOT_GOVERNANCE_SUMMARY", ownerId: session.tenantId } });
  if (!media) throw new PilotGovernanceSummaryNotFoundError();
  await recordAudit({ tenantId: session.tenantId, userId: session.userId, action: "pilotGovernanceSummary.reportDownloaded", entityType: "MediaAsset", entityId: media.id });
  return mintSignedUrlForMediaAsset(session.tenantId, session.userId, media.id);
}
