import "server-only";
import { prisma } from "@/lib/db/prisma";
import { requirePermission } from "@/lib/auth/authorize";
import { getOnboardingSummary } from "@/lib/repositories/onboarding-repository";
import { getTrackerConfiguration, checkTrackerProviderHealth } from "@/lib/repositories/tracker-provider-config-repository";
import { getGovernanceSettings } from "@/lib/repositories/governance-settings-repository";
import { CustomerTenantNotFoundError } from "@/lib/repositories/support-access-repository";
import type { AuthenticatedSession } from "@/lib/auth/session";

/**
 * Pilot V1 Workstream 8 — per-customer platform pilot-readiness view.
 * Same boundary as getCustomerHealthSummaries() (support-access-
 * repository.ts SUPPORT-001): gated by platformTenant:VIEW alone, no active
 * SupportAccessSession required, and deliberately exposes only aggregate
 * counts/status/configuration — never individual business records (no
 * driver names, no vehicle lists, no evidence). This is a detail view of
 * exactly that same class of data for one tenant, not a new access tier.
 *
 * Every section reuses an existing repository rather than recomputing:
 * onboarding (onboarding-repository.ts), tracker state (tracker-provider-
 * config-repository.ts), governance rules (governance-settings-repository.ts).
 * Only two fields have no other authoritative source in this system — UAT
 * execution and Android/device readiness — and those are the sole purpose
 * of the new TenantPilotReadiness table (manually attested by a Genbridge
 * platform user, matching the product brief's explicit instruction).
 */

const PLATFORM_TENANT_SLUG = "platform";

export async function getPlatformPilotReadiness(session: AuthenticatedSession, tenantId: string) {
  await requirePermission(session, "platformTenant", "VIEW");

  const tenant = await prisma.tenant.findFirst({ where: { id: tenantId, slug: { not: PLATFORM_TENANT_SLUG } } });
  if (!tenant) throw new CustomerTenantNotFoundError();

  const [onboarding, trackerConfiguration, trackerHealth, governanceSettings, manualReadiness] = await Promise.all([
    getOnboardingSummary(tenantId),
    getTrackerConfiguration(tenantId),
    checkTrackerProviderHealth(tenantId),
    getGovernanceSettings(tenantId),
    prisma.tenantPilotReadiness.findUnique({ where: { tenantId } }),
  ]);
  const [gateCount, driverCount, activeUserCount, totalDocumentCount, expiredDocumentCount] = await Promise.all([
    prisma.gate.count({ where: { tenantId, archivedAt: null } }),
    prisma.driver.count({ where: { tenantId, archivedAt: null } }),
    prisma.user.count({ where: { tenantId, status: "ACTIVE" } }),
    prisma.complianceDocument.count({ where: { tenantId, archivedAt: null } }),
    prisma.complianceDocument.count({ where: { tenantId, archivedAt: null, expiryDate: { lt: new Date() } } }),
  ]);

  const nonDefaultGovernanceSettings = governanceSettings.filter((setting) => !setting.isDefault).length;

  const blockers: string[] = [];
  if (!onboarding?.onboarding.completedAt) blockers.push("Onboarding has not been completed.");
  if (trackerConfiguration.provider === "disabled") blockers.push("No tracker provider selected.");
  else if (trackerConfiguration.connectionState === "AWAITING_CREDENTIALS") blockers.push("Tracker provider selected but credentials are not configured.");
  else if (trackerConfiguration.connectionState === "MAPPING_REQUIRED" || trackerConfiguration.unmappedVehicleCount > 0) blockers.push(`${trackerConfiguration.unmappedVehicleCount} vehicle(s) have no tracker mapping.`);
  else if (trackerConfiguration.connectionState === "UNAVAILABLE") blockers.push("Tracker provider is not yet available (adapter not built/activated).");
  if (expiredDocumentCount > 0) blockers.push(`${expiredDocumentCount} compliance document(s) already expired.`);
  if (!manualReadiness || manualReadiness.uatStatus !== "READY") blockers.push("Human UAT has not been recorded as complete.");
  if (!manualReadiness || manualReadiness.androidDeviceReadiness !== "READY") blockers.push("Android device readiness has not been recorded as complete.");
  if ((onboarding?.counts.loadedVehicles ?? 0) === 0) blockers.push("No vehicles loaded.");
  if (driverCount === 0) blockers.push("No drivers loaded.");

  return {
    tenant: { id: tenant.id, name: tenant.name, slug: tenant.slug, status: tenant.status, subscriptionStatus: tenant.subscriptionStatus, timezone: tenant.timezone },
    onboarding: {
      completed: Boolean(onboarding?.onboarding.completedAt),
      currentStep: onboarding?.onboarding.currentStep ?? 1,
      completedSections: onboarding?.onboarding.completedSections ?? [],
      readiness: onboarding?.readiness ?? null,
    },
    fleet: {
      siteCount: onboarding?.counts.sites ?? 0,
      gateCount,
      vehicleCount: onboarding?.counts.loadedVehicles ?? 0,
      driverCount,
      activeUserCount,
    },
    tracker: {
      provider: trackerConfiguration.provider,
      providerLabel: trackerConfiguration.providerLabel,
      connectionState: trackerConfiguration.connectionState,
      credentialsConfigured: trackerConfiguration.credentialsConfigured,
      mappedVehicleCount: trackerConfiguration.mappedVehicleCount,
      unmappedVehicleCount: trackerConfiguration.unmappedVehicleCount,
      healthy: trackerHealth.healthy,
    },
    compliance: { totalDocuments: totalDocumentCount, expiredDocuments: expiredDocumentCount },
    governance: { configuredCount: nonDefaultGovernanceSettings, totalSettings: governanceSettings.length, settings: governanceSettings },
    uat: { status: manualReadiness?.uatStatus ?? "NOT_STARTED", notes: manualReadiness?.uatNotes ?? null },
    androidDevice: { status: manualReadiness?.androidDeviceReadiness ?? "NOT_STARTED", notes: manualReadiness?.androidDeviceNotes ?? null },
    lastReadinessUpdateAt: manualReadiness?.updatedAt ?? null,
    blockers,
  };
}

export { updatePlatformPilotReadiness, type UpdatePilotReadinessInput } from "@/lib/repositories/platform-pilot-readiness-write";
