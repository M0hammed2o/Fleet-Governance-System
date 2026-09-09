import "server-only";
import { prisma } from "@/lib/db/prisma";
import { requirePermission } from "@/lib/auth/authorize";
import type { AuthenticatedSession } from "@/lib/auth/session";

export interface PlatformBackupVisibilityRow {
  tenantId: string;
  tenantName: string;
  destinationConfigured: boolean;
  destinationStatus: "ACTIVE" | "DISABLED" | null;
  totalTransfers: number;
  verifiedTransfers: number;
  failedTransfers: number;
  lastTransferAt: Date | null;
}

/** Platform-admin visibility into every tenant's backup configuration/health (Phase 9) — read-only, no tenant secrets exposed (credentialReference is never selected here). */
export async function getPlatformBackupVisibility(session: AuthenticatedSession): Promise<PlatformBackupVisibilityRow[]> {
  await requirePermission(session, "platformTenant", "VIEW");

  const tenants = await prisma.tenant.findMany({
    select: {
      id: true,
      name: true,
      backupDestination: { select: { status: true } },
      backupTransferRecords: { select: { status: true, transferredAt: true }, orderBy: { createdAt: "desc" }, take: 200 },
    },
    orderBy: { name: "asc" },
  });

  return tenants.map((tenant) => ({
    tenantId: tenant.id,
    tenantName: tenant.name,
    destinationConfigured: Boolean(tenant.backupDestination),
    destinationStatus: tenant.backupDestination?.status ?? null,
    totalTransfers: tenant.backupTransferRecords.length,
    verifiedTransfers: tenant.backupTransferRecords.filter((t) => t.status === "VERIFIED").length,
    failedTransfers: tenant.backupTransferRecords.filter((t) => t.status === "FAILED").length,
    lastTransferAt: tenant.backupTransferRecords.find((t) => t.transferredAt)?.transferredAt ?? null,
  }));
}
