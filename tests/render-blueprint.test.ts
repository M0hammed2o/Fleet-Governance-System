import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { describe, it, expect, vi } from "vitest";
import type { PrismaClient } from "@/generated/prisma/client";
import { seedFleetDemoTenant } from "@/lib/fleet-demo/fleet-demo-dataset";
import { seedGenBridgeDemo } from "@/lib/fleet-demo/genbridge-demo-dataset";
import { validateRuntimeConfiguration } from "@/lib/config/runtime-config-core";
import { assertDemoDatabaseTarget, shouldBuildDemoTenant } from "@/lib/fleet-demo/demo-target";

// js-yaml arrives with ESLint and ships no types, hence require.
const yaml = createRequire(import.meta.url)("js-yaml") as { load(text: string): unknown };

type EnvVar = { key: string; value?: string; generateValue?: boolean; sync?: boolean; fromDatabase?: { name: string; property: string }; fromService?: { name: string; type: string; envVarKey: string } };
type Blueprint = {
  previews: { generation: string };
  databases: Array<{ name: string; region: string; databaseName: string; postgresMajorVersion: string; ipAllowList: unknown[] }>;
  services: Array<{ type: string; name: string; region: string; plan: string; branch: string; autoDeployTrigger: string; preDeployCommand: string; healthCheckPath: string; initialDeployHook?: string; dockerCommand?: string; envVars: EnvVar[] }>;
};

const blueprint = yaml.load(readFileSync("render.yaml", "utf8")) as Blueprint;
const [service] = blueprint.services;
const [database] = blueprint.databases;

/** The environment Render would build, with stand-ins for what it generates or asks for. */
function resolvedEnvironment(): Record<string, string> {
  return Object.fromEntries(service.envVars.map((v, i) => {
    if (v.fromDatabase) return [v.key, `postgresql://owner:x@dpg-abc-a:5432/${database.databaseName}`];
    if (v.fromService) return [v.key, "https://genbridge-fleet-client-demo.onrender.com"];
    if (v.generateValue) return [v.key, Buffer.alloc(32, i + 1).toString("base64")];
    if (v.sync === false) return [v.key, `supplied-by-hand-${i}`];
    return [v.key, v.value!];
  }));
}

describe("render.yaml", () => {
  it("creates only the new demo service and database, in Frankfurt, with nothing automatic", () => {
    expect(blueprint.services).toHaveLength(1);
    expect(blueprint.databases).toHaveLength(1);
    expect(service).toMatchObject({ type: "web", name: "genbridge-fleet-client-demo", region: "frankfurt", branch: "demo/client-2026-12-30", autoDeployTrigger: "off", healthCheckPath: "/api/health/ready" });
    expect(database).toMatchObject({ region: "frankfurt", databaseName: "fleet_demo_staging", postgresMajorVersion: "16", ipAllowList: [] });
    expect(blueprint.previews.generation).toBe("off");
  });

  it("only migrates on deploy; never loads or resets data", () => {
    expect(service.preDeployCommand).toBe("npm run client-demo:migrate");
    expect(service.initialDeployHook).toBeUndefined();
    expect(service.dockerCommand).toBeUndefined();
  });

  it("satisfies the application's own startup and demo-database checks", () => {
    const env = resolvedEnvironment();
    expect(validateRuntimeConfiguration({ ...env, NODE_ENV: "production" }).issues).toEqual([]);
    expect(() => assertDemoDatabaseTarget(env.DATABASE_URL, env)).not.toThrow();
    expect(env.PGSSLMODE).toBe("no-verify"); // without it the internal URL connects unencrypted
  });

  it("holds no secret values", () => {
    const secret = service.envVars.filter((v) => /SECRET|PASSWORD|TOKEN|ENCRYPTION_KEY|ACCESS_KEY|ACCOUNT_ID|DATABASE_URL/.test(v.key));
    expect(secret).toHaveLength(11);
    for (const v of secret) expect(v.value, v.key).toBeUndefined();
  });
});

describe("first load of the demo data", () => {
  it("never rebuilds a tenant that is already there unless a reset was asked for", () => {
    expect(shouldBuildDemoTenant("provision", false)).toBe(true);
    expect(shouldBuildDemoTenant("provision", true)).toBe(false);
    expect(shouldBuildDemoTenant("verify", false)).toBe(false);
    expect(shouldBuildDemoTenant("reset", true)).toBe(true);
  });

  it("fails instead of deleting when a second first load races the one that created the tenant", async () => {
    vi.stubEnv("FLEET_DEMO_ADMIN_PASSWORD", "x".repeat(14));
    vi.stubEnv("DEMO_SEED_PASSWORD", "y".repeat(12));
    const calls: string[] = [];
    // An existing tenant: every call is recorded, and creating the fixed id again violates its unique key.
    const db = new Proxy({}, { get: (_t, model: string) => new Proxy(() => { calls.push(model); }, { get: (_f, method: string) => async () => {
      calls.push(`${model}.${method}`);
      if (method === "create") throw new Error("unique constraint");
      return null;
    } }) }) as unknown as PrismaClient;
    await expect(seedGenBridgeDemo(db, new Date(), undefined, false)).rejects.toThrow("unique constraint");
    await expect(seedFleetDemoTenant(db, new Date(), false)).rejects.toThrow("unique constraint");
    vi.unstubAllEnvs();
    expect(calls).toEqual(["tenant.create", "tenant.create"]);
  });
});
