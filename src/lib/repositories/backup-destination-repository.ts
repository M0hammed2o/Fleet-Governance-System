import "server-only";
import { prisma } from "@/lib/db/prisma";
import { recordAudit } from "@/lib/audit/record-audit";
import type { BackupDestinationType } from "@/generated/prisma/client";

export async function getBackupDestination(tenantId: string) {
  return prisma.tenantBackupDestination.findUnique({ where: { tenantId } });
}

export interface UpsertBackupDestinationInput {
  tenantId: string;
  actorUserId: string;
  type: BackupDestinationType;
  label: string;
  hostOrEndpoint: string;
  remotePath?: string | null;
  credentialReference?: string | null;
}

export async function upsertBackupDestination(input: UpsertBackupDestinationInput) {
  const existing = await prisma.tenantBackupDestination.findUnique({ where: { tenantId: input.tenantId } });

  const destination = await prisma.tenantBackupDestination.upsert({
    where: { tenantId: input.tenantId },
    create: {
      tenantId: input.tenantId,
      type: input.type,
      label: input.label,
      hostOrEndpoint: input.hostOrEndpoint,
      remotePath: input.remotePath ?? null,
      credentialReference: input.credentialReference ?? null,
      configuredByUserId: input.actorUserId,
    },
    update: {
      type: input.type,
      label: input.label,
      hostOrEndpoint: input.hostOrEndpoint,
      remotePath: input.remotePath ?? null,
      credentialReference: input.credentialReference ?? null,
      configuredByUserId: input.actorUserId,
    },
  });

  await recordAudit({
    tenantId: input.tenantId,
    userId: input.actorUserId,
    action: existing ? "backupDestination.updated" : "backupDestination.created",
    entityType: "TenantBackupDestination",
    entityId: destination.id,
    afterValue: { type: destination.type, label: destination.label, hostOrEndpoint: destination.hostOrEndpoint },
  });

  return destination;
}

export async function disableBackupDestination(tenantId: string, actorUserId: string) {
  const destination = await prisma.tenantBackupDestination.update({
    where: { tenantId },
    data: { status: "DISABLED" },
  });
  await recordAudit({
    tenantId, userId: actorUserId, action: "backupDestination.disabled",
    entityType: "TenantBackupDestination", entityId: destination.id,
  });
  return destination;
}
