import "server-only";
import { prisma } from "@/lib/db/prisma";
import { requirePermission } from "@/lib/auth/authorize";
import { recordAudit } from "@/lib/audit/record-audit";
import { CustomerTenantNotFoundError } from "@/lib/repositories/support-access-repository";
import type { AuthenticatedSession } from "@/lib/auth/session";
import type { PilotReadinessStageStatus } from "@/generated/prisma/client";

const PLATFORM_TENANT_SLUG = "platform";

/**
 * Kept in its own module (rather than inline in
 * platform-pilot-readiness-repository.ts) so this upsert's type-checking
 * isn't sharing a file with getPlatformPilotReadiness()'s large multi-query
 * Promise.all — combining the two in one file tips TypeScript's generic-
 * comparison recursion budget into a spurious "excessive stack depth" error
 * (same class of issue already worked around in
 * lib/notifications/notice-read-state.ts).
 */
export interface UpdatePilotReadinessInput {
  uatStatus?: PilotReadinessStageStatus;
  uatNotes?: string | null;
  androidDeviceReadiness?: PilotReadinessStageStatus;
  androidDeviceNotes?: string | null;
}

export async function updatePlatformPilotReadiness(session: AuthenticatedSession, tenantId: string, input: UpdatePilotReadinessInput) {
  await requirePermission(session, "platformTenant", "CONFIGURE");
  const tenant = await prisma.tenant.findFirst({ where: { id: tenantId, slug: { not: PLATFORM_TENANT_SLUG } } });
  if (!tenant) throw new CustomerTenantNotFoundError();

  const before = await prisma.tenantPilotReadiness.findUnique({ where: { tenantId } });
  const updated = await prisma.tenantPilotReadiness.upsert({
    where: { tenantId },
    create: {
      tenantId,
      uatStatus: input.uatStatus ?? "NOT_STARTED",
      uatNotes: input.uatNotes ?? null,
      androidDeviceReadiness: input.androidDeviceReadiness ?? "NOT_STARTED",
      androidDeviceNotes: input.androidDeviceNotes ?? null,
      updatedByUserId: session.userId,
    },
    update: {
      ...(input.uatStatus !== undefined ? { uatStatus: input.uatStatus } : {}),
      ...(input.uatNotes !== undefined ? { uatNotes: input.uatNotes } : {}),
      ...(input.androidDeviceReadiness !== undefined ? { androidDeviceReadiness: input.androidDeviceReadiness } : {}),
      ...(input.androidDeviceNotes !== undefined ? { androidDeviceNotes: input.androidDeviceNotes } : {}),
      updatedByUserId: session.userId,
    },
  });

  await recordAudit({
    tenantId: session.tenantId,
    userId: session.userId,
    action: "platform.pilotReadiness.updated",
    entityType: "TenantPilotReadiness",
    entityId: updated.id,
    beforeValue: before ? { uatStatus: before.uatStatus, androidDeviceReadiness: before.androidDeviceReadiness } : null,
    afterValue: { targetTenantId: tenantId, uatStatus: updated.uatStatus, androidDeviceReadiness: updated.androidDeviceReadiness },
  });

  return updated;
}
