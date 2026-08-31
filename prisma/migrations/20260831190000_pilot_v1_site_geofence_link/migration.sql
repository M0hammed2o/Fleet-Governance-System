-- AlterTable
ALTER TABLE "sites" ADD COLUMN     "geofenceId" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "sites_geofenceId_key" ON "sites"("geofenceId");

-- AddForeignKey
ALTER TABLE "sites" ADD CONSTRAINT "sites_geofenceId_fkey" FOREIGN KEY ("geofenceId") REFERENCES "geofences"("id") ON DELETE SET NULL ON UPDATE CASCADE;
