import "server-only";
import { prisma } from "@/lib/db/prisma";
import { recordAudit } from "@/lib/audit/record-audit";
import { hashManifest, encryptManifest, isBackupEncryptionConfigured } from "@/lib/backup/manifest-encryption";
import {
  DevConsoleBackupDestinationProvider,
  NoOpBackupDestinationProvider,
  type BackupDestinationProvider,
} from "@/lib/backup/backup-destination-provider";

export class ExportRequestNotReadyError extends Error {
  constructor() {
    super("The export request is not READY (no manifest to transfer yet).");
    this.name = "ExportRequestNotReadyError";
  }
}

export class NoBackupDestinationConfiguredError extends Error {
  constructor() {
    super("No active backup destination is configured for this tenant.");
    this.name = "NoBackupDestinationConfiguredError";
  }
}

const MAX_DELIVERY_ATTEMPTS = 3;

function nextRetryAt(now: Date, completedAttempts: number): Date | null {
  if (completedAttempts >= MAX_DELIVERY_ATTEMPTS) return null;
  if (completedAttempts === 1) return now;
  return new Date(now.getTime() + 5 * 60 * 1000 * 2 ** (completedAttempts - 2));
}

/**
 * Packages an existing, already-generated ExportRequest manifest (see
 * retention-repository.ts's createExportRequest — "tenant-only archive",
 * never a raw multi-tenant DB dump) for transfer to the tenant's configured
 * backup destination. Computes the integrity hash unconditionally;
 * encrypts only if BACKUP_MANIFEST_ENCRYPTION_KEY is configured — this
 * function never fabricates an "encrypted" transfer when it isn't.
 */
export async function initiateBackupTransfer(tenantId: string, exportRequestId: string, actorUserId: string) {
  const exportRequest = await prisma.exportRequest.findFirst({ where: { tenantId, id: exportRequestId } });
  if (!exportRequest || exportRequest.status !== "READY" || !exportRequest.manifest) throw new ExportRequestNotReadyError();

  const destination = await prisma.tenantBackupDestination.findFirst({ where: { tenantId, status: "ACTIVE" } });
  if (!destination) throw new NoBackupDestinationConfiguredError();

  const manifestJson = JSON.stringify(exportRequest.manifest);
  const manifestSha256 = hashManifest(manifestJson);
  const encrypted = isBackupEncryptionConfigured();

  const transfer = await prisma.backupTransferRecord.create({
    data: {
      tenantId,
      destinationId: destination.id,
      exportRequestId: exportRequest.id,
      manifestSha256,
      encrypted,
      encryptionAlgorithm: encrypted ? encryptManifest(manifestJson).algorithm : null,
    },
  });

  await recordAudit({
    tenantId, userId: actorUserId, action: "backupTransfer.initiated",
    entityType: "BackupTransferRecord", entityId: transfer.id,
    afterValue: { exportRequestId: exportRequest.id, destinationId: destination.id, encrypted },
  });

  return transfer;
}

function getDefaultBackupDestinationProvider(): BackupDestinationProvider {
  return process.env.BACKUP_DESTINATION_PROVIDER === "dev-console" && process.env.APP_ENV !== "production"
    ? new DevConsoleBackupDestinationProvider()
    : new NoOpBackupDestinationProvider();
}

export interface DeliverPendingBackupTransfersResult {
  attempted: number;
  transferred: number;
  failed: number;
}

/**
 * Attempts every PENDING or previously-FAILED BackupTransferRecord, with
 * bounded retry/backoff (same pattern as every other *NotificationRecord
 * in this codebase). A transfer reaching VERIFIED requires the
 * provider to report a matching remote checksum — TRANSFERRED (not
 * VERIFIED) is the honest state when a provider delivered but couldn't
 * confirm receipt (true of both stub providers today, since neither talks
 * to a real destination).
 */
