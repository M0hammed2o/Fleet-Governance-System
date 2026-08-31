-- AlterTable
ALTER TABLE "drivers" ADD COLUMN     "identityReference" TEXT;

-- AlterTable
ALTER TABLE "tenants" ADD COLUMN     "logoMediaAssetId" TEXT,
ADD COLUMN     "operatingRegion" TEXT,
ADD COLUMN     "primaryContactName" TEXT;

-- AlterTable
ALTER TABLE "vehicles" ADD COLUMN     "fuelConsumptionLper100km" DOUBLE PRECISION;

-- CreateIndex
CREATE UNIQUE INDEX "tenants_logoMediaAssetId_key" ON "tenants"("logoMediaAssetId");

-- AddForeignKey
ALTER TABLE "tenants" ADD CONSTRAINT "tenants_logoMediaAssetId_fkey" FOREIGN KEY ("logoMediaAssetId") REFERENCES "media_assets"("id") ON DELETE SET NULL ON UPDATE CASCADE;
