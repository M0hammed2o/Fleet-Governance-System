import "server-only";
import { prisma } from "@/lib/db/prisma";
import { tenantWhere } from "@/lib/db/tenant-scope";
import { recordAudit } from "@/lib/audit/record-audit";
import type { Prisma } from "@/generated/prisma/client";
import type { OnboardingUpdateInput } from "@/lib/validation/demo";

export class InvalidLogoMediaAssetError extends Error {
  constructor() {
    super("That media asset does not belong to this tenant.");
    this.name = "InvalidLogoMediaAssetError";
  }
}

export async function getOnboardingSummary(tenantId: string) {
  const [tenant, billingProfile, progress, loadedVehicles, drivers, sites, gates, staff, assignments] = await Promise.all([
    prisma.tenant.findUnique({ where: { id: tenantId }, select: { id: true, name: true, slug: true, companyRegistrationNumber: true, industry: true, primaryContactName: true, contactEmail: true, contactPhone: true, address: true, operatingRegion: true, timezone: true, logoMediaAssetId: true, departments: true, demoWorkspace: true, demoDisclosureVersion: true } }),
    prisma.tenantBillingProfile.findUnique({ where: { tenantId }, select: { registeredBusinessName: true, tradingName: true, vatNumber: true, billingAddressLine1: true, billingAddressLine2: true, billingCity: true, billingPostalCode: true, billingCountry: true } }),
    prisma.tenantOnboarding.findUnique({ where: { tenantId } }),
    prisma.vehicle.count({ where: { tenantId, archivedAt: null } }),
    prisma.driver.count({ where: { tenantId, archivedAt: null } }),
    prisma.site.count({ where: { tenantId, archivedAt: null } }),
    prisma.gate.count({ where: { tenantId, archivedAt: null } }),
    prisma.user.count({ where: { tenantId } }),
    prisma.driverVehicleAssignment.count({ where: { tenantId, status: "ACTIVE", effectiveTo: null } }),
  ]);
  if (!tenant) return null;
  // Deliberately never persisted here: a bare read (viewing the onboarding
  // page, or any GET /api/onboarding call) must never have a lasting side
  // effect. It previously called tenantOnboarding.create() on first read,
  // which — for a tenant that had gone its whole life without ever having
  // a TenantOnboarding row (e.g. seeded directly, never through this
  // wizard) — silently flipped POST /api/auth/login's onboardingRequired
  // check from false to true forever after, the moment *anyone* merely
  // viewed the page once. The real row is only ever created by an actual
  // write (updateOnboarding()'s own upsert() below) — this in-memory
  // default has the identical shape so the summary response is unchanged.
  const onboarding = progress ?? {
    id: "", tenantId, currentStep: 1, completedSections: [] as string[],
    declaredFleetSize: null, fleetComposition: null, completedAt: null,
    createdAt: new Date(0), updatedAt: new Date(0),
  };
  const declaredFleetSize = onboarding.declaredFleetSize ?? 0;
  const readiness = {
    company: Boolean(tenant.name && tenant.industry),
    fleet: onboarding.declaredFleetSize !== null,
    sites: sites > 0 && gates > 0,
    vehicles: loadedVehicles > 0,
    drivers: drivers > 0,
    staff: staff > 1,
    assignments: assignments > 0,
  };
  return {
    tenant: { ...tenant, billingProfile: billingProfile ?? null },
    onboarding,
    counts: {
      declaredFleetSize,
      loadedVehicles,
      outstandingVehicles: Math.max(0, declaredFleetSize - loadedVehicles),
      drivers,
      sites,
      gates,
      staff,
      assignments,
    },
    readiness,
  };
}

