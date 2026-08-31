import "server-only";
import { prisma } from "@/lib/db/prisma";
import { tenantWhere } from "@/lib/db/tenant-scope";
import { recordAudit } from "@/lib/audit/record-audit";
import { TRACKER_PROVIDERS } from "@/lib/config/runtime-config-core";
import { isRealProviderSelection, resolveTrackerProviderAdapter, TRACKER_PROVIDER_LABELS } from "@/lib/telematics/provider-registry";
import { hasConfiguredCredentials } from "@/lib/telematics/provider-credentials";
import type { TrackerConnectionState } from "@/generated/prisma/client";

export class TrackerProviderUnknownError extends Error {
  constructor(provider: string) {
    super(`"${provider}" is not a recognised tracker provider.`);
    this.name = "TrackerProviderUnknownError";
  }
}

export interface TrackerConfigurationSummary {
  provider: string;
  providerLabel: string;
  connectionState: TrackerConnectionState;
  credentialsConfigured: boolean;
  lastSuccessfulSyncAt: Date | null;
  lastErrorAt: Date | null;
  lastErrorMessage: string | null;
  configuredByUserId: string | null;
  updatedAt: Date | null;
  trackedVehicleCount: number;
  mappedVehicleCount: number;
  unmappedVehicleCount: number;
}

/**
 * Derives the honest connection state for a tenant's selected provider —
 * never reports CONNECTED merely because a provider name was picked.
 * `disabled` (no selection made) is always NOT_CONFIGURED regardless of
 * stored state, so a tenant can never accidentally appear connected after
 * reverting their selection.
 */
function deriveConnectionState(row: { provider: string; credentialsConfigured: boolean; connectionState: TrackerConnectionState } | null, mappedCount: number, unmappedCount: number): TrackerConnectionState {
  if (!row || row.provider === "disabled") return "NOT_CONFIGURED";
  if (row.provider === "synthetic" || row.provider === "mock") {
    // Deterministic simulator/mock — always usable once selected, no
    // external credential to await.
    return mappedCount === 0 && unmappedCount > 0 ? "MAPPING_REQUIRED" : "CONNECTED";
  }
  if (!isRealProviderSelection(row.provider)) return "NOT_CONFIGURED";
  if (!row.credentialsConfigured) return "AWAITING_CREDENTIALS";
  if (mappedCount === 0 && unmappedCount > 0) return "MAPPING_REQUIRED";
  // A real provider adapter with credentialsConfigured=true but no built
  // adapter is, today, always the fail-closed NotConfiguredTrackerAdapter —
  // report that honestly rather than CONNECTED.
  return "UNAVAILABLE";
}

// Pilot V1 Workstream 1C: mapping counts are scoped to the tenant's
// currently-selected provider. A vehicle mapped under "synthetic" (or any
// other provider) must never count toward "ctrack mapped" readiness once
// the tenant switches to ctrack — switching providers correctly resets
// mapping readiness to 0/fleet-size, even though the old mapping's history
// (and correction/provenance chain) is preserved untouched.
async function computeMappingCounts(tenantId: string, provider: string) {
  const [trackedVehicleCount, mappedVehicleCount] = await Promise.all([
    prisma.vehicle.count({ where: tenantWhere(tenantId, { archivedAt: null }) }),
    provider === "disabled"
      ? Promise.resolve(0)
      : prisma.trackerVehicleMapping.count({ where: tenantWhere(tenantId, { providerId: provider, effectiveTo: null }) }),
  ]);
  return { trackedVehicleCount, mappedVehicleCount, unmappedVehicleCount: Math.max(0, trackedVehicleCount - mappedVehicleCount) };
}

