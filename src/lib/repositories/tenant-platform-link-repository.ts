import "server-only";
import { prisma } from "@/lib/db/prisma";
import { requirePermission } from "@/lib/auth/authorize";
import { recordAudit } from "@/lib/audit/record-audit";
import { CustomerTenantNotFoundError } from "@/lib/repositories/support-access-repository";
import type { AuthenticatedSession } from "@/lib/auth/session";

/**
 * Fleet tenant ↔ GenBridge Core organisation link — the cutover seam described in
 * docs/architecture/CORE_INTEGRATION_CUTOVER_PLAN.md. Pilot V1 runs on Fleet's own identity,
 * tenancy and billing (founder decision 2026-09-14), so this link is informational: nothing
 * authenticates, authorises or bills through it yet.
 *
 * Only a platform administrator sets it, and only for a customer tenant. The Core organisation id
 * is never taken from a tenant user or from the browser's idea of "my tenant".
 */

const PLATFORM_TENANT_SLUG = "platform";
// Core organisation ids are UUIDs (UUIDv7 in Core; any RFC 4122 variant accepted here).
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export class InvalidCoreOrganisationIdError extends Error {
  constructor() {
    super("The Core organisation id must be a UUID.");
    this.name = "InvalidCoreOrganisationIdError";
  }
}
export class TenantAlreadyLinkedError extends Error {
  constructor() {
    super("This tenant is already linked to a Core organisation. Unlink it first.");
    this.name = "TenantAlreadyLinkedError";
  }
}
export class CoreOrganisationAlreadyLinkedError extends Error {
  constructor() {
    super("That Core organisation is already linked to another tenant.");
    this.name = "CoreOrganisationAlreadyLinkedError";
  }
}
export class TenantNotLinkedError extends Error {
  constructor() {
    super("This tenant is not linked to a Core organisation.");
    this.name = "TenantNotLinkedError";
  }
}
export class UnlinkReasonRequiredError extends Error {
  constructor() {
    super("A reason is required to unlink a tenant from its Core organisation.");
    this.name = "UnlinkReasonRequiredError";
  }
}

async function requireCustomerTenant(tenantId: string) {
  const tenant = await prisma.tenant.findFirst({ where: { id: tenantId, slug: { not: PLATFORM_TENANT_SLUG } }, select: { id: true } });
  if (!tenant) throw new CustomerTenantNotFoundError();
  return tenant;
}

function isUniqueConstraintViolation(err: unknown): boolean {
  return typeof err === "object" && err !== null && "code" in err && (err as { code?: string }).code === "P2002";
}

export async function getTenantPlatformLink(session: AuthenticatedSession, tenantId: string) {
  await requirePermission(session, "platformTenant", "VIEW");
  await requireCustomerTenant(tenantId);
  return prisma.tenantPlatformLink.findUnique({ where: { tenantId } });
}

export async function linkTenantToCoreOrganisation(session: AuthenticatedSession, tenantId: string, coreOrganisationId: string) {
  await requirePermission(session, "platformTenant", "CONFIGURE");
  await requireCustomerTenant(tenantId);
  const organisationId = coreOrganisationId.trim().toLowerCase();
  if (!UUID_PATTERN.test(organisationId)) throw new InvalidCoreOrganisationIdError();

  let link;
  try {
    link = await prisma.tenantPlatformLink.create({
      data: { tenantId, coreOrganisationId: organisationId, linkedByUserId: session.userId },
    });
  } catch (err) {
    if (!isUniqueConstraintViolation(err)) throw err;
    // Both uniques can collide; report the tenant-side conflict first, as the more likely mistake.
    if (await prisma.tenantPlatformLink.findUnique({ where: { tenantId }, select: { id: true } })) throw new TenantAlreadyLinkedError();
    throw new CoreOrganisationAlreadyLinkedError();
  }

  await recordAudit({
    tenantId: session.tenantId,
    userId: session.userId,
    action: "platform.tenant.core_link_created",
    entityType: "Tenant",
    entityId: tenantId,
    afterValue: { coreOrganisationId: organisationId },
  });
  return link;
}

export async function unlinkTenantFromCoreOrganisation(session: AuthenticatedSession, tenantId: string, reason: string) {
  await requirePermission(session, "platformTenant", "CONFIGURE");
  await requireCustomerTenant(tenantId);
  if (!reason.trim()) throw new UnlinkReasonRequiredError();

  const existing = await prisma.tenantPlatformLink.findUnique({ where: { tenantId } });
  if (!existing) throw new TenantNotLinkedError();
  // deleteMany by id: a concurrent unlink makes this a clean "not linked", not an unhandled P2025.
  const deleted = await prisma.tenantPlatformLink.deleteMany({ where: { id: existing.id } });
  if (deleted.count === 0) throw new TenantNotLinkedError();

  await recordAudit({
    tenantId: session.tenantId,
    userId: session.userId,
    action: "platform.tenant.core_link_removed",
    entityType: "Tenant",
    entityId: tenantId,
    beforeValue: { coreOrganisationId: existing.coreOrganisationId, linkedByUserId: existing.linkedByUserId, linkedAt: existing.linkedAt.toISOString() },
    reason: reason.trim(),
  });
}
