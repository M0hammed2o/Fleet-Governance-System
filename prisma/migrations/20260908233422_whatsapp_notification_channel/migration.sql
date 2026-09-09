-- CreateEnum
CREATE TYPE "WhatsAppNotificationStatus" AS ENUM ('PENDING', 'SENT', 'FAILED');

-- CreateEnum
CREATE TYPE "WhatsAppNotificationChannel" AS ENUM ('DEV_CONSOLE', 'NOOP');

-- CreateTable
CREATE TABLE "tenant_whatsapp_preferences" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "optedIn" BOOLEAN NOT NULL DEFAULT false,
    "phoneNumber" TEXT,
    "enabledCategories" TEXT[] DEFAULT ARRAY['DOCUMENT_EXPIRING', 'OVERDUE_RETURN', 'MOVEMENT_AWAITING_APPROVAL', 'VEHICLE_POLICY_VIOLATION', 'TRACKER_UNAVAILABLE', 'GOVERNANCE_INDICATOR', 'VEHICLE_DEFECT', 'INVESTIGATION_ASSIGNED', 'UNEXPECTED_STOP']::TEXT[],
    "approvedTemplateCategories" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "configuredByUserId" TEXT,

    CONSTRAINT "tenant_whatsapp_preferences_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "whatsapp_notification_records" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "noticeKey" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "severity" TEXT NOT NULL,
    "status" "WhatsAppNotificationStatus" NOT NULL DEFAULT 'PENDING',
    "channel" "WhatsAppNotificationChannel",
    "attemptedAt" TIMESTAMP(3),
    "deliveredAt" TIMESTAMP(3),
    "failureReason" TEXT,
    "attemptCount" INTEGER NOT NULL DEFAULT 0,
    "nextAttemptAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "whatsapp_notification_records_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "tenant_whatsapp_preferences_tenantId_key" ON "tenant_whatsapp_preferences"("tenantId");

-- CreateIndex
CREATE INDEX "whatsapp_notification_records_tenantId_status_idx" ON "whatsapp_notification_records"("tenantId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "whatsapp_notification_records_tenantId_noticeKey_key" ON "whatsapp_notification_records"("tenantId", "noticeKey");

-- AddForeignKey
ALTER TABLE "tenant_whatsapp_preferences" ADD CONSTRAINT "tenant_whatsapp_preferences_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant_whatsapp_preferences" ADD CONSTRAINT "tenant_whatsapp_preferences_configuredByUserId_fkey" FOREIGN KEY ("configuredByUserId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "whatsapp_notification_records" ADD CONSTRAINT "whatsapp_notification_records_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;
