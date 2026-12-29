import { afterEach, describe, expect, it, vi } from "vitest";
import { assertHostedRuntimeConfiguration } from "@/lib/config/runtime-config";

describe("hosted startup check", () => {
  afterEach(() => vi.unstubAllEnvs());

  it.each(["staging", "production"])("refuses to start in %s against a wrongly named database", (environment) => {
    vi.stubEnv("APP_ENV", environment);
    vi.stubEnv("DATABASE_URL", "postgresql://u:p@db.internal:5432/live_customers");
    expect(() => assertHostedRuntimeConfiguration()).toThrow(/Runtime configuration is invalid/);
  });

  it("does not stop local development", () => {
    vi.stubEnv("APP_ENV", "development");
    vi.stubEnv("SESSION_SECRET", "");
    expect(() => assertHostedRuntimeConfiguration()).not.toThrow();
  });
});
