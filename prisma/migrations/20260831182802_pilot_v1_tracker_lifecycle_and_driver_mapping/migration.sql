/*
  Warnings:

  - You are about to drop the column `trackerDataAvailable` on the `reconciliations` table. All the data in the column will be lost.
  - You are about to drop the column `trackerReconciledAt` on the `reconciliations` table. All the data in the column will be lost.

*/
-- CreateEnum
CREATE TYPE "TrackerReconciliationStatus" AS ENUM ('PENDING', 'COMPLETE', 'UNAVAILABLE', 'EXPIRED');

-- AlterTable
ALTER TABLE "reconciliations" DROP COLUMN "trackerDataAvailable",
DROP COLUMN "trackerReconciledAt",
ADD COLUMN     "trackerAttemptCount" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "trackerCompletedAt" TIMESTAMP(3),
ADD COLUMN     "trackerLastAttemptAt" TIMESTAMP(3),
ADD COLUMN     "trackerLastErrorMessage" TEXT,
ADD COLUMN     "trackerReconciliationStatus" "TrackerReconciliationStatus" NOT NULL DEFAULT 'PENDING';

-- CreateTable
CREATE TABLE "driver_tracker_mappings" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "driverId" TEXT NOT NULL,
    "providerId" TEXT NOT NULL,
    "providerDriverReference" TEXT NOT NULL,
    "effectiveFrom" TIMESTAMP(3) NOT NULL,
    "effectiveTo" TIMESTAMP(3),
    "reason" TEXT NOT NULL,
    "createdByUserId" TEXT,
    "endedByUserId" TEXT,
    "correctionOfId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "driver_tracker_mappings_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "driver_tracker_mappings_tenantId_driverId_effectiveFrom_idx" ON "driver_tracker_mappings"("tenantId", "driverId", "effectiveFrom");

-- CreateIndex
CREATE INDEX "driver_tracker_mappings_tenantId_providerId_providerDriverR_idx" ON "driver_tracker_mappings"("tenantId", "providerId", "providerDriverReference", "effectiveFrom");

-- CreateIndex
CREATE INDEX "driver_tracker_mappings_correctionOfId_idx" ON "driver_tracker_mappings"("correctionOfId");

-- AddForeignKey
ALTER TABLE "driver_tracker_mappings" ADD CONSTRAINT "driver_tracker_mappings_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "driver_tracker_mappings" ADD CONSTRAINT "driver_tracker_mappings_driverId_fkey" FOREIGN KEY ("driverId") REFERENCES "drivers"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "driver_tracker_mappings" ADD CONSTRAINT "driver_tracker_mappings_createdByUserId_fkey" FOREIGN KEY ("createdByUserId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "driver_tracker_mappings" ADD CONSTRAINT "driver_tracker_mappings_endedByUserId_fkey" FOREIGN KEY ("endedByUserId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "driver_tracker_mappings" ADD CONSTRAINT "driver_tracker_mappings_correctionOfId_fkey" FOREIGN KEY ("correctionOfId") REFERENCES "driver_tracker_mappings"("id") ON DELETE SET NULL ON UPDATE CASCADE;
