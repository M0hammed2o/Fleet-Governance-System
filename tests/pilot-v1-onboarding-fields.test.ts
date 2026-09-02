import { describe, it, expect } from "vitest";
import { prisma } from "@/lib/db/prisma";
import { getOnboardingSummary, updateOnboarding } from "@/lib/repositories/onboarding-repository";
import { createSite, updateSite } from "@/lib/repositories/site-repository";
import { createDriver as createDriverRepo } from "@/lib/repositories/driver-repository";
import { createVehicle } from "@/lib/repositories/vehicle-repository";
import { createTenant, createRole, createUser } from "./helpers/fixtures";

// Pilot V1 Workstream 3 — proves the onboarding company step actually
// persists the required fields (including into TenantBillingProfile, the
// deliberately-chosen authoritative home for legal/trading name, VAT and
// billing address — see onboarding-repository.ts), and that the previously
// dead Site.timezoneOverride field and the new Vehicle/Driver fields are now
// genuinely settable end-to-end.

describe("Pilot V1 — onboarding company step wires TenantBillingProfile", () => {
  it("persists legal name, trading name, VAT and billing address into TenantBillingProfile, and registration number backfills once", async () => {
    const tenant = await createTenant();
    const role = await createRole(tenant.id);
    const user = await createUser({ tenantId: tenant.id, roleId: role.id, email: `${crypto.randomUUID()}@example.test` });

    await updateOnboarding(tenant.id, user.id, {
      company: {
        name: "Acme Logistics Workspace",
        companyRegistrationNumber: "2024/123456/07",
        industry: "Logistics",
        primaryContactName: "Jane Operations",
        contactEmail: "ops@example.test",
        contactPhone: "+27110000000",
        address: "1 Example Street",
        operatingRegion: "Gauteng",
        timezone: "Africa/Johannesburg",
        departments: ["Operations"],
        legalName: "Acme Logistics (Pty) Ltd",
        tradingName: "Acme Logistics",
        vatNumber: "4123456789",
        billingAddressLine1: "1 Example Street",
        billingCity: "Johannesburg",
        billingPostalCode: "2000",
        billingCountry: "South Africa",
      },
    });

    const summary = await getOnboardingSummary(tenant.id);
    expect(summary?.tenant.primaryContactName).toBe("Jane Operations");
    expect(summary?.tenant.operatingRegion).toBe("Gauteng");
    expect(summary?.tenant.billingProfile).toMatchObject({
      registeredBusinessName: "Acme Logistics (Pty) Ltd",
      tradingName: "Acme Logistics",
      vatNumber: "4123456789",
      billingCity: "Johannesburg",
      billingPostalCode: "2000",
      billingCountry: "South Africa",
    });

    const profile = await prisma.tenantBillingProfile.findUniqueOrThrow({ where: { tenantId: tenant.id } });
    expect(profile.registrationNumber).toBe("2024/123456/07");

    // Second save changes the registration number on Tenant, but must NOT
    // silently overwrite the already-backfilled billing-profile value —
    // TenantBillingProfile.registrationNumber is authoritative once set.
    await updateOnboarding(tenant.id, user.id, {
      company: {
        name: "Acme Logistics Workspace",
        companyRegistrationNumber: "9999/999999/07",
        tradingName: "Acme Logistics Group",
        departments: ["Operations"],
      },
    });
    const profileAfter = await prisma.tenantBillingProfile.findUniqueOrThrow({ where: { tenantId: tenant.id } });
    expect(profileAfter.registrationNumber).toBe("2024/123456/07");
    expect(profileAfter.tradingName).toBe("Acme Logistics Group");
  });
});

describe("Pilot V1 — previously dead Site.timezoneOverride is now settable end-to-end", () => {
  it("persists timezoneOverride on create and update", async () => {
    const tenant = await createTenant();
    const site = await createSite(tenant.id, { name: "Depot A", timezoneOverride: "Africa/Windhoek" });
    expect(site.timezoneOverride).toBe("Africa/Windhoek");

    await updateSite(tenant.id, site.id, { timezoneOverride: "Europe/London" });
    const updated = await prisma.site.findUniqueOrThrow({ where: { id: site.id } });
    expect(updated.timezoneOverride).toBe("Europe/London");
  });
});

describe("Pilot V1 — Vehicle.fuelConsumptionLper100km and Driver.identityReference are settable", () => {
  it("persists fuelConsumptionLper100km on a vehicle", async () => {
    const tenant = await createTenant();
    const vehicle = await createVehicle(tenant.id, { registrationNumber: `TEST-${crypto.randomUUID().slice(0, 8)}`, fuelConsumptionLper100km: 12.5 });
    expect(vehicle.fuelConsumptionLper100km).toBe(12.5);
  });

  it("persists identityReference on a driver", async () => {
    const tenant = await createTenant();
    const driver = await createDriverRepo(tenant.id, { name: "Test Driver", identityReference: "8001015009087" });
    expect(driver.identityReference).toBe("8001015009087");
  });
});

describe("Pilot V1 — reading onboarding progress must never have a persistent side effect", () => {
  it("calling getOnboardingSummary() on a tenant with no TenantOnboarding row never creates one — a bare read must never flip login's onboardingRequired for good", async () => {
    // A tenant that has been operational for a long time without ever
    // going through the onboarding wizard (e.g. seeded directly) has no
    // TenantOnboarding row at all — exactly the state a merely-viewed
    // onboarding page must never persistently change.
    const tenant = await createTenant();
    expect(await prisma.tenantOnboarding.findUnique({ where: { tenantId: tenant.id } })).toBeNull();

    const summary = await getOnboardingSummary(tenant.id);
    expect(summary?.onboarding.currentStep).toBe(1);
    expect(summary?.onboarding.completedAt).toBeNull();

    // The read must not have persisted anything — this is the exact
    // regression that once silently flipped POST /api/auth/login's
    // onboardingRequired from false to true forever, the moment anyone
    // merely viewed an already-operational tenant's onboarding page once.
    expect(await prisma.tenantOnboarding.findUnique({ where: { tenantId: tenant.id } })).toBeNull();

    // Calling it again is equally side-effect-free and returns the same shape.
    const secondSummary = await getOnboardingSummary(tenant.id);
    expect(secondSummary?.onboarding.currentStep).toBe(1);
    expect(await prisma.tenantOnboarding.findUnique({ where: { tenantId: tenant.id } })).toBeNull();
  });

  it("an actual write (updateOnboarding) still correctly creates the row, unlike a bare read", async () => {
    const tenant = await createTenant();
    const role = await createRole(tenant.id);
    const user = await createUser({ tenantId: tenant.id, roleId: role.id, email: `${crypto.randomUUID()}@example.test` });

    await updateOnboarding(tenant.id, user.id, { currentStep: 2, completedSections: ["company"] });
    const row = await prisma.tenantOnboarding.findUnique({ where: { tenantId: tenant.id } });
    expect(row).not.toBeNull();
    expect(row?.currentStep).toBe(2);
  });
});
