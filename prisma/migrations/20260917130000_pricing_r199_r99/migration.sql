-- Founder decision 2026-09-17: R199 per active vehicle per month (was R129) and R99 per
-- billable user above the 5 included (was R79). The R3,999 base fee, 5 included users, 25 GB
-- storage and 100 GB fair-use transfer are unchanged.
--
-- Defaults only. Deliberately NO UPDATE statement: an existing platform settings row keeps the
-- figures it was configured with, every issued invoice keeps the amount it was issued at, and
-- every signed pricing agreement keeps its agreed rate. Moving a tenant onto the new pricing is
-- a commercial decision made through the platform billing settings, not a migration.

-- AlterTable
ALTER TABLE "platform_billing_settings" ALTER COLUMN "defaultPerVehicleFeeMinorUnits" SET DEFAULT 19900;
ALTER TABLE "platform_billing_settings" ALTER COLUMN "defaultPerUserFeeMinorUnits" SET DEFAULT 9900;