export async function deliverPendingBackupTransfers(
  provider: BackupDestinationProvider = getDefaultBackupDestinationProvider(),
  now: Date = new Date(),
  tenantId?: string,
): Promise<DeliverPendingBackupTransfersResult> {
  const pending = await prisma.backupTransferRecord.findMany({
    where: {
      ...(tenantId ? { tenantId } : {}),
      status: { in: ["PENDING", "FAILED"] },
      attemptCount: { lt: MAX_DELIVERY_ATTEMPTS },
      OR: [{ nextAttemptAt: null }, { nextAttemptAt: { lte: now } }],
    },
    include: { destination: true, exportRequest: true },
    orderBy: [{ nextAttemptAt: "asc" }, { id: "asc" }],
    take: 500,
  });

  let transferred = 0;
  let failed = 0;

  for (const record of pending) {
    if (record.destination.status !== "ACTIVE") continue; // destination disabled since initiation — leave PENDING, never sent.

    const manifestJson = JSON.stringify(record.exportRequest?.manifest ?? {});
    const payloadData = record.encrypted ? encryptManifest(manifestJson).ciphertext : Buffer.from(manifestJson, "utf8");

    let result: { delivered: boolean; remoteChecksumVerified: boolean; failureReason?: string };
    try {
      result = await provider.transfer({
        tenantId: record.tenantId,
        destinationType: record.destination.type,
        hostOrEndpoint: record.destination.hostOrEndpoint,
        remotePath: record.destination.remotePath,
        fileName: `backup-${record.id}.json${record.encrypted ? ".enc" : ""}`,
        data: payloadData,
        manifestSha256: record.manifestSha256,
      });
    } catch (err) {
      result = { delivered: false, remoteChecksumVerified: false, failureReason: err instanceof Error ? err.message : "unknown transfer error" };
    }

    const completedAttempts = record.attemptCount + 1;
    if (result.delivered) {
      transferred++;
      await prisma.backupTransferRecord.update({
        where: { id: record.id },
        data: {
          status: result.remoteChecksumVerified ? "VERIFIED" : "TRANSFERRED",
          transferredAt: now,
          verifiedAt: result.remoteChecksumVerified ? now : null,
          failureReason: null,
          attemptCount: { increment: 1 },
          nextAttemptAt: null,
        },
      });
    } else {
      failed++;
      await prisma.backupTransferRecord.update({
        where: { id: record.id },
        data: {
          status: "FAILED",
          failureReason: result.failureReason ?? "transfer failed",
          attemptCount: { increment: 1 },
          nextAttemptAt: nextRetryAt(now, completedAttempts),
        },
      });
    }
  }

  return { attempted: pending.length, transferred, failed };
}

export interface RecordRestoreVerificationInput {
  tenantId: string;
  transferId: string;
  actorUserId: string;
  method: string;
  notes?: string | null;
}

/**
 * Manual attestation only — GenBridge cannot automatically restore-test a
 * backup sitting on a customer's own SFTP server or S3-compatible bucket
 * without their infrastructure access. This records that a human (the
 * tenant or their operator) verified the transferred backup can actually
 * be restored, per the "restore-verification metadata" requirement.
 */
export async function recordBackupRestoreVerification(input: RecordRestoreVerificationInput) {
  const transfer = await prisma.backupTransferRecord.findFirst({ where: { tenantId: input.tenantId, id: input.transferId } });
  if (!transfer) throw new Error("Backup transfer record not found.");
  if (transfer.status !== "TRANSFERRED" && transfer.status !== "VERIFIED") {
    throw new Error(`Cannot record a restore verification for a transfer that has not completed (current status: ${transfer.status}).`);
  }

  const updated = await prisma.backupTransferRecord.update({
    where: { id: transfer.id },
    data: {
      restoreVerifiedAt: new Date(),
      restoreVerificationMethod: input.method,
      restoreVerificationNotes: input.notes ?? null,
      restoreVerifiedByUserId: input.actorUserId,
    },
  });

  await recordAudit({
    tenantId: input.tenantId, userId: input.actorUserId, action: "backupTransfer.restoreVerified",
    entityType: "BackupTransferRecord", entityId: transfer.id, afterValue: { method: input.method },
  });

  return updated;
}

export async function listBackupTransfersInTenant(tenantId: string) {
  return prisma.backupTransferRecord.findMany({
    where: { tenantId },
    include: { destination: { select: { label: true, type: true } } },
    orderBy: { createdAt: "desc" },
    take: 100,
  });
}

export { NoOpBackupDestinationProvider, DevConsoleBackupDestinationProvider };
