import crypto from "node:crypto";
import { describe, it, expect } from "vitest";
import { prisma } from "@/lib/db/prisma";
import { ForbiddenError } from "@/lib/auth/authorize";
import { CustomerTenantNotFoundError } from "@/lib/repositories/support-access-repository";
import {
  getTenantPlatformLink,
  linkTenantToCoreOrganisation,
  unlinkTenantFromCoreOrganisation,
  InvalidCoreOrganisationIdError,
  TenantAlreadyLinkedError,
  CoreOrganisationAlreadyLinkedError,
  TenantNotLinkedError,
  UnlinkReasonRequiredError,
} from "@/lib/repositories/tenant-platform-link-repository";
import { createTenant, createRole, createUser, grantPermission } from "./helpers/fixtures";
import type { AuthenticatedSession } from "@/lib/auth/session";

async function makeSessionInTenant(tenantId: string, permissions: Array<[string, string]>): Promise<AuthenticatedSession> {
  const role = await createRole(tenantId, "Link Test Role");
  for (const [resource, action] of permissions) await grantPermission(role.id, resource, action);
  const user = await createUser({ tenantId, roleId: role.id, email: `${crypto.randomUUID()}@example.test` });
  return { sessionId: "n/a", tenantId, userId: user.id, roleId: role.id, roleName: "Link Test Role", userStatus: "ACTIVE", tenantStatus: "ACTIVE" };
}

async function makePlatformSession(permissions: Array<[string, string]> = [["platformTenant", "VIEW"], ["platformTenant", "CONFIGURE"]]) {
  const platformTenant = await createTenant("Platform Style");
  return makeSessionInTenant(platformTenant.id, permissions);
}

const coreOrgId = () => crypto.randomUUID();

describe("tenant ↔ Core organisation link — authorisation", () => {
  it("refuses a session without platformTenant permissions, including the customer tenant's own administrator", async () => {
    const customer = await createTenant();
    const customerAdmin = await makeSessionInTenant(customer.id, [["retention", "APPROVE"], ["platformBilling", "CONFIGURE"]]);
    await expect(linkTenantToCoreOrganisation(customerAdmin, customer.id, coreOrgId())).rejects.toBeInstanceOf(ForbiddenError);
    await expect(getTenantPlatformLink(customerAdmin, customer.id)).rejects.toBeInstanceOf(ForbiddenError);
    expect(await prisma.tenantPlatformLink.findUnique({ where: { tenantId: customer.id } })).toBeNull();
  });

  it("VIEW can read but not link or unlink", async () => {
    const customer = await createTenant();
    const viewOnly = await makePlatformSession([["platformTenant", "VIEW"]]);
    await expect(getTenantPlatformLink(viewOnly, customer.id)).resolves.toBeNull();
    await expect(linkTenantToCoreOrganisation(viewOnly, customer.id, coreOrgId())).rejects.toBeInstanceOf(ForbiddenError);
    await expect(unlinkTenantFromCoreOrganisation(viewOnly, customer.id, "test")).rejects.toBeInstanceOf(ForbiddenError);
  });

  it("refuses an unknown tenant and the platform tenant itself", async () => {
    const session = await makePlatformSession();
    await expect(linkTenantToCoreOrganisation(session, "does-not-exist", coreOrgId())).rejects.toBeInstanceOf(CustomerTenantNotFoundError);
    const platform = await prisma.tenant.findUnique({ where: { slug: "platform" }, select: { id: true } });
    if (platform) {
      await expect(linkTenantToCoreOrganisation(session, platform.id, coreOrgId())).rejects.toBeInstanceOf(CustomerTenantNotFoundError);
    }
  });
});

describe("tenant ↔ Core organisation link — integrity", () => {
  it("links once, normalises the id, and audits under the acting platform tenant", async () => {
    const customer = await createTenant();
    const session = await makePlatformSession();
    const organisationId = coreOrgId();

    const link = await linkTenantToCoreOrganisation(session, customer.id, `  ${organisationId.toUpperCase()} `);
    expect(link.coreOrganisationId).toBe(organisationId);
    expect(link.linkedByUserId).toBe(session.userId);
    expect((await getTenantPlatformLink(session, customer.id))?.coreOrganisationId).toBe(organisationId);

    const audit = await prisma.auditLog.findFirstOrThrow({ where: { tenantId: session.tenantId, action: "platform.tenant.core_link_created", entityId: customer.id } });
    expect(audit.afterValue).toEqual({ coreOrganisationId: organisationId });
  });

  it("rejects ids that are not UUIDs", async () => {
    const customer = await createTenant();
    const session = await makePlatformSession();
    for (const bad of ["", "org_123", "00000000-0000-0000-0000-00000000000", "'; DROP TABLE tenants; --"]) {
      await expect(linkTenantToCoreOrganisation(session, customer.id, bad)).rejects.toBeInstanceOf(InvalidCoreOrganisationIdError);
    }
  });

  it("a tenant cannot be linked twice, and one Core organisation cannot be linked to two tenants", async () => {
    const tenantA = await createTenant();
    const tenantB = await createTenant();
    const session = await makePlatformSession();
    const organisationId = coreOrgId();

    await linkTenantToCoreOrganisation(session, tenantA.id, organisationId);
    await expect(linkTenantToCoreOrganisation(session, tenantA.id, coreOrgId())).rejects.toBeInstanceOf(TenantAlreadyLinkedError);
    await expect(linkTenantToCoreOrganisation(session, tenantB.id, organisationId)).rejects.toBeInstanceOf(CoreOrganisationAlreadyLinkedError);
    expect(await prisma.tenantPlatformLink.findUnique({ where: { tenantId: tenantB.id } })).toBeNull();
  });

  it("concurrent links of the same organisation to two tenants leave exactly one link", async () => {
    const tenantA = await createTenant();
    const tenantB = await createTenant();
    const session = await makePlatformSession();
    const organisationId = coreOrgId();

    const results = await Promise.allSettled([
      linkTenantToCoreOrganisation(session, tenantA.id, organisationId),
      linkTenantToCoreOrganisation(session, tenantB.id, organisationId),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const rejected = results.filter((r): r is PromiseRejectedResult => r.status === "rejected");
    expect(rejected).toHaveLength(1);
    expect(rejected[0].reason).toBeInstanceOf(CoreOrganisationAlreadyLinkedError);
    expect(await prisma.tenantPlatformLink.count({ where: { coreOrganisationId: organisationId } })).toBe(1);
  });

  it("unlink requires a reason, records the removed organisation, and then allows relinking", async () => {
    const customer = await createTenant();
    const session = await makePlatformSession();
    const organisationId = coreOrgId();
    await linkTenantToCoreOrganisation(session, customer.id, organisationId);

    await expect(unlinkTenantFromCoreOrganisation(session, customer.id, "   ")).rejects.toBeInstanceOf(UnlinkReasonRequiredError);
    await unlinkTenantFromCoreOrganisation(session, customer.id, "Linked to the wrong organisation");
    await expect(unlinkTenantFromCoreOrganisation(session, customer.id, "again")).rejects.toBeInstanceOf(TenantNotLinkedError);

    const audit = await prisma.auditLog.findFirstOrThrow({ where: { tenantId: session.tenantId, action: "platform.tenant.core_link_removed", entityId: customer.id } });
    expect(audit.beforeValue).toMatchObject({ coreOrganisationId: organisationId });
    expect(audit.reason).toBe("Linked to the wrong organisation");

    const replacement = coreOrgId();
    expect((await linkTenantToCoreOrganisation(session, customer.id, replacement)).coreOrganisationId).toBe(replacement);
  });
});
