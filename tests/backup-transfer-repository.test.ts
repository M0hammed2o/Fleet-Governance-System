import { describe, it, expect } from "vitest";
import { prisma } from "@/lib/db/prisma";
import { createExportRequest } from "@/lib/repositories/retention-repository";
import { upsertBackupDestination, disableBackupDestination } from "@/lib/repositories/backup-destination-repository";
import {
  initiateBackupTransfer,
  deliverPendingBackupTransfers,
  recordBackupRestoreVerification,
  ExportRequestNotReadyError,
  NoBackupDestinationConfiguredError,
} from "@/lib/repositories/backup-transfer-repository";
import { NoOpBackupDestinationProvider, NO_BACKUP_PROVIDER_FAILURE_REASON, type BackupTransferPayload, type BackupTransferResult, type BackupDestinationProvider } from "@/lib/backup/backup-destination-provider";
import { hashManifest } from "@/lib/backup/manifest-encryption";
import { createTenant, createRole, createUser } from "./helpers/fixtures";

class RecordingProvider implements BackupDestinationProvider {
  readonly channel = "NOOP" as const;
  transfers: BackupTransferPayload[] = [];
  private readonly outcome: BackupTransferResult;

  constructor(outcome: BackupTransferResult = { delivered: true, remoteChecksumVerified: false }) {
    this.outcome = outcome;
  }

  async transfer(payload: BackupTransferPayload): Promise<BackupTransferResult> {
    this.transfers.push(payload);
    return this.outcome;
  }
}

async function makeActor(tenantId: string) {
  const role = await createRole(tenantId);
  return createUser({ tenantId, roleId: role.id, email: `${crypto.randomUUID()}@example.test` });
}

async function makeReadyExport(tenantId: string, actorUserId: string) {
  return createExportRequest({ tenantId, actorUserId, scope: { categories: ["OTHER_DOCUMENT"] } });
}

describe("Phase 9: initiateBackupTransfer", () => {
  it("rejects when no backup destination is configured", async () => {
    const tenant = await createTenant();
    const actor = await makeActor(tenant.id);
    const exportRequest = await makeReadyExport(tenant.id, actor.id);

    await expect(initiateBackupTransfer(tenant.id, exportRequest.id, actor.id)).rejects.toBeInstanceOf(NoBackupDestinationConfiguredError);
  });

  it("rejects when the export request is not READY", async () => {
    const tenant = await createTenant();
    const actor = await makeActor(tenant.id);
    await upsertBackupDestination({ tenantId: tenant.id, actorUserId: actor.id, type: "SFTP", label: "Test", hostOrEndpoint: "sftp.example.test" });

    await expect(initiateBackupTransfer(tenant.id, "nonexistent", actor.id)).rejects.toBeInstanceOf(ExportRequestNotReadyError);
  });

  it("creates a PENDING record with the correct integrity hash, unencrypted by default (no key configured)", async () => {
    const tenant = await createTenant();
    const actor = await makeActor(tenant.id);
    await upsertBackupDestination({ tenantId: tenant.id, actorUserId: actor.id, type: "SFTP", label: "Test", hostOrEndpoint: "sftp.example.test" });
    const exportRequest = await makeReadyExport(tenant.id, actor.id);

    const transfer = await initiateBackupTransfer(tenant.id, exportRequest.id, actor.id);
    expect(transfer.status).toBe("PENDING");
    expect(transfer.encrypted).toBe(false);
    expect(transfer.manifestSha256).toBe(hashManifest(JSON.stringify(exportRequest.manifest)));
  });
});

