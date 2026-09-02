-- AlterEnum
ALTER TYPE "ComplianceDocumentType" ADD VALUE 'SERVICE_INVOICE';
ALTER TYPE "ComplianceDocumentType" ADD VALUE 'FUEL_RECEIPT';

-- AlterEnum
ALTER TYPE "DocumentIntelligenceClass" ADD VALUE 'SERVICE_INVOICE';
ALTER TYPE "DocumentIntelligenceClass" ADD VALUE 'FUEL_RECEIPT';

-- AlterTable
ALTER TABLE "document_extractions" ADD COLUMN     "lineItems" JSONB,
ADD COLUMN     "movementMatchCheck" JSONB;
