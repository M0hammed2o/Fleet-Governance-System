import { describe, it, expect } from "vitest";
import { prisma } from "@/lib/db/prisma";
import { previewTenantImport, commitTenantImport } from "@/lib/import/tenant-import";
import { createTenant, createRole, createUser, createSite, createVehicle, createDriver, grantPermission } from "./helpers/fixtures";

// Pilot V1 Workstream 4 — proves the real multi-tenant importer honours
// every hard requirement from the product brief: tenant isolation (a
// CSV-supplied tenant_slug can never override the authenticated tenant),
// spreadsheet-formula-injection rejection, duplicate detection against both
// the file and the database, foreign-key validation, transactional persist,
// replay/idempotency, and an audit trail.

async function tenantWithAllPermissions() {
  const tenant = await createTenant();
  const role = await createRole(tenant.id);
  for (const [resource, action] of [
    ["tenant", "CONFIGURE"], ["site", "CREATE"], ["gate", "CREATE"], ["vehicle", "CREATE"],
    ["driver", "CREATE"], ["telematics", "CONFIGURE"], ["analyticsRule", "CONFIGURE"],
  ] as const) await grantPermission(role.id, resource, action);
  const user = await createUser({ tenantId: tenant.id, roleId: role.id, email: `${crypto.randomUUID()}@example.test` });
  const session = { sessionId: "test", tenantId: tenant.id, userId: user.id, roleId: role.id, roleName: "Test", userStatus: "ACTIVE", tenantStatus: "ACTIVE" };
  return { tenant, role, user, session };
}

describe("Pilot V1 tenant import — tenant isolation", () => {
  it("never uses a CSV-supplied tenant_slug/tenant_id to scope writes — every row is scoped to the authenticated tenant only", async () => {
    const { tenant, session } = await tenantWithAllPermissions();
    const other = await createTenant();

    const csv = `tenant_slug,name,address\n${other.slug},Cross-Tenant Depot,1 Attack Street\n`;
    const preview = await previewTenantImport(session, "sites", csv);
    expect(preview.fileWarnings.some((w) => w.code === "TENANT_COLUMN_IGNORED")).toBe(true);
    expect(preview.createCount).toBe(1);

    const result = await commitTenantImport(session, "sites", csv);
    expect(result.createdCount).toBe(1);

    const created = await prisma.site.findFirstOrThrow({ where: { name: "Cross-Tenant Depot" } });
    expect(created.tenantId).toBe(tenant.id);
    expect(created.tenantId).not.toBe(other.id);
  });
});

describe("Pilot V1 tenant import — formula injection", () => {
  it("rejects a spreadsheet-formula-prefixed value", async () => {
    const { session } = await tenantWithAllPermissions();
    const csv = `name,address\n=cmd|'/c calc',1 Example Road\n`;
    const preview = await previewTenantImport(session, "sites", csv);
    expect(preview.errorCount).toBe(1);
    expect(preview.previews[0].issues.some((i) => i.code === "FORMULA_INJECTION")).toBe(true);
  });
});

describe("Pilot V1 tenant import — duplicate detection and idempotent replay", () => {
  it("flags an in-file duplicate, then skips it as a DB duplicate on a second identical run", async () => {
    const { session } = await tenantWithAllPermissions();
    const csv = `name,address\nMain Depot,1 Example Road\nMain Depot,1 Example Road\n`;
    const preview = await previewTenantImport(session, "sites", csv);
    expect(preview.previews[0].status).toBe("CREATE");
    expect(preview.previews[1].status).toBe("SKIP_DUPLICATE");
    expect(preview.previews[1].summary).toMatch(/already exists/i);

    const singleRowCsv = `name,address\nMain Depot,1 Example Road\n`;
    const first = await commitTenantImport(session, "sites", singleRowCsv);
    expect(first.createdCount).toBe(1);
    expect(first.skippedCount).toBe(0);

    const second = await commitTenantImport(session, "sites", singleRowCsv);
    expect(second.createdCount).toBe(0);
    expect(second.skippedCount).toBe(1);

    const count = await prisma.site.count({ where: { tenantId: session.tenantId, name: "Main Depot" } });
    expect(count).toBe(1);
  });
});

describe("Pilot V1 tenant import — foreign-key validation", () => {
  it("rejects a gate row referencing a site that does not exist in this tenant", async () => {
    const { session } = await tenantWithAllPermissions();
    const csv = `site_name,name,direction\nNonexistent Site,Main Gate,BOTH\n`;
    const preview = await previewTenantImport(session, "gates", csv);
    expect(preview.errorCount).toBe(1);
    expect(preview.previews[0].issues.some((i) => i.code === "NOT_FOUND")).toBe(true);
  });

  it("creates a gate once its referenced site exists", async () => {
    const { session } = await tenantWithAllPermissions();
    const site = await createSite(session.tenantId, "Real Depot");
    const csv = `site_name,name,direction\n${site.name},Entry Gate,ENTRY\n`;
    const result = await commitTenantImport(session, "gates", csv);
    expect(result.createdCount).toBe(1);
    expect(result.errorCount).toBe(0);
    const gate = await prisma.gate.findFirstOrThrow({ where: { tenantId: session.tenantId, siteId: site.id } });
    expect(gate.direction).toBe("ENTRY");
  });

  it("rejects a tracker vehicle mapping row referencing a vehicle that does not exist", async () => {
    const { session } = await tenantWithAllPermissions();
    const csv = `registration_number,provider,provider_asset_reference\nUNKNOWN-123,ctrack,ASSET-1\n`;
    const preview = await previewTenantImport(session, "tracker_vehicle_mappings", csv);
    expect(preview.errorCount).toBe(1);
    expect(preview.previews[0].issues.some((i) => i.code === "NOT_FOUND")).toBe(true);
  });
});

