import crypto from "node:crypto";
import { listAllPermissions, permissionKey, type PermissionAction, type PermissionResource } from "@/lib/auth/permissions";
import { recordAudit } from "@/lib/audit/record-audit";
import type { PrismaClient } from "@/generated/prisma/client";

/**
 * One-off bootstrap of the first Platform Administrator on an empty, migrated database (register
 * R-14). Everything after this step uses existing audited application paths: tenant creation,
 * tenant provisioning, user invitation and Admin → Import (docs/pilot/PILOT_BOOTSTRAP_AND_IMPORT.md).
 *
 * No password is generated or printed. The administrator receives an invitation token and sets
 * their own password through the existing /accept-invitation flow. The token format and hashing
 * match lib/auth/invitation.ts, which this module cannot import: it is `server-only`, and this
 * module runs from a tsx script.
 *
 * Deliberately not importable from the demo/pilot seeders, and it never creates demo data.
 */

export const PLATFORM_TENANT_SLUG = "platform";
export const PLATFORM_TENANT_NAME = "GenBridge Fleet — Platform";
export const PLATFORM_ADMINISTRATOR_ROLE_NAME = "Platform Administrator";
export const BOOTSTRAP_INVITATION_TTL_MS = 24 * 60 * 60 * 1000;

// Must match the Platform Administrator grants in prisma/seed.ts (the only other place this role is built).
export const PLATFORM_ADMINISTRATOR_GRANTS: ReadonlyArray<readonly [PermissionResource, readonly PermissionAction[]]> = [
  ["platformTenant", ["VIEW", "CREATE", "EDIT", "CONFIGURE"]],
  ["supportAccessSession", ["VIEW", "CREATE", "CONFIGURE"]],
  ["tenantBilling", ["VIEW", "EDIT"]],
  ["pricingAgreement", ["VIEW", "EDIT"]],
  ["invoice", ["VIEW", "CREATE", "EDIT"]],
  ["payment", ["VIEW", "CREATE"]],
  ["billingEmail", ["VIEW", "CREATE"]],
  ["tenantSubscription", ["VIEW", "CONFIGURE"]],
  ["platformBilling", ["VIEW", "CONFIGURE"]],
];

export class InvalidBootstrapInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InvalidBootstrapInputError";
  }
}

export class PlatformAlreadyBootstrappedError extends Error {
  constructor() {
    super("The platform tenant already has at least one user. Bootstrap runs once; add further platform staff through the application.");
    this.name = "PlatformAlreadyBootstrappedError";
  }
}

export class BootstrapReissueNotAllowedError extends Error {
  constructor(reason: string) {
    super(`Cannot reissue the bootstrap invitation: ${reason}`);
    this.name = "BootstrapReissueNotAllowedError";
  }
}

export class PermissionCatalogueIncompleteError extends Error {
  constructor(missingKey: string) {
    super(`Permission catalogue is missing ${missingKey}; refusing to create an under-privileged administrator.`);
    this.name = "PermissionCatalogueIncompleteError";
  }
}

export interface PlatformBootstrapState {
  platformTenantExists: boolean;
  platformUserCount: number;
  activePlatformUserCount: number;
  permissionRowCount: number;
  expectedPermissionCount: number;
}

export interface BootstrapFirstPlatformAdministratorInput {
  email: string;
  name: string;
  now?: Date;
  /** Test seam only. The operator script never exposes it. */
  platformTenantSlug?: string;
}

export interface BootstrapInvitation {
  userId: string;
  invitationToken: string;
  invitationExpiresAt: Date;
}

export interface BootstrapFirstPlatformAdministratorResult extends BootstrapInvitation {
  tenantId: string;
  roleId: string;
  permissionsCreated: number;
  grantsApplied: number;
}

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function normaliseInput(input: { email: string; name?: string }) {
  const email = input.email.trim();
  if (!EMAIL_PATTERN.test(email) || email.length > 254) throw new InvalidBootstrapInputError("A valid administrator email is required.");
  const name = input.name?.trim() ?? "";
  return { email, name };
}

function newInvitationToken(now: Date) {
  const token = crypto.randomBytes(32).toString("base64url");
  return {
    token,
    tokenHash: crypto.createHash("sha256").update(token).digest("hex"),
    expiresAt: new Date(now.getTime() + BOOTSTRAP_INVITATION_TTL_MS),
  };
}

/** Read-only. Safe to run against any database to decide whether bootstrap is needed. */
export async function inspectPlatformBootstrapState(db: PrismaClient, platformTenantSlug = PLATFORM_TENANT_SLUG): Promise<PlatformBootstrapState> {
  const tenant = await db.tenant.findUnique({ where: { slug: platformTenantSlug }, select: { id: true } });
  const [platformUserCount, activePlatformUserCount, permissionRowCount] = await Promise.all([
    tenant ? db.user.count({ where: { tenantId: tenant.id } }) : Promise.resolve(0),
    tenant ? db.user.count({ where: { tenantId: tenant.id, status: "ACTIVE" } }) : Promise.resolve(0),
    db.permission.count(),
  ]);
  return {
    platformTenantExists: tenant !== null,
    platformUserCount,
    activePlatformUserCount,
    permissionRowCount,
    expectedPermissionCount: listAllPermissions().length,
  };
}

