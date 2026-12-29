import { describe, it, expect } from "vitest";
import { prisma } from "@/lib/db/prisma";
import type { PrismaClient } from "@/generated/prisma/client";
import { assertDemoDatabaseTarget, assertDemoOnlyDatabase } from "@/lib/fleet-demo/demo-target";
import { createTenant } from "./helpers/fixtures";

const HOSTED = { APP_ENV: "staging", NODE_ENV: "production", DEMO_ENVIRONMENT_APPROVED: "true", HOSTED_DEMO_DATABASE: "fleet_demo_staging" };
const url = (name: string) => `postgresql://owner:x@db.example.test:5432/${name}`;

describe("demo seed target guard", () => {
  it("accepts only the exact, approved, staging-marked hosted database", () => {
    expect(() => assertDemoDatabaseTarget(url("fleet_demo_staging"), HOSTED)).not.toThrow();
    expect(() => assertDemoDatabaseTarget(url("fleet_governance"), HOSTED)).toThrow(/does not match/);
    expect(() => assertDemoDatabaseTarget(url("fleet_governance"), { ...HOSTED, HOSTED_DEMO_DATABASE: "fleet_governance" })).toThrow(/marked staging/);
    expect(() => assertDemoDatabaseTarget(url("fleet_demo_staging"), { ...HOSTED, APP_ENV: "production" })).toThrow(/APP_ENV/);
    expect(() => assertDemoDatabaseTarget(url("fleet_demo_staging"), { ...HOSTED, DEMO_ENVIRONMENT_APPROVED: undefined })).toThrow(/DEMO_ENVIRONMENT_APPROVED/);
  });

  it("refuses every remote database when hosted mode was not requested", () => {
    expect(() => assertDemoDatabaseTarget(url("fleet_demo_staging"), { APP_ENV: "staging", DEMO_ENVIRONMENT_APPROVED: "true" })).toThrow();
  });

  it("refuses a hosted database that already holds a real customer", async () => {
    await createTenant("Real customer");
    await expect(assertDemoOnlyDatabase(prisma as unknown as PrismaClient, HOSTED)).rejects.toThrow(/non-demo tenant/);
  });
});
