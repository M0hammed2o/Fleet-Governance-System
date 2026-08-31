import "server-only";

/**
 * Pilot V1 Workstream 1E — whether a real tracker provider's credentials
 * are configured is a SERVER-DERIVED fact, never a client-supplied boolean.
 * A browser can select a provider (a policy decision, recorded via
 * TenantTrackerConfiguration.provider) but can never claim credentials
 * exist for it — that would let an unauthenticated or merely enthusiastic
 * click make the UI lie about connection readiness.
 *
 * Until a real adapter/credential-management mechanism exists, this checks
 * for the presence (never the value) of a provider-specific server-only
 * environment variable, following the same "boundary exists, no real
 * secret required to build it" pattern as every other provider boundary in
 * this codebase (STORAGE_PROVIDER, PAYMENT_PROVIDER). This function never
 * returns a secret value to any caller — only a boolean.
 */

const TRACKER_CREDENTIAL_ENV_VAR: Record<string, string> = {
  ctrack: "TRACKER_CTRACK_API_KEY",
  netstar: "TRACKER_NETSTAR_API_KEY",
  "mix-powerfleet": "TRACKER_MIX_POWERFLEET_API_KEY",
  cartrack: "TRACKER_CARTRACK_API_KEY",
  tracker: "TRACKER_TRACKER_API_KEY",
  custom: "TRACKER_CUSTOM_API_KEY",
};

/** True only if a non-empty value exists for this provider's credential environment variable. Never logs or returns the value itself. */
export function hasConfiguredCredentials(provider: string): boolean {
  const envVarName = TRACKER_CREDENTIAL_ENV_VAR[provider];
  if (!envVarName) return false; // synthetic/mock/disabled never need a credential; unknown providers default closed
  const value = process.env[envVarName];
  return Boolean(value && value.trim().length > 0);
}
