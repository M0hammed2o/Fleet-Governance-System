import "server-only";
import {
  TrackerProviderError,
  type TrackerAsset,
  type TrackerCapability,
  type TrackerConnectionContext,
  type TrackerEvent,
  type TrackerPage,
  type TrackerPosition,
  type TrackerProviderAdapter,
  type TrackerProviderId,
  type TrackerRequestContext,
} from "@/lib/telematics/integration-contract";
import { SyntheticTrackerSimulator } from "@/lib/telematics/synthetic-simulator";
import { TRACKER_PROVIDERS } from "@/lib/config/runtime-config-core";

/**
 * Pilot V1 tracker provider registry. Resolves a tenant's selected provider
 * (TenantTrackerConfiguration.provider / TRACKER_PROVIDERS) to the
 * TrackerProviderAdapter that implements it — the extension point a real
 * Ctrack/Netstar/MiX-Powerfleet adapter plugs into later.
 *
 * Only `synthetic` has a real implementation today. Every other real-vendor
 * name resolves to NotConfiguredTrackerAdapter, which fails closed on every
 * capability with a typed, honest error rather than silently doing nothing
 * or fabricating data — see TRACKER_PROVIDER_REQUIREMENTS_AND_ONBOARDING.md
 * for exactly what's still required from each vendor before a real adapter
 * can be written and registered here. Never invents endpoints, credentials
 * or behaviour for an unverified provider.
 */
export type RegisteredTrackerProvider = (typeof TRACKER_PROVIDERS)[number];

const NOT_CONFIGURED_MESSAGE =
  "This tracker provider is not yet connected. Provider-specific engineering (credentials, field mapping, conformance testing) has not been completed for it — see TRACKER_PROVIDER_REQUIREMENTS_AND_ONBOARDING.md.";

export class TrackerProviderNotConfiguredError extends TrackerProviderError {
  constructor(providerId: string) {
    super("UNSUPPORTED", `Tracker provider "${providerId}" is not configured. ${NOT_CONFIGURED_MESSAGE}`, false);
    this.name = "TrackerProviderNotConfiguredError";
  }
}

/** Fails closed on every capability — the honest NOT_CONFIGURED state for any real provider without a built adapter yet. */
export class NotConfiguredTrackerAdapter implements TrackerProviderAdapter {
  readonly source = "UNAVAILABLE" as const;

  constructor(readonly providerId: TrackerProviderId) {}

  capabilities(): ReadonlySet<TrackerCapability> {
    return new Set();
  }

  async connectionStatus(): Promise<"CONNECTED" | "DEGRADED" | "REVOKED"> {
    return "DEGRADED";
  }

  async healthCheck(): Promise<boolean> {
    return false;
  }

  async listAssets(): Promise<TrackerPage<TrackerAsset>> {
    throw new TrackerProviderNotConfiguredError(this.providerId);
  }

  async latestPosition(): Promise<TrackerPosition> {
    throw new TrackerProviderNotConfiguredError(this.providerId);
  }

  async listEvents(): Promise<TrackerPage<TrackerEvent>> {
    throw new TrackerProviderNotConfiguredError(this.providerId);
  }

  verifyWebhookSignature(): boolean {
    return false;
  }

  async readPollingCheckpoint(): Promise<string | null> {
    return null;
  }

  async writePollingCheckpoint(): Promise<void> {
    throw new TrackerProviderNotConfiguredError(this.providerId);
  }

  async rotateCredential(): Promise<void> {
    throw new TrackerProviderNotConfiguredError(this.providerId);
  }

  async revoke(): Promise<void> {
    /* Nothing to revoke — no connection was ever established. */
  }
}

let syntheticSingleton: SyntheticTrackerSimulator | null = null;

function environmentForSimulator(): "development" | "test" | "staging" | "production" {
  const env = process.env.APP_ENV ?? process.env.NODE_ENV ?? "development";
  return env === "production" || env === "staging" || env === "test" ? env : "development";
}

/**
 * Resolves a provider name to its adapter. `synthetic` returns the same
 * simulator instance across calls (it holds in-memory state a real
 * connection-scoped adapter would hold server-side); every unimplemented
 * real-provider name returns a fresh NotConfiguredTrackerAdapter — cheap to
 * construct, holds no state, always fails closed.
 */
export function resolveTrackerProviderAdapter(provider: string): TrackerProviderAdapter {
  if (provider === "synthetic") {
    if (!syntheticSingleton) {
      syntheticSingleton = new SyntheticTrackerSimulator({ environment: environmentForSimulator() });
    }
    return syntheticSingleton;
  }
  return new NotConfiguredTrackerAdapter(provider);
}

export const TRACKER_PROVIDER_LABELS: Record<RegisteredTrackerProvider, string> = {
  disabled: "None / configure later",
  mock: "Mock (legacy simple contract, dev/test only)",
  synthetic: "Synthetic Tracker (deterministic demo/pilot simulator)",
  cartrack: "Cartrack",
  netstar: "Netstar",
  tracker: "Tracker",
  ctrack: "Ctrack",
  "mix-powerfleet": "MiX / Powerfleet",
  custom: "Other / custom",
};

export function isRealProviderSelection(provider: string): boolean {
  return provider !== "disabled" && provider !== "mock" && provider !== "synthetic";
}

export type { TrackerConnectionContext, TrackerRequestContext };
