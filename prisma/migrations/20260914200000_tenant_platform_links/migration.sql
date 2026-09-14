-- GenBridge Core link (cutover seam). Additive only: one new table, no change to existing data.
-- CreateTable
CREATE TABLE "tenant_platform_links" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "coreOrganisationId" UUID NOT NULL,
    "linkedByUserId" TEXT NOT NULL,
    "linkedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "tenant_platform_links_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "tenant_platform_links_tenantId_key" ON "tenant_platform_links"("tenantId");

-- CreateIndex
CREATE UNIQUE INDEX "tenant_platform_links_coreOrganisationId_key" ON "tenant_platform_links"("coreOrganisationId");

-- AddForeignKey
ALTER TABLE "tenant_platform_links" ADD CONSTRAINT "tenant_platform_links_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;