export async function getTrackerConfiguration(tenantId: string): Promise<TrackerConfigurationSummary> {
  const row = await prisma.tenantTrackerConfiguration.findUnique({ where: { tenantId } });
  const provider = row?.provider ?? "disabled";
  const counts = await computeMappingCounts(tenantId, provider);
  return {
    provider,
    providerLabel: TRACKER_PROVIDER_LABELS[provider as keyof typeof TRACKER_PROVIDER_LABELS] ?? provider,
    connectionState: deriveConnectionState(row, counts.mappedVehicleCount, counts.unmappedVehicleCount),
    credentialsConfigured: row?.credentialsConfigured ?? false,
    lastSuccessfulSyncAt: row?.lastSuccessfulSyncAt ?? null,
    lastErrorAt: row?.lastErrorAt ?? null,
    lastErrorMessage: row?.lastErrorMessage ?? null,
    configuredByUserId: row?.configuredByUserId ?? null,
    updatedAt: row?.updatedAt ?? null,
    ...counts,
  };
}

export interface SelectTrackerProviderInput {
  tenantId: string;
  provider: string;
  actorUserId: string;
}

/**
 * Tenant selects/changes its tracker provider — a policy decision, never an
 * actual connection attempt (no outbound call is made here). Selecting a
 * real, unimplemented provider is explicitly allowed (it's how a tenant
 * registers intent before Genbridge builds/activates that adapter) but
 * never implies the provider is connected — connectionState is always
 * derived honestly from actual adapter capability, not from this selection.
 *
 * credentialsConfigured is deliberately NOT a caller-supplied input (Pilot
 * V1 Workstream 1E) — a browser checkbox must never be able to claim
 * credentials exist. It is derived server-side from
 * provider-credentials.ts on every write, so it always reflects the actual
 * server environment, never what a client asserted.
 */
export async function selectTrackerProvider(input: SelectTrackerProviderInput): Promise<TrackerConfigurationSummary> {
  if (!(TRACKER_PROVIDERS as readonly string[]).includes(input.provider)) {
    throw new TrackerProviderUnknownError(input.provider);
  }
  const credentialsConfigured = hasConfiguredCredentials(input.provider);

  const existing = await prisma.tenantTrackerConfiguration.findUnique({ where: { tenantId: input.tenantId } });
  await prisma.tenantTrackerConfiguration.upsert({
    where: { tenantId: input.tenantId },
    create: {
      tenantId: input.tenantId,
      provider: input.provider,
      credentialsConfigured,
      connectionState: "NOT_CONFIGURED",
      configuredByUserId: input.actorUserId,
    },
    update: {
      provider: input.provider,
      credentialsConfigured,
      configuredByUserId: input.actorUserId,
    },
  });

  await recordAudit({
    tenantId: input.tenantId,
    userId: input.actorUserId,
    action: "trackerConfiguration.providerSelected",
    entityType: "TenantTrackerConfiguration",
    entityId: input.tenantId,
    beforeValue: existing ? { provider: existing.provider } : null,
    afterValue: { provider: input.provider, credentialsConfigured },
  });

  return getTrackerConfiguration(input.tenantId);
}

/** Records the outcome of a sync attempt against the tenant's currently selected provider — called from the sync flow, not directly by an API caller. */
export async function recordTrackerSyncOutcome(tenantId: string, outcome: { ok: true } | { ok: false; message: string }): Promise<void> {
  const row = await prisma.tenantTrackerConfiguration.findUnique({ where: { tenantId } });
  if (!row) return;
  await prisma.tenantTrackerConfiguration.update({
    where: { tenantId },
    data: outcome.ok
      ? { lastSuccessfulSyncAt: new Date() }
      : { lastErrorAt: new Date(), lastErrorMessage: outcome.message.slice(0, 500) },
  });
}

/** Health-check pass-through for the admin UI — never exposes provider secrets, only the boolean/typed result. */
export async function checkTrackerProviderHealth(tenantId: string): Promise<{ healthy: boolean; providerId: string }> {
  const config = await prisma.tenantTrackerConfiguration.findUnique({ where: { tenantId } });
  const provider = config?.provider ?? "disabled";
  if (provider === "disabled") return { healthy: false, providerId: provider };
  const adapter = resolveTrackerProviderAdapter(provider);
  try {
    const healthy = await adapter.healthCheck(
      { tenantId, connectionId: tenantId, providerId: provider, customerAuthorizationReference: tenantId, credentialVersion: 1 },
      { correlationId: `health-${tenantId}`, signal: new AbortController().signal },
    );
    return { healthy, providerId: provider };
  } catch {
    return { healthy: false, providerId: provider };
  }
}
