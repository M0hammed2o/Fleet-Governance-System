import "server-only";
import { prisma } from "@/lib/db/prisma";
import { calculateDriverGovernanceRating } from "@/lib/ratings/driver-rating";
import { getGovernanceSettingValue, GOVERNANCE_SETTING_KEYS } from "@/lib/repositories/governance-settings-repository";

export async function calculateRatingsForTenant(tenantId: string, now = new Date()) {
  const [expiryWarningDays, drivers, exceptions, failedInspections, deniedGateEvents, discrepancies, indicators] = await Promise.all([
    getGovernanceSettingValue(tenantId, GOVERNANCE_SETTING_KEYS.DOCUMENT_EXPIRY_WARNING_DAYS),
    prisma.driver.findMany({
      where: { tenantId, archivedAt: null },
      include: {
        vehicleAssignments: { where: { status: "ACTIVE", effectiveTo: null }, include: { vehicle: true }, take: 1 },
        assignedVehicles: { where: { archivedAt: null }, take: 1 },
      },
      orderBy: { name: "asc" },
    }),
    prisma.exception.findMany({ where: { tenantId, resolvedAt: null, gateEvent: { isNot: null } }, select: { severity: true, gateEvent: { select: { driverId: true } } } }),
    prisma.gateEventInspectionItem.findMany({ where: { tenantId, outcome: "FAIL" }, select: { gateEvent: { select: { driverId: true } } } }),
    prisma.gateEvent.findMany({ where: { tenantId, decision: "DENIED" }, select: { driverId: true } }),
    prisma.reconciliationDiscrepancy.findMany({
      where: { tenantId, status: "OPEN" },
      select: { reconciliation: { select: { departureGateEvent: { select: { driverId: true } }, returnGateEvent: { select: { driverId: true } } } } },
    }),
    prisma.analyticsIndicator.findMany({ where: { tenantId, subjectType: "DRIVER", status: { in: ["OPEN", "ESCALATED"] }, severity: { in: ["HIGH", "CRITICAL"] } }, select: { subjectId: true } }),
  ]);

  // Group every per-driver signal into a counts-by-driverId Map up front —
  // O(rows) once — instead of re-filtering the same exceptions/inspections/
  // discrepancies/indicators arrays for every driver in the map() below,
  // which was O(drivers × rows) and measurably dominates
  // getManagementDashboard()'s response time once a tenant has a realistic
  // (100+ driver) fleet: quadratic in-memory work, not a database cost (the
  // underlying queries are already concurrent aggregate/bounded fetches).
  function increment(map: Map<string, number>, key: string | null | undefined) {
    if (!key) return;
    map.set(key, (map.get(key) ?? 0) + 1);
  }

  const criticalExceptionsByDriver = new Map<string, number>();
  const highExceptionsByDriver = new Map<string, number>();
  for (const entry of exceptions) {
    if (entry.severity === "CRITICAL") increment(criticalExceptionsByDriver, entry.gateEvent?.driverId);
    else if (entry.severity === "HIGH") increment(highExceptionsByDriver, entry.gateEvent?.driverId);
  }
  const failedInspectionsByDriver = new Map<string, number>();
  for (const entry of failedInspections) increment(failedInspectionsByDriver, entry.gateEvent.driverId);

  const deniedGateEventsByDriver = new Map<string, number>();
  for (const entry of deniedGateEvents) increment(deniedGateEventsByDriver, entry.driverId);

  const discrepanciesByDriver = new Map<string, number>();
  for (const entry of discrepancies) {
    // A discrepancy where the same driver drove both legs must still only
    // count once for that driver — matches the original per-driver OR
    // filter's behaviour exactly.
    const driverIds = new Set([entry.reconciliation.departureGateEvent.driverId, entry.reconciliation.returnGateEvent.driverId]);
    for (const driverId of driverIds) increment(discrepanciesByDriver, driverId);
  }

  const indicatorsByDriver = new Map<string, number>();
  for (const entry of indicators) increment(indicatorsByDriver, entry.subjectId);

  return drivers.map((driver) => {
    const activeAssignment = driver.vehicleAssignments[0];
    const currentVehicle = activeAssignment?.vehicle ?? driver.assignedVehicles[0] ?? null;
    const rating = calculateDriverGovernanceRating({
      employeeNumber: driver.employeeNumber,
      contactPhone: driver.contactPhone,
      contactEmail: driver.contactEmail,
      licenceNumber: driver.licenceNumber,
      licenceExpiry: driver.licenceExpiry,
      pdpStatus: driver.pdpStatus,
      pdpExpiry: driver.pdpExpiry,
      hasCurrentVehicle: Boolean(currentVehicle),
      openCriticalExceptions: criticalExceptionsByDriver.get(driver.id) ?? 0,
      openHighExceptions: highExceptionsByDriver.get(driver.id) ?? 0,
      failedInspections: failedInspectionsByDriver.get(driver.id) ?? 0,
      deniedGateEvents: deniedGateEventsByDriver.get(driver.id) ?? 0,
      openDiscrepancies: discrepanciesByDriver.get(driver.id) ?? 0,
      seriousGovernanceIndicators: indicatorsByDriver.get(driver.id) ?? 0,
    }, now, expiryWarningDays);
    return {
      driver: { id: driver.id, name: driver.name, employeeNumber: driver.employeeNumber, portraitMediaAssetId: driver.portraitMediaAssetId, status: driver.status },
      currentVehicle: currentVehicle ? { id: currentVehicle.id, registrationNumber: currentVehicle.registrationNumber, fleetNumber: currentVehicle.fleetNumber, category: currentVehicle.category, operationalStatus: currentVehicle.operationalStatus } : null,
      rating,
    };
  });
}

export async function calculateRatingForDriver(tenantId: string, driverId: string, now = new Date()) {
  const all = await calculateRatingsForTenant(tenantId, now);
  return all.find((entry) => entry.driver.id === driverId) ?? null;
}
