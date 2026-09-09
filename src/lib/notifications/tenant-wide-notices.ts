import "server-only";
import { prisma } from "@/lib/db/prisma";
import { getGovernanceSettingValue, GOVERNANCE_SETTING_KEYS } from "@/lib/repositories/governance-settings-repository";

/**
 * The Phase 8 WhatsApp channel's notice source. Deliberately NOT
 * buildTenantNotices() (lib/notifications/tenant-notices.ts) — that function
 * is permission-filtered per user session (it answers "what should THIS
 * signed-in person see"), whereas a WhatsApp message goes to the tenant's
 * one configured business phone number, representing the business as a
 * whole, not any one staff member's permission set. This aggregator reuses
 * the same underlying queries without the per-user filtering, and reuses
 * Phase 4's DocumentExpiryNotificationRecord directly for document expiry
 * rather than re-deriving that detection.
 *
 * Every notice id is stable and matches the same `${category}:${subjectId}`
 * shape tenant-notices.ts uses, so the two channels never drift into two
 * different definitions of "what counts as a notice" for the same
 * underlying record.
 */
export interface TenantWideNotice {
  noticeKey: string;
  category: string;
  severity: "INFO" | "WARNING" | "HIGH" | "CRITICAL";
  body: string;
}

const SERIOUS_SEVERITIES = ["HIGH", "CRITICAL"] as const;

export async function getTenantWideNoticesForWhatsApp(tenantId: string, now: Date = new Date()): Promise<TenantWideNotice[]> {
  const lateReturnToleranceMinutes = await getGovernanceSettingValue(tenantId, GOVERNANCE_SETTING_KEYS.LATE_RETURN_TOLERANCE_MINUTES);
  const overdueCutoff = new Date(now.getTime() - lateReturnToleranceMinutes * 60_000);

  const [
    pendingDocumentExpiries, overdueMovements, movementsAwaitingApproval,
    staleVehicles, seriousIndicators, failedInspections, policyExceptions,
    escalatedInvestigations,
  ] = await Promise.all([
    prisma.documentExpiryNotificationRecord.findMany({
      where: { tenantId, status: "PENDING" },
      select: { id: true, milestone: true, complianceDocument: { select: { documentType: true } } },
      take: 100,
    }),
    prisma.movementAuthorisation.findMany({
      where: { tenantId, status: "IN_PROGRESS", expectedReturnAt: { lt: overdueCutoff } },
      select: { id: true, referenceCode: true },
      take: 100,
    }),
    prisma.movementAuthorisation.findMany({
      where: { tenantId, status: "SUBMITTED" },
      select: { id: true, referenceCode: true },
      take: 100,
    }),
    prisma.vehicle.findMany({
      where: { tenantId, archivedAt: null, OR: [{ gpsStatus: "INACTIVE" }, { gpsLastCommunicationAt: null }] },
      select: { id: true, registrationNumber: true },
      take: 100,
    }),
    prisma.analyticsIndicator.findMany({
      where: { tenantId, status: "OPEN", severity: { in: [...SERIOUS_SEVERITIES] }, ruleCode: { in: ["SPEEDING", "EXCESSIVE_IDLING", "AFTER_HOURS_DRIVING_ACTIVITY"] } },
      select: { id: true, title: true, severity: true },
      take: 100,
    }),
    prisma.gateEventInspectionItem.findMany({
      where: { tenantId, outcome: "FAIL", recordedAt: { gte: new Date(now.getTime() - 24 * 60 * 60 * 1000) } },
      select: { id: true, inspectionItem: { select: { label: true } }, gateEvent: { select: { vehicle: { select: { registrationNumber: true } } } } },
      take: 100,
    }),
    prisma.exception.findMany({
      where: { tenantId, resolvedAt: null },
      select: { id: true, description: true, severity: true, gateEventId: true, violationType: true },
      take: 100,
    }),
    prisma.investigationCase.findMany({
      where: { tenantId, status: { notIn: ["CLOSED"] }, priority: { in: [...SERIOUS_SEVERITIES] } },
      select: { id: true, caseNumber: true, title: true },
      take: 100,
    }),
  ]);

  const notices: TenantWideNotice[] = [
    ...pendingDocumentExpiries.map((item) => ({
      noticeKey: `document-expiring:${item.id}`,
      category: "DOCUMENT_EXPIRING",
      severity: item.milestone === 0 ? ("CRITICAL" as const) : item.milestone <= 7 ? ("HIGH" as const) : ("WARNING" as const),
      body: `${item.complianceDocument.documentType.replaceAll("_", " ")} ${item.milestone === 0 ? "has expired" : `expires in ${item.milestone} day(s)`}.`,
    })),
    ...overdueMovements.map((item) => ({
      noticeKey: `overdue-return:${item.id}`,
      category: "OVERDUE_RETURN",
      severity: "HIGH" as const,
      body: `Movement ${item.referenceCode} is past its expected return time.`,
    })),
    ...movementsAwaitingApproval.map((item) => ({
      noticeKey: `movement-approval:${item.id}`,
      category: "MOVEMENT_AWAITING_APPROVAL",
      severity: "WARNING" as const,
      body: `Movement ${item.referenceCode} requires an authorized decision.`,
    })),
    ...staleVehicles.map((item) => ({
      noticeKey: `tracker:${item.id}`,
      category: "TRACKER_UNAVAILABLE",
      severity: "WARNING" as const,
      body: `Tracker availability for ${item.registrationNumber} requires review.`,
    })),
    ...seriousIndicators.map((item) => ({
      noticeKey: `indicator:${item.id}`,
      category: "GOVERNANCE_INDICATOR",
      severity: item.severity === "CRITICAL" ? ("CRITICAL" as const) : ("HIGH" as const),
      body: item.title,
    })),
    ...failedInspections.map((item) => ({
      noticeKey: `vehicle-defect:${item.id}`,
      category: "VEHICLE_DEFECT",
      severity: "WARNING" as const,
      body: `${item.gateEvent.vehicle.registrationNumber}: failed inspection item "${item.inspectionItem.label}".`,
    })),
    ...policyExceptions.map((item) => {
      const isStopViolation = item.violationType?.startsWith("STOPPED_") || item.violationType === "ENGINE_OFF_DURING_ACTIVE_DISPATCH";
      const isOtherPolicyViolation = Boolean(item.violationType) && !isStopViolation;
      const category = isStopViolation ? "UNEXPECTED_STOP" : isOtherPolicyViolation ? "VEHICLE_POLICY_VIOLATION" : "GATE_EXCEPTION";
      return {
        noticeKey: `exception:${item.id}`,
        category,
        severity: item.severity === "CRITICAL" ? ("CRITICAL" as const) : item.severity === "HIGH" ? ("HIGH" as const) : ("WARNING" as const),
        body: item.description.slice(0, 180),
      };
    }),
    ...escalatedInvestigations.map((item) => ({
      noticeKey: `investigation-assigned:${item.id}`,
      category: "INVESTIGATION_ASSIGNED",
      severity: "HIGH" as const,
      body: `${item.caseNumber}: ${item.title}.`,
    })),
  ];

  return notices;
}
