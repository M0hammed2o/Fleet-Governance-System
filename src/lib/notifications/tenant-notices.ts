import "server-only";
import { prisma } from "@/lib/db/prisma";
import { tenantWhere } from "@/lib/db/tenant-scope";
import { hasPermission } from "@/lib/auth/authorize";
import { getGovernanceSettingValue, GOVERNANCE_SETTING_KEYS } from "@/lib/repositories/governance-settings-repository";
import type { AuthenticatedSession } from "@/lib/auth/session";
import type { Prisma } from "@/generated/prisma/client";

/**
 * Shared, permission-aware notification derivation — every notice is
 * computed live from real tenant-scoped records, never stored/fabricated.
 * Both the mobile feed (lib/mobile/notifications.ts) and the web feed
 * (this directory's web-notices.ts, Pilot V1 Workstream 6) call
 * buildTenantNotices() so the two channels never drift into two different
 * definitions of "what counts as a notification." Read/unread state is
 * tracked per (tenant, user, notificationKey) in MobileNotificationState —
 * despite its name, that table is the shared read-state store for both
 * channels (renaming it would be a needless migration for a table that is
 * already channel-agnostic by design).
 */
export interface TenantNotice {
  id: string;
  category: string;
  severity: "INFO" | "WARNING" | "HIGH" | "CRITICAL";
  title: string;
  body: string;
  occurredAt: string;
  // The mobile app (separate React/Vite/Capacitor codebase) and this
  // Next.js web app have entirely different route namespaces (mobile:
  // /owner/..., /guard/...; web: /admin/..., /gate/..., /investigations/...,
  // /analytics/...) — a single deepLink field would be wrong for one channel
  // or the other, so each notice carries both, and each channel's listX()
  // function picks the one that applies to it.
  mobileDeepLink: string | null;
  webDeepLink: string | null;
}