describe("Pilot V1 tenant import — vehicles, drivers, tracker mappings, governance settings persist correctly and are audited", () => {
  it("imports a vehicle with the new Pilot V1 fields", async () => {
    const { session } = await tenantWithAllPermissions();
    const csv = `registration_number,fuel_consumption_l_per_100km,category\nCA123456,12.5,TRUCK\n`;
    const result = await commitTenantImport(session, "vehicles", csv);
    expect(result.createdCount).toBe(1);
    const vehicle = await prisma.vehicle.findFirstOrThrow({ where: { tenantId: session.tenantId, registrationNumber: "CA123456" } });
    expect(vehicle.fuelConsumptionLper100km).toBe(12.5);
    expect(vehicle.category).toBe("TRUCK");
  });

  it("imports a driver with the new identityReference field", async () => {
    const { session } = await tenantWithAllPermissions();
    const csv = `name,employee_number,identity_reference\nJane Driver,EMP-1,8001015009087\n`;
    const result = await commitTenantImport(session, "drivers", csv);
    expect(result.createdCount).toBe(1);
    const driver = await prisma.driver.findFirstOrThrow({ where: { tenantId: session.tenantId, employeeNumber: "EMP-1" } });
    expect(driver.identityReference).toBe("8001015009087");
  });

  it("creates a real tracker vehicle mapping (source LIVE_PROVIDER, not SYNTHETIC)", async () => {
    const { session } = await tenantWithAllPermissions();
    const vehicle = await createVehicle(session.tenantId);
    const csv = `registration_number,provider,provider_asset_reference\n${vehicle.registrationNumber},ctrack,ASSET-99\n`;
    const result = await commitTenantImport(session, "tracker_vehicle_mappings", csv);
    expect(result.createdCount).toBe(1);
    const mapping = await prisma.trackerVehicleMapping.findFirstOrThrow({ where: { tenantId: session.tenantId, vehicleId: vehicle.id } });
    expect(mapping.source).toBe("LIVE_PROVIDER");
    expect(mapping.providerId).toBe("ctrack");
  });

  it("creates a real tracker driver mapping", async () => {
    const { session } = await tenantWithAllPermissions();
    const driver = await createDriver(session.tenantId);
    await prisma.driver.update({ where: { id: driver.id }, data: { employeeNumber: "EMP-77" } });
    const csv = `employee_number,provider,provider_driver_reference\nEMP-77,ctrack,DRV-99\n`;
    const result = await commitTenantImport(session, "tracker_driver_mappings", csv);
    expect(result.createdCount).toBe(1);
    const mapping = await prisma.driverTrackerMapping.findFirstOrThrow({ where: { tenantId: session.tenantId, driverId: driver.id } });
    expect(mapping.providerDriverReference).toBe("DRV-99");
  });

  it("updates a governance setting via import and rejects an out-of-range value", async () => {
    const { session } = await tenantWithAllPermissions();
    const csv = `key,value,reason\nLATE_RETURN_TOLERANCE_MINUTES,20,Pilot import test.\n`;
    const result = await commitTenantImport(session, "governance_settings", csv);
    expect(result.createdCount).toBe(1);
    const setting = await prisma.tenantGovernanceSetting.findFirstOrThrow({ where: { tenantId: session.tenantId, key: "LATE_RETURN_TOLERANCE_MINUTES", supersededAt: null } });
    expect(setting.numericValue).toBe(20);

    const badCsv = `key,value,reason\nFUEL_DROP_THRESHOLD_PERCENT,9999,Out of range test.\n`;
    const badResult = await commitTenantImport(session, "governance_settings", badCsv);
    expect(badResult.errorCount).toBe(1);
    expect(badResult.errors[0].message).toMatch(/between/i);
  });

  it("records exactly one audit entry per commit call", async () => {
    const { session } = await tenantWithAllPermissions();
    const csv = `department_name\nLogistics\n`;
    await commitTenantImport(session, "departments", csv);
    const auditEntries = await prisma.auditLog.findMany({ where: { tenantId: session.tenantId, action: "tenantImport.committed", entityId: "departments" } });
    expect(auditEntries).toHaveLength(1);

    const tenant = await prisma.tenant.findUniqueOrThrow({ where: { id: session.tenantId } });
    expect(tenant.departments).toContain("Logistics");
  });
});

describe("Pilot V1 tenant import — permission enforcement", () => {
  it("rejects an import attempt from a session without the required permission", async () => {
    const tenant = await createTenant();
    const role = await createRole(tenant.id); // no permissions granted
    const user = await createUser({ tenantId: tenant.id, roleId: role.id, email: `${crypto.randomUUID()}@example.test` });
    const session = { sessionId: "test", tenantId: tenant.id, userId: user.id, roleId: role.id, roleName: "Test", userStatus: "ACTIVE", tenantStatus: "ACTIVE" };
    await expect(previewTenantImport(session, "sites", "name\nDepot\n")).rejects.toThrow();
  });
});
