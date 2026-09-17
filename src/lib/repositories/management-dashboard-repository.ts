import "server-only";
import { prisma } from "@/lib/db/prisma";
import { calculateRatingsForTenant } from "@/lib/repositories/driver-rating-repository";
import { getGovernanceSettingValue, GOVERNANCE_SETTING_KEYS } from "@/lib/repositories/governance-settings-repository";
import { getTrackerConfiguration } from "@/lib/repositories/tracker-provider-config-repository";
import { overdueCutoff, overdueMovementFilter } from "@/lib/movements/overdue";
import { getFleetStatusSummary } from "@/lib/fleet/fleet-status-summary";

const TRACKER_MISMATCH_CATEGORIES = ["TRACKER_ODOMETER_VARIANCE", "TRACKER_RETURN_TIME_VARIANCE", "TRACKER_DRIVER_MISMATCH"] as const;
const GATE_DISCREPANCY_CATEGORIES = ["ODOMETER", "FUEL"] as const;

function startOfToday(now: Date): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
}

/**
 * Composes the main tenant dashboard from existing, already-tested
 * repositories/queries rather than recomputing anything — tracker
 * provider/connection/mapping state reuses getTrackerConfiguration()
 * (tracker-provider-config-repository.ts) exactly as the tracker-config
 * admin page does, and driver ratings reuse calculateRatingsForTenant()
 * exactly as before. Pilot V1 Workstream 5.
 */
