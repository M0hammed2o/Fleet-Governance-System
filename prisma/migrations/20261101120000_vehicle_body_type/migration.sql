-- Additive, nullable: no existing row changes. Rollback:
--   ALTER TABLE "vehicles" DROP COLUMN "bodyType"; DROP TYPE "VehicleBodyType";
CREATE TYPE "VehicleBodyType" AS ENUM ('ARTICULATED_TRUCK', 'BOX_TRUCK', 'TANKER', 'SINGLE_CAB_BAKKIE', 'DOUBLE_CAB_BAKKIE', 'PANEL_VAN', 'MINIBUS', 'SEDAN', 'SUV');

ALTER TABLE "vehicles" ADD COLUMN "bodyType" "VehicleBodyType";
