-- CreateEnum
CREATE TYPE "DocumentExpiryNotificationStatus" AS ENUM ('PENDING', 'SENT', 'FAILED');

-- CreateEnum
CREATE TYPE "DocumentExpiryNotificationChannel" AS ENUM ('DEV_CONSOLE', 'NOOP', 'WHATSAPP');

-- AlterTable
ALTER TABLE "document_expiry_rules" ADD COLUMN     "reminderMilestoneDays" INTEGER[] DEFAULT ARRAY[30, 14, 7, 1, 0]::INTEGER[];

-- CreateTable
CREATE TABLE "document_expiry_notification_records" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "complianceDocumentId" TEXT NOT NULL,
    "milestone" INTEGER NOT NULL,
    "expiryDate" TIMESTAMP(3) NOT NULL,
    "status" "DocumentExpiryNotificationStatus" NOT NULL DEFAULT 'PENDING',
    "channel" "DocumentExpiryNotificationChannel",
    "attemptedAt" TIMESTAMP(3),
    "deliveredAt" TIMESTAMP(3),
    "failureReason" TEXT,
    "attemptCount" INTEGER NOT NULL DEFAULT 0,
    "nextAttemptAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "document_expiry_notification_records_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "document_expiry_notification_records_tenantId_status_idx" ON "document_expiry_notification_records"("tenantId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "document_expiry_notification_records_complianceDocumentId_m_key" ON "document_expiry_notification_records"("complianceDocumentId", "milestone", "expiryDate");

-- AddForeignKey
ALTER TABLE "document_expiry_notification_records" ADD CONSTRAINT "document_expiry_notification_records_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "document_expiry_notification_records" ADD CONSTRAINT "document_expiry_notification_records_complianceDocumentId_fkey" FOREIGN KEY ("complianceDocumentId") REFERENCES "compliance_documents"("id") ON DELETE CASCADE ON UPDATE CASCADE;
