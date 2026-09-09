import "server-only";
import { prisma } from "@/lib/db/prisma";
import { recordAudit } from "@/lib/audit/record-audit";
import type { BackupDestinationType } from "@/generated/prisma/client";

// Write-only, same convention as any credential field: a caller needs to
// know THAT a credential reference is configured to decide whether setup
// is complete, never what it actually is. Returning it verbatim would let
// anyone with retention:VIEW in the tenant read back whatever an admin
// pasted in here — including, if they didn't realise this field is meant
// to be an opaque pointer rather than the secret itself, a real raw
// SFTP password or S3 secret key.
export async function getBackupDestination(tenantId: string) {
  const destination = await prisma.tenantBackupDestination.findUnique({ where: { tenantId } });
  if (!destination) return null;
  const { credentialReference, ...rest } = destination;
  return { ...rest, hasCredentialReference: Boolean(credentialReference) };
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

  // An empty/blank credentialReference on an update means "leave it
  // unchanged" (the field is never round-tripped back to the client to
  // re-submit — see getBackupDestination's write-only redaction — so the
  // form always starts blank; submitting the form as-is must not silently
  // wipe an already-configured credential). Only a genuinely non-empty
  // value replaces it. On first creation there's nothing to preserve, so
  // blank simply means "no credential configured yet".
  const trimmedCredentialReference = input.credentialReference?.trim() || null;

  const destination = await prisma.tenantBackupDestination.upsert({
    where: { tenantId: input.tenantId },
    create: {
      tenantId: input.tenantId,
      type: input.type,
      label: input.label,
      hostOrEndpoint: input.hostOrEndpoint,
      remotePath: input.remotePath ?? null,
      credentialReference: trimmedCredentialReference,
      configuredByUserId: input.actorUserId,
    },
    update: {
      type: input.type,
      label: input.label,
      hostOrEndpoint: input.hostOrEndpoint,
      remotePath: input.remotePath ?? null,
      ...(trimmedCredentialReference !== null ? { credentialReference: trimmedCredentialReference } : {}),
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
