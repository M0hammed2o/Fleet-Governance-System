import "server-only";
import { prisma } from "@/lib/db/prisma";
import { requirePermission } from "@/lib/auth/authorize";
import type { AuthenticatedSession } from "@/lib/auth/session";
import { getTenantUsageSummary, type UsageWarningLevel } from "@/lib/repositories/usage-summary-repository";

export interface PlatformUsageVisibilityRow {
  tenantId: string;
  tenantName: string;
  activeVehicleCount: number;
  billableUserCount: number;
  storageLevel: UsageWarningLevel;
  ocrLevel: UsageWarningLevel;
  whatsappLevel: UsageWarningLevel;
}

/** Platform-admin visibility into every tenant's current-period usage (Phase 10). */
export async function getPlatformUsageVisibility(session: AuthenticatedSession): Promise<PlatformUsageVisibilityRow[]> {
  await requirePermission(session, "platformTenant", "VIEW");

  const tenants = await prisma.tenant.findMany({
    where: { status: "ACTIVE", slug: { not: "platform" } },
    select: { id: true, name: true },
    orderBy: { name: "asc" },
    take: 1_000,
  });

  const rows = await Promise.all(
    tenants.map(async (tenant) => {
      const usage = await getTenantUsageSummary(tenant.id);
      return {
        tenantId: tenant.id,
        tenantName: tenant.name,
        activeVehicleCount: usage.activeVehicleCount,
        billableUserCount: usage.billableUserCount,
        storageLevel: usage.storage.level,
        ocrLevel: usage.ocrPages.level,
        whatsappLevel: usage.whatsappMessages.level,
      };
    }),
  );

  return rows;
}