export async function updateOnboarding(tenantId: string, actorUserId: string, input: OnboardingUpdateInput) {
  // Tenant-ownership-of-a-foreign-key check — same pattern as the driver
  // route's portraitMediaAssetId check (D-007): a tenant must never be able
  // to point its own Tenant.logoMediaAssetId at a media asset it doesn't
  // own, which would create a persistent cross-tenant FK linkage.
  if (input.company?.logoMediaAssetId) {
    const asset = await prisma.mediaAsset.findFirst({
      where: tenantWhere(tenantId, { id: input.company.logoMediaAssetId, binaryDeletedAt: null }),
    });
    if (!asset) throw new InvalidLogoMediaAssetError();
  }
  return prisma.$transaction(async (tx) => {
    if (input.company) {
      await tx.tenant.update({
        where: { id: tenantId },
        data: {
          name: input.company.name,
          companyRegistrationNumber: input.company.companyRegistrationNumber,
          industry: input.company.industry,
          primaryContactName: input.company.primaryContactName,
          contactEmail: input.company.contactEmail,
          contactPhone: input.company.contactPhone,
          address: input.company.address,
          operatingRegion: input.company.operatingRegion,
          ...(input.company.timezone ? { timezone: input.company.timezone } : {}),
          logoMediaAssetId: input.company.logoMediaAssetId,
          departments: input.company.departments,
        },
      });

      const hasBillingFields = [
        input.company.legalName, input.company.tradingName, input.company.vatNumber,
        input.company.billingAddressLine1, input.company.billingAddressLine2,
        input.company.billingCity, input.company.billingPostalCode, input.company.billingCountry,
      ].some((value) => value !== undefined);
      if (hasBillingFields) {
        const existingProfile = await tx.tenantBillingProfile.findUnique({ where: { tenantId } });
        await tx.tenantBillingProfile.upsert({
          where: { tenantId },
          create: {
            tenantId,
            registeredBusinessName: input.company.legalName ?? null,
            tradingName: input.company.tradingName ?? null,
            // Registration number is collected once, at onboarding — backfill
            // the billing profile from it rather than asking the tenant to
            // enter the same value twice (deliberate boundary: from this
            // point on, TenantBillingProfile.registrationNumber is the
            // authoritative value for billing/invoicing purposes).
            registrationNumber: input.company.companyRegistrationNumber ?? null,
            vatNumber: input.company.vatNumber ?? null,
            billingAddressLine1: input.company.billingAddressLine1 ?? null,
            billingAddressLine2: input.company.billingAddressLine2 ?? null,
            billingCity: input.company.billingCity ?? null,
            billingPostalCode: input.company.billingPostalCode ?? null,
            ...(input.company.billingCountry ? { billingCountry: input.company.billingCountry } : {}),
          },
          update: {
            ...(input.company.legalName !== undefined ? { registeredBusinessName: input.company.legalName } : {}),
            ...(input.company.tradingName !== undefined ? { tradingName: input.company.tradingName } : {}),
            ...(!existingProfile?.registrationNumber && input.company.companyRegistrationNumber ? { registrationNumber: input.company.companyRegistrationNumber } : {}),
            ...(input.company.vatNumber !== undefined ? { vatNumber: input.company.vatNumber } : {}),
            ...(input.company.billingAddressLine1 !== undefined ? { billingAddressLine1: input.company.billingAddressLine1 } : {}),
            ...(input.company.billingAddressLine2 !== undefined ? { billingAddressLine2: input.company.billingAddressLine2 } : {}),
            ...(input.company.billingCity !== undefined ? { billingCity: input.company.billingCity } : {}),
            ...(input.company.billingPostalCode !== undefined ? { billingPostalCode: input.company.billingPostalCode } : {}),
            ...(input.company.billingCountry ? { billingCountry: input.company.billingCountry } : {}),
          },
        });
      }
    }
    const data: Prisma.TenantOnboardingUpdateInput = {};
    if (input.currentStep !== undefined) data.currentStep = input.currentStep;
    if (input.completedSections !== undefined) data.completedSections = [...new Set(input.completedSections)];
    if (input.fleet) {
      data.declaredFleetSize = input.fleet.declaredFleetSize;
      data.fleetComposition = input.fleet.fleetComposition as Prisma.InputJsonValue;
    }
    if (input.complete) {
      data.completedAt = new Date();
      data.currentStep = 8;
    }
    const progress = await tx.tenantOnboarding.upsert({
      where: { tenantId },
      create: { tenantId, ...data } as Prisma.TenantOnboardingUncheckedCreateInput,
      update: data,
    });
    await recordAudit({
      tenantId,
      userId: actorUserId,
      action: input.complete ? "demo.onboardingCompleted" : "demo.onboardingSaved",
      entityType: "TenantOnboarding",
      entityId: progress.id,
      afterValue: { currentStep: progress.currentStep, completedSections: progress.completedSections, declaredFleetSize: progress.declaredFleetSize, completed: Boolean(progress.completedAt) },
    }, tx);
    return progress;
  });
}