describe("Phase 9: deliverPendingBackupTransfers", () => {
  it("marks a transfer TRANSFERRED (not VERIFIED) when the provider delivers without confirming a remote checksum", async () => {
    const tenant = await createTenant();
    const actor = await makeActor(tenant.id);
    await upsertBackupDestination({ tenantId: tenant.id, actorUserId: actor.id, type: "SFTP", label: "Test", hostOrEndpoint: "sftp.example.test" });
    const exportRequest = await makeReadyExport(tenant.id, actor.id);
    const transfer = await initiateBackupTransfer(tenant.id, exportRequest.id, actor.id);

    const provider = new RecordingProvider({ delivered: true, remoteChecksumVerified: false });
    const result = await deliverPendingBackupTransfers(provider, new Date(), tenant.id);

    expect(result.transferred).toBe(1);
    expect(provider.transfers).toHaveLength(1);
    expect(provider.transfers[0].manifestSha256).toBe(transfer.manifestSha256);

    const updated = await prisma.backupTransferRecord.findUniqueOrThrow({ where: { id: transfer.id } });
    expect(updated.status).toBe("TRANSFERRED");
    expect(updated.verifiedAt).toBeNull();
  });

  it("marks a transfer VERIFIED when the provider confirms a matching remote checksum", async () => {
    const tenant = await createTenant();
    const actor = await makeActor(tenant.id);
    await upsertBackupDestination({ tenantId: tenant.id, actorUserId: actor.id, type: "S3_COMPATIBLE", label: "Test", hostOrEndpoint: "s3.example.test" });
    const exportRequest = await makeReadyExport(tenant.id, actor.id);
    const transfer = await initiateBackupTransfer(tenant.id, exportRequest.id, actor.id);

    const provider = new RecordingProvider({ delivered: true, remoteChecksumVerified: true });
    await deliverPendingBackupTransfers(provider, new Date(), tenant.id);

    const updated = await prisma.backupTransferRecord.findUniqueOrThrow({ where: { id: transfer.id } });
    expect(updated.status).toBe("VERIFIED");
    expect(updated.verifiedAt).not.toBeNull();
  });

  it("retries a FAILED transfer with bounded attempts and records the failure reason", async () => {
    const tenant = await createTenant();
    const actor = await makeActor(tenant.id);
    await upsertBackupDestination({ tenantId: tenant.id, actorUserId: actor.id, type: "SFTP", label: "Test", hostOrEndpoint: "sftp.example.test" });
    const exportRequest = await makeReadyExport(tenant.id, actor.id);
    const transfer = await initiateBackupTransfer(tenant.id, exportRequest.id, actor.id);

    const failingProvider = new RecordingProvider({ delivered: false, remoteChecksumVerified: false, failureReason: "connection refused" });
    const now = new Date();
    await deliverPendingBackupTransfers(failingProvider, now, tenant.id);

    const afterFail = await prisma.backupTransferRecord.findUniqueOrThrow({ where: { id: transfer.id } });
    expect(afterFail.status).toBe("FAILED");
    expect(afterFail.failureReason).toBe("connection refused");
    expect(afterFail.attemptCount).toBe(1);

    const retryProvider = new RecordingProvider({ delivered: true, remoteChecksumVerified: false });
    await deliverPendingBackupTransfers(retryProvider, now, tenant.id);
    const afterRetry = await prisma.backupTransferRecord.findUniqueOrThrow({ where: { id: transfer.id } });
    expect(afterRetry.status).toBe("TRANSFERRED");
    expect(afterRetry.attemptCount).toBe(2);
  });

  it("leaves a transfer PENDING (never attempted) once its destination is disabled", async () => {
    const tenant = await createTenant();
    const actor = await makeActor(tenant.id);
    await upsertBackupDestination({ tenantId: tenant.id, actorUserId: actor.id, type: "SFTP", label: "Test", hostOrEndpoint: "sftp.example.test" });
    const exportRequest = await makeReadyExport(tenant.id, actor.id);
    const transfer = await initiateBackupTransfer(tenant.id, exportRequest.id, actor.id);
    await disableBackupDestination(tenant.id, actor.id);

    const provider = new RecordingProvider();
    const result = await deliverPendingBackupTransfers(provider, new Date(), tenant.id);

    expect(provider.transfers).toHaveLength(0);
    expect(result.transferred).toBe(0);
    const updated = await prisma.backupTransferRecord.findUniqueOrThrow({ where: { id: transfer.id } });
    expect(updated.status).toBe("PENDING");
  });
});

describe("Phase 9: recordBackupRestoreVerification", () => {
  it("rejects recording a restore verification for a transfer that hasn't completed", async () => {
    const tenant = await createTenant();
    const actor = await makeActor(tenant.id);
    await upsertBackupDestination({ tenantId: tenant.id, actorUserId: actor.id, type: "SFTP", label: "Test", hostOrEndpoint: "sftp.example.test" });
    const exportRequest = await makeReadyExport(tenant.id, actor.id);
    const transfer = await initiateBackupTransfer(tenant.id, exportRequest.id, actor.id);

    await expect(
      recordBackupRestoreVerification({ tenantId: tenant.id, transferId: transfer.id, actorUserId: actor.id, method: "Manual check" }),
    ).rejects.toThrow(/has not completed/);
  });

  it("records a restore verification once the transfer has completed", async () => {
    const tenant = await createTenant();
    const actor = await makeActor(tenant.id);
    await upsertBackupDestination({ tenantId: tenant.id, actorUserId: actor.id, type: "SFTP", label: "Test", hostOrEndpoint: "sftp.example.test" });
    const exportRequest = await makeReadyExport(tenant.id, actor.id);
    const transfer = await initiateBackupTransfer(tenant.id, exportRequest.id, actor.id);
    await deliverPendingBackupTransfers(new RecordingProvider(), new Date(), tenant.id);

    const verified = await recordBackupRestoreVerification({
      tenantId: tenant.id, transferId: transfer.id, actorUserId: actor.id,
      method: "Downloaded and opened a sample file from the destination", notes: "All good",
    });
    expect(verified.restoreVerifiedAt).not.toBeNull();
    expect(verified.restoreVerificationMethod).toBe("Downloaded and opened a sample file from the destination");
    expect(verified.restoreVerifiedByUserId).toBe(actor.id);
  });
});

describe("default provider when no real backup delivery exists", () => {
  it("records the transfer as FAILED with an explicit reason and refuses a restore attestation — nothing was sent", async () => {
    const tenant = await createTenant();
    const actor = await makeActor(tenant.id);
    await upsertBackupDestination({ tenantId: tenant.id, actorUserId: actor.id, type: "S3_COMPATIBLE", label: "Customer bucket", hostOrEndpoint: "s3.example.test" });
    const exportRequest = await makeReadyExport(tenant.id, actor.id);
    const transfer = await initiateBackupTransfer(tenant.id, exportRequest.id, actor.id);

    const result = await deliverPendingBackupTransfers(new NoOpBackupDestinationProvider(), new Date(), tenant.id);
    expect(result.transferred).toBe(0);
    expect(result.failed).toBe(1);

    const updated = await prisma.backupTransferRecord.findUniqueOrThrow({ where: { id: transfer.id } });
    expect(updated.status).toBe("FAILED");
    expect(updated.transferredAt).toBeNull();
    expect(updated.failureReason).toBe(NO_BACKUP_PROVIDER_FAILURE_REASON);

    await expect(
      recordBackupRestoreVerification({ tenantId: tenant.id, transferId: transfer.id, actorUserId: actor.id, method: "claimed restore" }),
    ).rejects.toThrow(/has not completed/);
  });
});