export async function getManagementDashboard(tenantId: string, now = new Date()) {
  const [expiryWarningDays, lateReturnToleranceMinutes] = await Promise.all([
    getGovernanceSettingValue(tenantId, GOVERNANCE_SETTING_KEYS.DOCUMENT_EXPIRY_WARNING_DAYS),
    getGovernanceSettingValue(tenantId, GOVERNANCE_SETTING_KEYS.LATE_RETURN_TOLERANCE_MINUTES),
  ]);
  const warningDate = new Date(now.getTime() + expiryWarningDays * 86_400_000);
  // One definition of overdue, shared with the gate queue, the dispatch list and the owner
  // summary (lib/movements/overdue.ts) — this used to be an inline copy of the same arithmetic.
  const cutoff = overdueCutoff(now, lateReturnToleranceMinutes);
  const todayStart = startOfToday(now);
  const [
    tenant, totalVehicles, activeVehicles, unavailableVehicles, totalDrivers, assignedDrivers,
    expiringDocuments, openExceptions, recentGateEvents, ratings, trackerConfiguration,
    vehiclesOut, dispatchesAwaitingApproval, overdueMovements, departuresToday, returnsToday,
    trackerMismatchCount, odometerFuelDiscrepancyCount, unresolvedInvestigations,
    highRiskVehicleIndicators, highRiskDriverIndicators, recentSevereExceptions,
    documentsNeedingReview, fleetStatus,
  ] = await Promise.all([
    prisma.tenant.findUnique({ where: { id: tenantId }, select: { name: true, demoWorkspace: true, onboardingProgress: { select: { declaredFleetSize: true, completedAt: true } } } }),
    prisma.vehicle.count({ where: { tenantId, archivedAt: null } }),
    prisma.vehicle.count({ where: { tenantId, archivedAt: null, operationalStatus: "OPERATIONAL" } }),
    prisma.vehicle.count({ where: { tenantId, archivedAt: null, operationalStatus: { not: "OPERATIONAL" } } }),
    prisma.driver.count({ where: { tenantId, archivedAt: null } }),
    prisma.driverVehicleAssignment.count({ where: { tenantId, status: "ACTIVE", effectiveTo: null } }),
    prisma.complianceDocument.count({ where: { tenantId, archivedAt: null, expiryDate: { lte: warningDate } } }),
    prisma.exception.count({ where: { tenantId, resolvedAt: null } }),
    prisma.gateEvent.findMany({
      where: { tenantId },
      orderBy: { createdAt: "desc" },
      take: 6,
      select: { id: true, direction: true, status: true, decision: true, createdAt: true, driver: { select: { name: true } }, vehicle: { select: { registrationNumber: true } }, gate: { select: { name: true } } },
    }),
    calculateRatingsForTenant(tenantId, now),
    getTrackerConfiguration(tenantId),
    prisma.movementAuthorisation.findMany({ where: { tenantId, status: "IN_PROGRESS" }, distinct: ["vehicleId"], select: { vehicleId: true } }),
    prisma.movementAuthorisation.count({ where: { tenantId, status: "SUBMITTED" } }),
    prisma.movementAuthorisation.count({ where: { tenantId, ...overdueMovementFilter(cutoff) } }),
    prisma.gateEvent.count({ where: { tenantId, direction: "EXIT", completedAt: { gte: todayStart } } }),
    prisma.gateEvent.count({ where: { tenantId, direction: "ENTRY", completedAt: { gte: todayStart } } }),
    prisma.reconciliationDiscrepancy.count({ where: { tenantId, status: "OPEN", category: { in: [...TRACKER_MISMATCH_CATEGORIES] } } }),
    prisma.reconciliationDiscrepancy.count({ where: { tenantId, status: "OPEN", category: { in: [...GATE_DISCREPANCY_CATEGORIES] } } }),
    prisma.investigationCase.count({ where: { tenantId, status: { not: "CLOSED" } } }),
    prisma.analyticsIndicator.findMany({ where: { tenantId, subjectType: "VEHICLE", severity: { in: ["HIGH", "CRITICAL"] }, status: { in: ["OPEN", "ESCALATED"] } }, distinct: ["subjectId"], select: { subjectId: true, subjectLabel: true } }),
    prisma.analyticsIndicator.findMany({ where: { tenantId, subjectType: "DRIVER", severity: { in: ["HIGH", "CRITICAL"] }, status: { in: ["OPEN", "ESCALATED"] } }, distinct: ["subjectId"], select: { subjectId: true, subjectLabel: true } }),
    prisma.exception.findMany({ where: { tenantId, resolvedAt: null, severity: { in: ["HIGH", "CRITICAL"] } }, orderBy: { raisedAt: "desc" }, take: 5, select: { id: true, severity: true, description: true, raisedAt: true, vehicle: { select: { registrationNumber: true } }, gateEvent: { select: { vehicle: { select: { registrationNumber: true } } } } } }),
    prisma.documentExtraction.count({ where: { tenantId, status: { in: ["NEEDS_REVIEW", "EXTRACTED"] } } }),
    getFleetStatusSummary(tenantId, now),
  ]);
  if (!tenant) return null;
  const declared = tenant.onboardingProgress?.declaredFleetSize ?? totalVehicles;
  return {
    tenant,
    fleetStatus,
    metrics: {
      totalVehicles,
      declaredVehicles: declared,
      outstandingVehicles: Math.max(0, declared - totalVehicles),
      activeVehicles,
      unavailableVehicles,
      vehiclesOut: vehiclesOut.length,
      totalDrivers,
      assignedDrivers,
      unassignedDrivers: Math.max(0, totalDrivers - assignedDrivers),
      expiringDocuments,
      documentExpiryWarningDays: expiryWarningDays,
      openExceptions,
      dispatchesAwaitingApproval,
      overdueMovements,
      departuresToday,
      returnsToday,
      trackerMismatchCount,
      odometerFuelDiscrepancyCount,
      unresolvedInvestigations,
      documentsNeedingReview,
    },
    trackerConfiguration,
    highRiskVehicles: highRiskVehicleIndicators.map((i) => ({ id: i.subjectId, label: i.subjectLabel })),
    highRiskDrivers: highRiskDriverIndicators.map((i) => ({ id: i.subjectId, label: i.subjectLabel })),
    recentSevereEvents: recentSevereExceptions.map((e) => ({
      id: e.id, severity: e.severity, description: e.description, raisedAt: e.raisedAt,
      vehicleRegistration: e.vehicle?.registrationNumber ?? e.gateEvent?.vehicle?.registrationNumber ?? null,
    })),
    recentGateEvents,
    ratings,
  };
}
