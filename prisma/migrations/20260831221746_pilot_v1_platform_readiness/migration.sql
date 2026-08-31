-- CreateEnum
CREATE TYPE "PilotReadinessStageStatus" AS ENUM ('NOT_STARTED', 'IN_PROGRESS', 'READY', 'BLOCKED');

-- CreateTable
CREATE TABLE "tenant_pilot_readiness" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "uatStatus" "PilotReadinessStageStatus" NOT NULL DEFAULT 'NOT_STARTED',
    "uatNotes" TEXT,
    "androidDeviceReadiness" "PilotReadinessStageStatus" NOT NULL DEFAULT 'NOT_STARTED',
    "androidDeviceNotes" TEXT,
    "updatedByUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "tenant_pilot_readiness_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "tenant_pilot_readiness_tenantId_key" ON "tenant_pilot_readiness"("tenantId");

-- AddForeignKey
ALTER TABLE "tenant_pilot_readiness" ADD CONSTRAINT "tenant_pilot_readiness_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant_pilot_readiness" ADD CONSTRAINT "tenant_pilot_readiness_updatedByUserId_fkey" FOREIGN KEY ("updatedByUserId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
