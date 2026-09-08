-- CreateEnum
CREATE TYPE "InspectionItemDirection" AS ENUM ('BOTH', 'DEPARTURE', 'RETURN');

-- CreateEnum
CREATE TYPE "InspectionCadenceType" AS ENUM ('EVERY_MOVEMENT', 'TIME_INTERVAL', 'DISTANCE_INTERVAL', 'TIME_OR_DISTANCE_INTERVAL');

-- CreateEnum
CREATE TYPE "InspectionEvidenceRequirement" AS ENUM ('NEVER', 'ON_PROBLEM', 'ALWAYS');

-- DropForeignKey
ALTER TABLE "tracker_vehicle_mappings" DROP CONSTRAINT "tracker_vehicle_mappings_createdByUserId_fkey";

-- DropForeignKey
ALTER TABLE "tracker_vehicle_mappings" DROP CONSTRAINT "tracker_vehicle_mappings_tenant_created_by_fkey";

-- DropForeignKey
ALTER TABLE "tracker_vehicle_mappings" DROP CONSTRAINT "tracker_vehicle_mappings_tenant_ended_by_fkey";

-- DropForeignKey
ALTER TABLE "tracker_vehicle_mappings" DROP CONSTRAINT "tracker_vehicle_mappings_tenant_vehicle_fkey";

-- AlterTable
ALTER TABLE "gate_event_inspection_items" ADD COLUMN     "vehicleOdometerAtCompletion" INTEGER;

-- AlterTable
ALTER TABLE "inspection_items" ADD COLUMN     "cadenceIntervalDays" INTEGER,
ADD COLUMN     "cadenceIntervalKm" INTEGER,
ADD COLUMN     "cadenceType" "InspectionCadenceType" NOT NULL DEFAULT 'EVERY_MOVEMENT',
ADD COLUMN     "direction" "InspectionItemDirection" NOT NULL DEFAULT 'BOTH',
ADD COLUMN     "evidenceRequirement" "InspectionEvidenceRequirement" NOT NULL DEFAULT 'ON_PROBLEM',
ADD COLUMN     "performedByRoleHint" TEXT;

-- AddForeignKey
ALTER TABLE "tracker_vehicle_mappings" ADD CONSTRAINT "tracker_vehicle_mappings_createdByUserId_fkey" FOREIGN KEY ("createdByUserId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
