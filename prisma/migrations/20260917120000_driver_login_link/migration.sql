-- Driver <-> User link, so a driver can sign in to the Staff app and see their own day.
-- Additive only: one nullable column on an existing table, no backfill, no change to any
-- existing row. Every driver keeps working with userId NULL, which is the normal case -- a
-- Driver is an operational record first and an account holder second.

-- AlterTable
ALTER TABLE "drivers" ADD COLUMN "userId" TEXT;

-- CreateIndex
-- Unique: one login belongs to at most one driver. This is what makes "resolve the driver
-- from the signed-in user" safe as an access-control primitive.
CREATE UNIQUE INDEX "drivers_userId_key" ON "drivers"("userId");

-- AddForeignKey
-- ON DELETE SET NULL: removing someone's account must never delete the operational history
-- attached to their driver record.
ALTER TABLE "drivers" ADD CONSTRAINT "drivers_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
