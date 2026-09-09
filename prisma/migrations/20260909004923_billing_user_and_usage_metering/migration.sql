-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "InvoiceLineItemKind" ADD VALUE 'USER_FEE';
ALTER TYPE "InvoiceLineItemKind" ADD VALUE 'WHATSAPP_USAGE';
ALTER TYPE "InvoiceLineItemKind" ADD VALUE 'OCR_USAGE';
ALTER TYPE "InvoiceLineItemKind" ADD VALUE 'TRANSFER_OVERAGE';

-- AlterTable
ALTER TABLE "billable_vehicle_snapshots" ADD COLUMN     "billableUserCount" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "includedUsersApplied" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "perUserFeeMinorUnitsApplied" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "userIds" TEXT[] DEFAULT ARRAY[]::TEXT[];

-- AlterTable
ALTER TABLE "platform_billing_settings" ADD COLUMN     "defaultIncludedOcrPages" INTEGER NOT NULL DEFAULT 500,
ADD COLUMN     "defaultIncludedStorageBytes" DOUBLE PRECISION NOT NULL DEFAULT 26843545600,
ADD COLUMN     "defaultIncludedTransferBytes" DOUBLE PRECISION NOT NULL DEFAULT 107374182400,
ADD COLUMN     "defaultIncludedUsers" INTEGER NOT NULL DEFAULT 5,
ADD COLUMN     "defaultIncludedWhatsAppMessages" INTEGER NOT NULL DEFAULT 200,
ADD COLUMN     "defaultPerUserFeeMinorUnits" INTEGER NOT NULL DEFAULT 7900,
ALTER COLUMN "defaultBaseFeeMinorUnits" SET DEFAULT 399900,
ALTER COLUMN "defaultPerVehicleFeeMinorUnits" SET DEFAULT 12900;

-- AlterTable
ALTER TABLE "platform_pricing_versions" ADD COLUMN     "includedUsers" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "perUserFeeMinorUnits" INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "tenant_pricing_agreements" ADD COLUMN     "includedUsers" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "perUserFeeMinorUnits" INTEGER NOT NULL DEFAULT 0;
