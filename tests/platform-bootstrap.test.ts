import { afterEach, describe, expect, it } from "vitest";
import { prisma as appPrisma } from "@/lib/db/prisma";
import type { PrismaClient } from "@/generated/prisma/client";
import { validateInvitationToken } from "@/lib/auth/invitation";
import { listAllPermissions } from "@/lib/auth/permissions";
import {
  BootstrapReissueNotAllowedError,
  InvalidBootstrapInputError,
  PLATFORM_ADMINISTRATOR_GRANTS,
  PLATFORM_ADMINISTRATOR_ROLE_NAME,
  PlatformAlreadyBootstrappedError,
  bootstrapFirstPlatformAdministrator,
  inspectPlatformBootstrapState,
  reissueBootstrapInvitation,
} from "@/lib/bootstrap/platform-bootstrap";

// The bootstrap runs from a standalone script with a plain client; only the static type differs.
const prisma = appPrisma as unknown as PrismaClient;

// The shared test database may already hold a seeded "platform" tenant, so every test bootstraps an
// isolated tenant through the test-only slug seam. The operator script never exposes that seam.
const slugs: string[] = [];
function isolatedSlug() {
  const slug = `bootstrap-test-${crypto.randomUUID().slice(0, 8)}`;
  slugs.push(slug);
  return slug;
}

afterEach(async () => {
  for (const slug of slugs.splice(0)) {
    // audit_logs is append-only (a DB trigger refuses DELETE), and deleting a tenant cascades into
    // it. Same teardown the shared fixtures use: drop the audit rows with replication role
    // `replica` inside one transaction, then delete the tenant.
    const tenant = await prisma.tenant.findUnique({ where: { slug }, select: { id: true } });
    if (!tenant) continue;
    await prisma
      .$transaction(async (tx) => {
        await tx.$executeRawUnsafe("SET LOCAL session_replication_role = replica");
        await tx.auditLog.deleteMany({ where: { tenantId: tenant.id } });
        await tx.$executeRawUnsafe("SET LOCAL session_replication_role = origin");
        await tx.tenant.delete({ where: { id: tenant.id } });
      })
      .catch(() => {});
  }
});

const expectedGrantCount = PLATFORM_ADMINISTRATOR_GRANTS.reduce((sum, [, actions]) => sum + actions.length, 0);

describe("bootstrapFirstPlatformAdministrator (R-14)", () => {
  it("creates the platform tenant, a role with exactly the Platform Administrator grants, an invited user without a password, and an invitation the real acceptance check accepts", async () => {
    const slug = isolatedSlug();
    const result = await bootstrapFirstPlatformAdministrator(prisma, { email: " first.admin@example.test ", name: "First Admin", platformTenantSlug: slug });

    const tenant = await prisma.tenant.findUniqueOrThrow({ where: { slug } });
    expect(result.tenantId).toBe(tenant.id);

    const user = await prisma.user.findUniqueOrThrow({ where: { id: result.userId }, include: { role: true }, omit: { passwordHash: false } });
    expect(user.email).toBe("first.admin@example.test");
    expect(user.status).toBe("INVITED");
    expect(user.passwordHash).toBeNull();
    expect(user.role.name).toBe(PLATFORM_ADMINISTRATOR_ROLE_NAME);

    const grants = await prisma.rolePermission.findMany({ where: { roleId: result.roleId }, include: { permission: true } });
    expect(grants).toHaveLength(expectedGrantCount);
    expect(result.grantsApplied).toBe(expectedGrantCount);
    const granted = new Set(grants.map((g) => `${g.permission.resource}:${g.permission.action}`));
    for (const [resource, actions] of PLATFORM_ADMINISTRATOR_GRANTS) {
      for (const action of actions) expect(granted.has(`${resource}:${action}`)).toBe(true);
    }

    expect(await prisma.permission.count()).toBeGreaterThanOrEqual(listAllPermissions().length);

    const stored = await prisma.userInvitation.findUniqueOrThrow({ where: { userId: result.userId } });
    expect(stored.tokenHash).not.toBe(result.invitationToken);
    const validation = await validateInvitationToken(result.invitationToken);
    expect(validation).toEqual({ ok: true, invitation: { invitationId: stored.id, userId: result.userId, tenantId: tenant.id } });

    const audit = await prisma.auditLog.findFirstOrThrow({ where: { tenantId: tenant.id, action: "platform.bootstrap.firstAdministratorInvited" } });
    expect(audit.entityId).toBe(result.userId);
    expect(JSON.stringify(audit.afterValue)).not.toContain(result.invitationToken);
  });

  it("refuses to run again once the platform tenant has any user", async () => {
    const slug = isolatedSlug();
    await bootstrapFirstPlatformAdministrator(prisma, { email: "first@example.test", name: "First", platformTenantSlug: slug });
    await expect(
      bootstrapFirstPlatformAdministrator(prisma, { email: "second@example.test", name: "Second", platformTenantSlug: slug }),
    ).rejects.toBeInstanceOf(PlatformAlreadyBootstrappedError);
    expect(await prisma.user.count({ where: { tenant: { slug } } })).toBe(1);
  });

  it("rejects an invalid email or empty name without creating a tenant", async () => {
    const slug = isolatedSlug();
    await expect(bootstrapFirstPlatformAdministrator(prisma, { email: "not-an-email", name: "X", platformTenantSlug: slug })).rejects.toBeInstanceOf(InvalidBootstrapInputError);
    await expect(bootstrapFirstPlatformAdministrator(prisma, { email: "ok@example.test", name: "   ", platformTenantSlug: slug })).rejects.toBeInstanceOf(InvalidBootstrapInputError);
    expect(await prisma.tenant.count({ where: { slug } })).toBe(0);
  });

  it("reissue replaces an unaccepted token and is refused once a platform user is active", async () => {
    const slug = isolatedSlug();
    const first = await bootstrapFirstPlatformAdministrator(prisma, { email: "reissue@example.test", name: "Reissue", platformTenantSlug: slug });

    const reissued = await reissueBootstrapInvitation(prisma, { email: "reissue@example.test", platformTenantSlug: slug });
    expect(reissued.userId).toBe(first.userId);
    expect(await validateInvitationToken(first.invitationToken)).toEqual({ ok: false, reason: "not_found" });
    expect((await validateInvitationToken(reissued.invitationToken)).ok).toBe(true);

    await prisma.user.update({ where: { id: first.userId }, data: { status: "ACTIVE" } });
    await expect(reissueBootstrapInvitation(prisma, { email: "reissue@example.test", platformTenantSlug: slug })).rejects.toBeInstanceOf(BootstrapReissueNotAllowedError);
  });

  it("inspection reports an absent platform tenant without writing anything", async () => {
    const slug = isolatedSlug();
    const state = await inspectPlatformBootstrapState(prisma, slug);
    expect(state.platformTenantExists).toBe(false);
    expect(state.platformUserCount).toBe(0);
    expect(state.expectedPermissionCount).toBe(listAllPermissions().length);
    expect(await prisma.tenant.count({ where: { slug } })).toBe(0);
  });
});
