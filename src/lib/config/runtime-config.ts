import "server-only";
import {
  RuntimeConfigurationError,
  deploymentEnvironmentFor,
  validateRuntimeConfiguration,
  type RuntimeConfiguration,
  type RuntimeConfigurationValidation,
} from "@/lib/config/runtime-config-core";

export function inspectRuntimeConfiguration(): RuntimeConfigurationValidation {
  return validateRuntimeConfiguration(process.env);
}

export function getRuntimeConfiguration(): RuntimeConfiguration {
  const result = inspectRuntimeConfiguration();
  if (!result.valid || !result.config) throw new RuntimeConfigurationError(result.issues);
  return result.config;
}

/** Hosted environments refuse to start on an invalid configuration (wrong database, missing secrets, local storage). */
export function assertHostedRuntimeConfiguration(): void {
  const result = inspectRuntimeConfiguration();
  const hosted = ["staging", "production"].includes(deploymentEnvironmentFor(process.env));
  if (hosted && !result.valid) {
    throw new RuntimeConfigurationError(result.issues);
  }
}

export function isProductionDeployment(): boolean {
  return process.env.APP_ENV === "production";
}
