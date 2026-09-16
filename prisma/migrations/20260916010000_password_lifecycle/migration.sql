-- R-24 password lifecycle. Additive: two nullable/defaulted columns, no data change.
-- Existing users keep mustChangePassword = false; only provisioning and administrator resets set it.
-- AlterTable
ALTER TABLE "users" ADD COLUMN     "mustChangePassword" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "passwordChangedAt" TIMESTAMP(3);
