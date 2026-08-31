-- CreateEnum
CREATE TYPE "TrackerConnectionState" AS ENUM ('NOT_CONFIGURED', 'AWAITING_CREDENTIALS', 'MAPPING_REQUIRED', 'CONNECTED', 'DEGRADED', 'UNAVAILABLE');

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "DiscrepancyCategory" ADD VALUE 'TRACKER_ODOMETER_VARIANCE';
ALTER TYPE "DiscrepancyCategory" ADD VALUE 'TRACKER_RETURN_TIME_VARIANCE';
ALTER TYPE "DiscrepancyCategory" ADD VALUE 'TRACKER_DRIVER_MISMATCH';

-- AlterTable
ALTER TABLE "reconciliations" ADD COLUMN     "trackerDataAvailable" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "trackerReconciledAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "telematics_events" ADD COLUMN     "driverReference" TEXT;

-- CreateTable
CREATE TABLE "tenant_governance_settings" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "numericValue" DOUBLE PRECISION,
    "textValue" TEXT,
    "isDefault" BOOLEAN NOT NULL DEFAULT true,
    "reason" TEXT,
    "effectiveFrom" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "supersededAt" TIMESTAMP(3),
    "configuredByUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "tenant_governance_settings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tenant_tracker_configurations" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "connectionState" "TrackerConnectionState" NOT NULL DEFAULT 'NOT_CONFIGURED',
    "credentialsConfigured" BOOLEAN NOT NULL DEFAULT false,
    "lastSuccessfulSyncAt" TIMESTAMP(3),
    "lastErrorAt" TIMESTAMP(3),
    "lastErrorMessage" TEXT,
    "configuredByUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "tenant_tracker_configurations_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "tenant_governance_settings_tenantId_key_supersededAt_idx" ON "tenant_governance_settings"("tenantId", "key", "supersededAt");

-- CreateIndex
CREATE UNIQUE INDEX "tenant_tracker_configurations_tenantId_key" ON "tenant_tracker_configurations"("tenantId");

-- AddForeignKey
ALTER TABLE "tenant_governance_settings" ADD CONSTRAINT "tenant_governance_settings_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant_governance_settings" ADD CONSTRAINT "tenant_governance_settings_configuredByUserId_fkey" FOREIGN KEY ("configuredByUserId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant_tracker_configurations" ADD CONSTRAINT "tenant_tracker_configurations_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant_tracker_configurations" ADD CONSTRAINT "tenant_tracker_configurations_configuredByUserId_fkey" FOREIGN KEY ("configuredByUserId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- RenameIndex
ALTER INDEX "facial_verification_attempts_tenantId_gateEventId_attemptedAt_i" RENAME TO "facial_verification_attempts_tenantId_gateEventId_attempted_idx";