export async function bootstrapFirstPlatformAdministrator(
  db: PrismaClient,
  input: BootstrapFirstPlatformAdministratorInput,
): Promise<BootstrapFirstPlatformAdministratorResult> {
  const { email, name } = normaliseInput(input);
  if (name.length === 0 || name.length > 200) throw new InvalidBootstrapInputError("Administrator name is required (1–200 characters).");
  const slug = input.platformTenantSlug ?? PLATFORM_TENANT_SLUG;
  const now = input.now ?? new Date();

  // A freshly migrated database has an empty permission catalogue: migrations create tables, not
  // rows. Tenant provisioning silently skips permissions it cannot find, so the catalogue must
  // exist before any role is built. Idempotent and tenant-agnostic.
  const seeded = await db.permission.createMany({
    data: listAllPermissions().map((entry) => ({ ...entry, description: `${entry.action} ${entry.resource}` })),
    skipDuplicates: true,
  });

  const permissionRows = await db.permission.findMany({ select: { id: true, resource: true, action: true } });
  const permissionIdByKey = new Map(permissionRows.map((row) => [permissionKey(row.resource, row.action), row.id]));
  const grantIds: string[] = [];
  for (const [resource, actions] of PLATFORM_ADMINISTRATOR_GRANTS) {
    for (const action of actions) {
      const key = permissionKey(resource, action);
      const id = permissionIdByKey.get(key);
      if (!id) throw new PermissionCatalogueIncompleteError(key);
      grantIds.push(id);
    }
  }

  const invitation = newInvitationToken(now);

  const created = await db.$transaction(
    async (tx) => {
      const existing = await tx.tenant.findUnique({ where: { slug }, select: { id: true, _count: { select: { users: true } } } });
      if (existing && existing._count.users > 0) throw new PlatformAlreadyBootstrappedError();

      const tenant = existing ?? (await tx.tenant.create({ data: { name: PLATFORM_TENANT_NAME, slug }, select: { id: true } }));
      const role = await tx.role.upsert({
        where: { tenantId_name: { tenantId: tenant.id, name: PLATFORM_ADMINISTRATOR_ROLE_NAME } },
        update: {},
        create: {
          tenantId: tenant.id,
          name: PLATFORM_ADMINISTRATOR_ROLE_NAME,
          description: "Manages tenant organisations. Restricted support access — cannot silently access tenant evidence.",
          isSystem: true,
        },
      });
      await tx.rolePermission.createMany({ data: grantIds.map((permissionId) => ({ roleId: role.id, permissionId })), skipDuplicates: true });

      const user = await tx.user.create({
        data: { tenantId: tenant.id, roleId: role.id, email, name, passwordHash: null, status: "INVITED" },
        select: { id: true },
      });
      // invitedById is required; the first administrator has no inviter, so the invitation records itself.
      await tx.userInvitation.create({
        data: { tenantId: tenant.id, userId: user.id, tokenHash: invitation.tokenHash, invitedById: user.id, expiresAt: invitation.expiresAt },
      });

      await recordAudit(
        {
          tenantId: tenant.id,
          userId: null,
          action: "platform.bootstrap.firstAdministratorInvited",
          entityType: "User",
          entityId: user.id,
          afterValue: { email, roleName: PLATFORM_ADMINISTRATOR_ROLE_NAME, grantsApplied: grantIds.length, invitationExpiresAt: invitation.expiresAt.toISOString(), selfInvited: true },
          reason: "One-off bootstrap of the first Platform Administrator (scripts/bootstrap-platform-admin.ts).",
        },
        tx,
      );

      return { tenantId: tenant.id, roleId: role.id, userId: user.id };
    },
    { isolationLevel: "Serializable" },
  );

  return {
    ...created,
    invitationToken: invitation.token,
    invitationExpiresAt: invitation.expiresAt,
    permissionsCreated: seeded.count,
    grantsApplied: grantIds.length,
  };
}

/**
 * Replaces the token of a bootstrap invitation that expired or was lost before anyone accepted it.
 * Refused once any platform user is ACTIVE: from then on, platform staff are managed in the application.
 */
export async function reissueBootstrapInvitation(
  db: PrismaClient,
  input: { email: string; now?: Date; platformTenantSlug?: string },
): Promise<BootstrapInvitation> {
  const { email } = normaliseInput(input);
  const slug = input.platformTenantSlug ?? PLATFORM_TENANT_SLUG;
  const now = input.now ?? new Date();
  const invitation = newInvitationToken(now);

  return db.$transaction(
    async (tx) => {
      const tenant = await tx.tenant.findUnique({ where: { slug }, select: { id: true } });
      if (!tenant) throw new BootstrapReissueNotAllowedError("the platform tenant does not exist; run the bootstrap instead.");
      if ((await tx.user.count({ where: { tenantId: tenant.id, status: "ACTIVE" } })) > 0) {
        throw new BootstrapReissueNotAllowedError("a platform user is already active; invite further staff in the application.");
      }
      const user = await tx.user.findUnique({ where: { tenantId_email: { tenantId: tenant.id, email } }, select: { id: true, status: true, role: { select: { name: true } } } });
      if (!user || user.status !== "INVITED" || user.role.name !== PLATFORM_ADMINISTRATOR_ROLE_NAME) {
        throw new BootstrapReissueNotAllowedError("no un-accepted Platform Administrator invitation exists for that email.");
      }

      await tx.userInvitation.update({
        where: { userId: user.id },
        data: { tokenHash: invitation.tokenHash, expiresAt: invitation.expiresAt, revokedAt: null, acceptedAt: null },
      });
      await recordAudit(
        {
          tenantId: tenant.id,
          userId: null,
          action: "platform.bootstrap.invitationReissued",
          entityType: "User",
          entityId: user.id,
          afterValue: { invitationExpiresAt: invitation.expiresAt.toISOString() },
          reason: "Bootstrap invitation reissued before acceptance (scripts/bootstrap-platform-admin.ts --reissue).",
        },
        tx,
      );
      return { userId: user.id, invitationToken: invitation.token, invitationExpiresAt: invitation.expiresAt };
    },
    { isolationLevel: "Serializable" },
  );
}
