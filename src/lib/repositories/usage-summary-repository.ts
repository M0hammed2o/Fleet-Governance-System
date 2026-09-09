import "server-only";
import { prisma } from "@/lib/db/prisma";
import { getUtcMonthBounds } from "@/lib/billing/billing-period";
import { countActiveVehiclesForTenant, countBillableUsersForTenant } from "@/lib/repositories/billable-vehicle-repository";
import { getCustomerStorageDashboard } from "@/lib/repositories/storage-dashboard-repository";
import { getWhatsAppUsageForPeriod } from "@/lib/repositories/whatsapp-notification-repository";
import { getPlatformBillingSettingsUnchecked } from "@/lib/repositories/platform-billing-repository";

export type UsageWarningLevel = "OK" | "WARNING_70" | "WARNING_85" | "WARNING_95" | "OVERAGE";

/**
 * Phase 10 — the 70/85/95/100% fair-use warning ladder. 100%+ is OVERAGE,
 * never a hard stop ("do not hard-stop safety-critical workflows at
 * 100%") — this only ever informs a warning banner, never blocks an
 * operational action anywhere else in the app.
 */
export function classifyUsageWarningLevel(used: number, allowance: number): UsageWarningLevel {
  if (allowance <= 0) return used > 0 ? "OVERAGE" : "OK";
  const ratio = used / allowance;
  if (ratio >= 1) return "OVERAGE";
  if (ratio >= 0.95) return "WARNING_95";
  if (ratio >= 0.85) return "WARNING_85";
  if (ratio >= 0.7) return "WARNING_70";
  return "OK";
}

export interface MeteredAllowanceUsage {
  used: number;
  allowance: number;
  unit: "bytes" | "pages" | "messages";
  level: UsageWarningLevel;
}

export interface TenantUsageSummary {
  periodStart: Date;
  periodEnd: Date;
  activeVehicleCount: number;
  billableUserCount: number;
  storage: MeteredAllowanceUsage;
  /** Not yet instrumented — no component in this codebase currently measures bytes actually transferred/downloaded. Honestly reported as unavailable rather than approximated. */
  transfer: { available: false; reason: string };
  ocrPages: MeteredAllowanceUsage;
  whatsappMessages: MeteredAllowanceUsage;
  managedArchiveBytes: number;
}

/**
 * Live-computed for the current calendar month — no separate "usage
 * snapshot" table, consistent with how the storage dashboard already
 * computes live rather than from a cached aggregate. OCR pages are
 * approximated as one page per DocumentExtraction row (the provider
 * contract does not currently report a real page count per document —
 * documented here rather than silently assumed elsewhere).
 */
export async function getTenantUsageSummary(tenantId: string, reference: Date = new Date()): Promise<TenantUsageSummary> {
  const { periodStart, periodEnd } = getUtcMonthBounds(reference);
  const settings = await getPlatformBillingSettingsUnchecked();

  const [{ count: activeVehicleCount }, { count: billableUserCount }, storageDashboard, ocrExtractionCount, whatsappSent, archivedBytes] = await Promise.all([
    countActiveVehiclesForTenant(tenantId),
    countBillableUsersForTenant(tenantId),
    getCustomerStorageDashboard(tenantId),
    prisma.documentExtraction.count({ where: { tenantId, createdAt: { gte: periodStart, lt: periodEnd } } }),
    getWhatsAppUsageForPeriod(tenantId, periodStart, periodEnd),
    prisma.mediaAsset.aggregate({ where: { tenantId, retentionStatus: "ARCHIVED" }, _sum: { fileSizeBytes: true } }),
  ]);

  const storageUsed = storageDashboard?.currentStorageBytes ?? 0;
  const managedArchiveBytes = archivedBytes._sum.fileSizeBytes ?? 0;

  return {
    periodStart,
    periodEnd,
    activeVehicleCount,
    billableUserCount,
    storage: {
      used: storageUsed,
      allowance: settings.defaultIncludedStorageBytes,
      unit: "bytes",
      level: classifyUsageWarningLevel(storageUsed, settings.defaultIncludedStorageBytes),
    },
    transfer: { available: false, reason: "Monthly transfer/bandwidth is not yet instrumented in this build." },
    ocrPages: {
      used: ocrExtractionCount,
      allowance: settings.defaultIncludedOcrPages,
      unit: "pages",
      level: classifyUsageWarningLevel(ocrExtractionCount, settings.defaultIncludedOcrPages),
    },
    whatsappMessages: {
      used: whatsappSent,
      allowance: settings.defaultIncludedWhatsAppMessages,
      unit: "messages",
      level: classifyUsageWarningLevel(whatsappSent, settings.defaultIncludedWhatsAppMessages),
    },
    managedArchiveBytes,
  };
}
