import "server-only";
import { prisma } from "@/lib/db/prisma";
import { requirePermission } from "@/lib/auth/authorize";
import { recordAudit } from "@/lib/audit/record-audit";
import { hashPassword } from "@/lib/auth/password";
import { permissionKey } from "@/lib/auth/permissions";
import { TENANT_ROLE_DEFINITIONS } from "@/lib/auth/tenant-role-definitions";
import type { AuthenticatedSession } from "@/lib/auth/session";

/**
 * Deliberately separate from platform-tenant-repository.ts (see its own
 * header comment: that file stays narrow to list/create/suspend tenants and
 * "exposes nothing about a tenant's business data"). Provisioning a brand
 * new tenant's roles and first user IS business data, so it gets its own
 * narrow, separately audited entry point rather than extending that file.
 *
 * Closes a real product gap: before this, the only way a new tenant ever
 * got a working set of roles + a first login was `prisma/seed.ts` — there
 * was no application code path at all. A platform admin creating a real
 * first customer had no way to hand them a login. This is that path.
 */

export class TenantNotFoundError extends Error {
  constructor() {
    super("Tenant not found.");
    this.name = "TenantNotFoundError";
  }
}

export class TenantAdminEmailInUseError extends Error {
  constructor() {
    super("A user with that email already exists in this tenant.");
    this.name = "TenantAdminEmailInUseError";
  }
}

export async function provisionTenantDefaultRolesAndFirstAdmin(
  session: AuthenticatedSession,
  tenantId: string,
  admin: { email: string; name: string },
): Promise<{ adminUserId: string; temporaryPassword: string; rolesCreated: number }> {
  await requirePermission(session, "platformTenant", "CONFIGURE");

  const tenant = await prisma.tenant.findUnique({ where: { id: tenantId }, select: { id: true } });
  if (!tenant) throw new TenantNotFoundError();

  const permissionRows = await prisma.permission.findMany({ select: { id: true, resource: true, action: true } });
  const permissionIdByKey = new Map(permissionRows.map((p) => [permissionKey(p.resource, p.action), p.id]));

  let rolesCreated = 0;
  let companyAdministratorRoleId: string | null = null;

  for (const [roleName, def] of Object.entries(TENANT_ROLE_DEFINITIONS)) {
    const role = await prisma.role.upsert({
      where: { tenantId_name: { tenantId, name: roleName } },
      update: {},
      create: { tenantId, name: roleName, description: def.description, isSystem: true },
    });
    rolesCreated += 1;
    if (roleName === "Company Administrator") companyAdministratorRoleId = role.id;

    for (const { resource, action } of def.permissions) {
      const permissionId = permissionIdByKey.get(permissionKey(resource, action));
      if (!permissionId) continue;
      await prisma.rolePermission.upsert({
        where: { roleId_permissionId: { roleId: role.id, permissionId } },
        update: {},
        create: { roleId: role.id, permissionId },
      });
    }
  }

  if (!companyAdministratorRoleId) throw new Error("Company Administrator role definition missing.");

  const existingAdmin = await prisma.user.findUnique({ where: { tenantId_email: { tenantId, email: admin.email } } });
  if (existingAdmin) throw new TenantAdminEmailInUseError();

  // Never persisted or logged in plaintext beyond this single return value —
  // same "hand the credential to the inviter, no email provider configured
  // yet" posture as /api/admin/users/invite (INTEGRATIONS.md).
  const temporaryPassword = generateTemporaryPassword();
  const passwordHash = await hashPassword(temporaryPassword);

  const user = await prisma.user.create({
    data: {
      tenantId,
      roleId: companyAdministratorRoleId,
      email: admin.email,
      name: admin.name,
      passwordHash,
      status: "ACTIVE",
    },
  });

  await recordAudit({
    tenantId: session.tenantId,
    userId: session.userId,
    action: "platform.tenant.provisioned",
    entityType: "Tenant",
    entityId: tenantId,
    afterValue: { rolesCreated, adminUserId: user.id, adminEmail: admin.email },
  });

  return { adminUserId: user.id, temporaryPassword, rolesCreated };
}

function generateTemporaryPassword(): string {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%";
  const bytes = new Uint8Array(20);
  crypto.getRandomValues(bytes);
  let out = "";
  for (const b of bytes) out += alphabet[b % alphabet.length];
  return out;
}
