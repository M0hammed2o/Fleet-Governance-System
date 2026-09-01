-- CreateEnum
CREATE TYPE "DocumentIntelligenceClass" AS ENUM ('DRIVER_LICENCE', 'PDP', 'VEHICLE_LICENCE', 'ROADWORTHY_CERTIFICATE', 'DELIVERY_NOTE', 'UNKNOWN');

-- CreateEnum
CREATE TYPE "DocumentExtractionStatus" AS ENUM ('QUEUED', 'PROCESSING', 'EXTRACTED', 'NEEDS_REVIEW', 'CONFIRMED', 'FAILED', 'UNSUPPORTED');

-- CreateTable
CREATE TABLE "document_extractions" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "mediaAssetId" TEXT NOT NULL,
    "providerId" TEXT NOT NULL,
    "status" "DocumentExtractionStatus" NOT NULL DEFAULT 'QUEUED',
    "documentClass" "DocumentIntelligenceClass",
    "classificationConfidence" DOUBLE PRECISION,
    "extractedFields" JSONB,
    "reviewedByUserId" TEXT,
    "reviewedAt" TIMESTAMP(3),
    "reviewDecisions" JSONB,
    "failureReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "document_extractions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "document_extractions_mediaAssetId_key" ON "document_extractions"("mediaAssetId");

-- CreateIndex
CREATE INDEX "document_extractions_tenantId_idx" ON "document_extractions"("tenantId");

-- CreateIndex
CREATE INDEX "document_extractions_tenantId_status_idx" ON "document_extractions"("tenantId", "status");

-- AddForeignKey
ALTER TABLE "document_extractions" ADD CONSTRAINT "document_extractions_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "document_extractions" ADD CONSTRAINT "document_extractions_mediaAssetId_fkey" FOREIGN KEY ("mediaAssetId") REFERENCES "media_assets"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "document_extractions" ADD CONSTRAINT "document_extractions_reviewedByUserId_fkey" FOREIGN KEY ("reviewedByUserId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