export async function buildTenantNotices(session: AuthenticatedSession): Promise<TenantNotice[]> {
  const [
    canApproveMovement, canViewExceptions, canViewAnalytics, canViewTelematics,
    canViewCompliance, canViewInvestigations, canViewInspections,
  ] = await Promise.all([
    hasPermission(session, "movement", "APPROVE"),
    hasPermission(session, "exception", "VIEW"),
    hasPermission(session, "analyticsIndicator", "VIEW"),
    hasPermission(session, "telematics", "VIEW"),
    hasPermission(session, "complianceDocument", "VIEW"),
    hasPermission(session, "investigationCase", "VIEW"),
    hasPermission(session, "gateEvent", "VIEW"),
  ]);

  const [lateReturnToleranceMinutes, expiryWarningDays] = await Promise.all([
    getGovernanceSettingValue(session.tenantId, GOVERNANCE_SETTING_KEYS.LATE_RETURN_TOLERANCE_MINUTES),
    getGovernanceSettingValue(session.tenantId, GOVERNANCE_SETTING_KEYS.DOCUMENT_EXPIRY_WARNING_DAYS),
  ]);
  const overdueCutoff = new Date(Date.now() - lateReturnToleranceMinutes * 60_000);
  const expiryWarningDate = new Date(Date.now() + expiryWarningDays * 86_400_000);

  const [
    movementsAwaitingApproval, myDecidedMovements, exceptions, indicators, staleVehicles,
    overdueMovements, expiringDocuments, failedInspections, trackerMismatches, assignedCases,
  ] = await Promise.all([
    canApproveMovement
      ? prisma.movementAuthorisation.findMany({ where: tenantWhere(session.tenantId, { status: "SUBMITTED" } satisfies Prisma.MovementAuthorisationWhereInput), orderBy: { updatedAt: "desc" }, take: 50, select: { id: true, referenceCode: true, updatedAt: true } })
      : Promise.resolve([]),
    prisma.movementAuthorisation.findMany({ where: tenantWhere(session.tenantId, { requesterUserId: session.userId, status: { in: ["APPROVED", "REJECTED"] } } satisfies Prisma.MovementAuthorisationWhereInput), orderBy: { updatedAt: "desc" }, take: 20, select: { id: true, referenceCode: true, status: true, updatedAt: true } }),
    canViewExceptions
      ? prisma.exception.findMany({ where: tenantWhere(session.tenantId, { resolvedAt: null } satisfies Prisma.ExceptionWhereInput), orderBy: { raisedAt: "desc" }, take: 50, select: { id: true, description: true, severity: true, raisedAt: true, gateEventId: true, vehicleId: true, violationType: true } })
      : Promise.resolve([]),
    canViewAnalytics
      ? prisma.analyticsIndicator.findMany({ where: tenantWhere(session.tenantId, { status: { not: "DISMISSED" } } satisfies Prisma.AnalyticsIndicatorWhereInput), orderBy: { lastDetectedAt: "desc" }, take: 50, select: { id: true, title: true, severity: true, lastDetectedAt: true } })
      : Promise.resolve([]),
    canViewTelematics
      ? prisma.vehicle.findMany({ where: tenantWhere(session.tenantId, { archivedAt: null, OR: [{ gpsStatus: "INACTIVE" }, { gpsLastCommunicationAt: null }] } satisfies Prisma.VehicleWhereInput), orderBy: { updatedAt: "desc" }, take: 30, select: { id: true, registrationNumber: true, updatedAt: true } })
      : Promise.resolve([]),
    canApproveMovement
      ? prisma.movementAuthorisation.findMany({ where: tenantWhere(session.tenantId, { status: "IN_PROGRESS", expectedReturnAt: { lt: overdueCutoff } } satisfies Prisma.MovementAuthorisationWhereInput), orderBy: { expectedReturnAt: "asc" }, take: 30, select: { id: true, referenceCode: true, expectedReturnAt: true } })
      : Promise.resolve([]),
    canViewCompliance
      ? prisma.complianceDocument.findMany({ where: tenantWhere(session.tenantId, { archivedAt: null, expiryDate: { lte: expiryWarningDate } } satisfies Prisma.ComplianceDocumentWhereInput), orderBy: { expiryDate: "asc" }, take: 30, select: { id: true, documentType: true, expiryDate: true, driver: { select: { name: true } }, vehicle: { select: { registrationNumber: true } } } })
      : Promise.resolve([]),
    canViewInspections
      ? prisma.gateEventInspectionItem.findMany({ where: { tenantId: session.tenantId, outcome: "FAIL" }, orderBy: { recordedAt: "desc" }, take: 20, select: { id: true, recordedAt: true, inspectionItem: { select: { label: true } }, gateEvent: { select: { vehicle: { select: { registrationNumber: true } } } } } })
      : Promise.resolve([]),
    canViewExceptions
      ? prisma.reconciliationDiscrepancy.findMany({ where: { tenantId: session.tenantId, status: "OPEN", category: { in: ["TRACKER_ODOMETER_VARIANCE", "TRACKER_RETURN_TIME_VARIANCE", "TRACKER_DRIVER_MISMATCH"] } }, orderBy: { createdAt: "desc" }, take: 20, select: { id: true, category: true, description: true, createdAt: true } })
      : Promise.resolve([]),
    canViewInvestigations
      ? prisma.investigationCase.findMany({ where: tenantWhere(session.tenantId, { caseOwnerUserId: session.userId, status: { notIn: ["CLOSED"] } } satisfies Prisma.InvestigationCaseWhereInput), orderBy: { updatedAt: "desc" }, take: 20, select: { id: true, caseNumber: true, title: true, priority: true, status: true, updatedAt: true } })
      : Promise.resolve([]),
  ]);

  const notices: TenantNotice[] = [
    ...movementsAwaitingApproval.map((item) => ({
      id: `movement-approval:${item.id}`, category: "MOVEMENT_AWAITING_APPROVAL", severity: "WARNING" as const,
      title: "Movement awaiting approval", body: `Movement ${item.referenceCode} requires an authorized decision.`,
      occurredAt: item.updatedAt.toISOString(), mobileDeepLink: `/owner/movements/${item.id}`, webDeepLink: `/admin/movements/${item.id}`,
    })),
    ...myDecidedMovements.map((item) => ({
      id: `movement-decision:${item.id}`, category: item.status === "APPROVED" ? "MOVEMENT_APPROVED" : "MOVEMENT_REJECTED", severity: item.status === "APPROVED" ? "INFO" as const : "WARNING" as const,
      title: item.status === "APPROVED" ? "Movement approved" : "Movement denied", body: `Movement ${item.referenceCode} was ${item.status.toLowerCase()}.`,
      occurredAt: item.updatedAt.toISOString(), mobileDeepLink: `/owner/movements/${item.id}`, webDeepLink: `/admin/movements/${item.id}`,
    })),
    ...exceptions.map((item) => {
      // Telematics/policy-violation exceptions (Phase 6, this vehicle-scoped
      // instead of gate-event-scoped) are a distinct category from a
      // gate-raised exception — "Open gate exception" would be a wrong label
      // for e.g. a stop-dwell or geofence violation, and Phase 8's WhatsApp
      // routing needs to tell them apart.
      const isStopViolation = item.violationType?.startsWith("STOPPED_") || item.violationType === "ENGINE_OFF_DURING_ACTIVE_DISPATCH";
      const isOtherPolicyViolation = Boolean(item.violationType) && !isStopViolation;
      const category = isStopViolation ? "UNEXPECTED_STOP" : isOtherPolicyViolation ? "VEHICLE_POLICY_VIOLATION" : "GATE_EXCEPTION";
      const title = isStopViolation ? "Unexpected stop" : isOtherPolicyViolation ? "Vehicle policy violation" : "Open gate exception";
      return {
        id: `exception:${item.id}`, category,
        severity: item.severity === "CRITICAL" ? "CRITICAL" as const : item.severity === "HIGH" ? "HIGH" as const : "WARNING" as const,
        title, body: item.description.slice(0, 180),
        occurredAt: item.raisedAt.toISOString(),
        mobileDeepLink: item.gateEventId ? `/guard/events/${item.gateEventId}` : item.vehicleId ? `/owner/vehicles/${item.vehicleId}` : null,
        webDeepLink: item.gateEventId ? `/gate/events/${item.gateEventId}` : item.vehicleId ? `/admin/vehicles/${item.vehicleId}` : null,
      };
    }),
    ...indicators.map((item) => ({
      id: `indicator:${item.id}`, category: "GOVERNANCE_INDICATOR",
      severity: item.severity === "CRITICAL" ? "CRITICAL" as const : item.severity === "HIGH" ? "HIGH" as const : "INFO" as const,
      title: "Governance indicator", body: item.title,
      occurredAt: item.lastDetectedAt.toISOString(), mobileDeepLink: `/owner/indicators/${item.id}`, webDeepLink: `/analytics/indicators/${item.id}`,
    })),
    ...staleVehicles.map((item) => ({
      id: `tracker:${item.id}`, category: "TRACKER_UNAVAILABLE", severity: "WARNING" as const,
      title: "Tracker unavailable", body: `Tracker availability for ${item.registrationNumber} requires review; unavailability is not wrongdoing.`,
      occurredAt: item.updatedAt.toISOString(), mobileDeepLink: `/owner/vehicles/${item.id}`, webDeepLink: `/admin/vehicles/${item.id}`,
    })),
    ...overdueMovements.map((item) => ({
      id: `overdue-return:${item.id}`, category: "OVERDUE_RETURN", severity: "HIGH" as const,
      title: "Overdue return", body: `Movement ${item.referenceCode} is past its expected return time.`,
      occurredAt: (item.expectedReturnAt ?? new Date()).toISOString(), mobileDeepLink: `/owner/movements/${item.id}`, webDeepLink: `/admin/movements/${item.id}`,
    })),
    ...expiringDocuments.map((item) => ({
      id: `document-expiring:${item.id}`, category: "DOCUMENT_EXPIRING", severity: "WARNING" as const,
      title: "Document expiring", body: `${item.documentType.replaceAll("_", " ")} for ${item.driver?.name ?? item.vehicle?.registrationNumber ?? "an owner record"} expires ${item.expiryDate?.toISOString().slice(0, 10)}.`,
      occurredAt: new Date().toISOString(), mobileDeepLink: null, webDeepLink: null,
    })),
    ...failedInspections.map((item) => ({
      id: `vehicle-defect:${item.id}`, category: "VEHICLE_DEFECT", severity: "WARNING" as const,
      title: "Vehicle defect recorded", body: `${item.gateEvent.vehicle.registrationNumber}: failed inspection item "${item.inspectionItem.label}".`,
      occurredAt: item.recordedAt.toISOString(), mobileDeepLink: null, webDeepLink: null,
    })),
    ...trackerMismatches.map((item) => ({
      id: `tracker-mismatch:${item.id}`, category: "TRACKER_GATE_MISMATCH", severity: "HIGH" as const,
      title: "Tracker-vs-gate mismatch", body: item.description.slice(0, 180),
      occurredAt: item.createdAt.toISOString(), mobileDeepLink: null, webDeepLink: null,
    })),
    ...assignedCases.map((item) => ({
      id: `investigation-assigned:${item.id}`, category: "INVESTIGATION_ASSIGNED",
      severity: item.priority === "CRITICAL" ? "CRITICAL" as const : item.priority === "HIGH" ? "HIGH" as const : "INFO" as const,
      title: "Investigation case assigned", body: `${item.caseNumber}: ${item.title} (${item.status.replaceAll("_", " ").toLowerCase()}).`,
      occurredAt: item.updatedAt.toISOString(), mobileDeepLink: null, webDeepLink: `/investigations/${item.id}`,
    })),
  ].sort((a, b) => b.occurredAt.localeCompare(a.occurredAt));

  return notices;
}

export { readStateFor, markNoticeRead } from "@/lib/notifications/notice-read-state";
