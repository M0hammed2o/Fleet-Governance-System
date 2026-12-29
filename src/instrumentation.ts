export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { assertHostedRuntimeConfiguration } = await import("@/lib/config/runtime-config");
  assertHostedRuntimeConfiguration();
}
