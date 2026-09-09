-- CreateEnum
CREATE TYPE "BackupDestinationType" AS ENUM ('SFTP', 'S3_COMPATIBLE');

-- CreateEnum
CREATE TYPE "BackupDestinationStatus" AS ENUM ('ACTIVE', 'DISABLED');

-- CreateEnum
CREATE TYPE "BackupTransferStatus" AS ENUM ('PENDING', 'TRANSFERRING', 'TRANSFERRED', 'VERIFIED', 'FAILED');

-- CreateTable
CREATE TABLE "tenant_backup_destinations" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "type" "BackupDestinationType" NOT NULL,
    "status" "BackupDestinationStatus" NOT NULL DEFAULT 'ACTIVE',
    "label" TEXT NOT NULL,
    "hostOrEndpoint" TEXT NOT NULL,
    "remotePath" TEXT,
    "credentialReference" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "configuredByUserId" TEXT,

    CONSTRAINT "tenant_backup_destinations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "backup_transfer_records" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "destinationId" TEXT NOT NULL,
    "exportRequestId" TEXT,
    "manifestSha256" TEXT NOT NULL,
    "encrypted" BOOLEAN NOT NULL DEFAULT false,
    "encryptionAlgorithm" TEXT,
    "status" "BackupTransferStatus" NOT NULL DEFAULT 'PENDING',
    "attemptCount" INTEGER NOT NULL DEFAULT 0,
    "nextAttemptAt" TIMESTAMP(3),
    "transferredAt" TIMESTAMP(3),
    "verifiedAt" TIMESTAMP(3),
    "failureReason" TEXT,
    "restoreVerifiedAt" TIMESTAMP(3),
    "restoreVerificationMethod" TEXT,
    "restoreVerificationNotes" TEXT,
    "restoreVerifiedByUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "backup_transfer_records_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "tenant_backup_destinations_tenantId_key" ON "tenant_backup_destinations"("tenantId");

-- CreateIndex
CREATE INDEX "backup_transfer_records_tenantId_status_idx" ON "backup_transfer_records"("tenantId", "status");

-- AddForeignKey
ALTER TABLE "tenant_backup_destinations" ADD CONSTRAINT "tenant_backup_destinations_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant_backup_destinations" ADD CONSTRAINT "tenant_backup_destinations_configuredByUserId_fkey" FOREIGN KEY ("configuredByUserId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "backup_transfer_records" ADD CONSTRAINT "backup_transfer_records_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "backup_transfer_records" ADD CONSTRAINT "backup_transfer_records_destinationId_fkey" FOREIGN KEY ("destinationId") REFERENCES "tenant_backup_destinations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "backup_transfer_records" ADD CONSTRAINT "backup_transfer_records_exportRequestId_fkey" FOREIGN KEY ("exportRequestId") REFERENCES "export_requests"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "backup_transfer_records" ADD CONSTRAINT "backup_transfer_records_restoreVerifiedByUserId_fkey" FOREIGN KEY ("restoreVerifiedByUserId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
