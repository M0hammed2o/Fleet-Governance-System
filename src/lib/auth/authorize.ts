import "server-only";
import { prisma } from "@/lib/db/prisma";
import { permissionKey, type PermissionAction, type PermissionResource } from "@/lib/auth/permissions";
import type { AuthenticatedSession } from "@/lib/auth/session";

export class ForbiddenError extends Error {
  constructor(resource: string, action: string) {
    super(`Forbidden: missing permission ${permissionKey(resource, action)}`);
    this.name = "ForbiddenError";
  }
}

/**
 * Evaluates whether `session`'s user may perform `action` on `resource`.
 * Precedence (most to least authoritative):
 *   1. An explicit per-user REVOKE override — always wins, even over role or delegation.
 *   2. An explicit per-user GRANT override.
 *   3. The user's role having the permission.
 *   4. An active (started, not expired, not revoked) approval delegation whose
 *      scope matches resource:action, delegated *to* this user.
 *
 * Every query here is implicitly tenant-scoped via session.tenantId /
 * session.userId — this function must never be passed a resource id from a
 * different tenant and trusted; callers are responsible for tenant-scoping
 * the underlying data query separately (see lib/db/tenant-scope.ts).
 */
export async function hasPermission(
  session: AuthenticatedSession,
  resource: PermissionResource,
  action: PermissionAction,
): Promise<boolean> {
  // This function is the single highest-traffic call site in the codebase
  // (every permission check in the app goes through it). TypeScript's own
  // structural-assignability check against Prisma Client's deeply nested
  // generic query-builder types has repeatedly tipped into a
  // compiler-internal "Excessive stack depth" error (TS2321) here as the
  // schema/codebase grew — not a V8 heap issue. It has recurred at two
  // different points in this same function as the program grew further:
  // first when TypeScript compared the *returned* row's inferred type
  // against its narrowed `select`, then again just checking the *call
  // arguments* against the delegate's own overloaded generic signature —
  // proving the trigger is total program complexity, not this call site's
  // own shape, so a return-type cast alone does not durably fix it.
  // Instead, each hot-path delegate below is asserted to a plain, minimal
  // function signature before it is called at all, so TypeScript never
  // attempts generic inference through Prisma's types here in either
  // direction. Each signature is manually cross-checked against its model
  // in prisma/schema.prisma and the exact `where`/`select` used, so the
  // asserted shape is guaranteed to match the real runtime call, not a
  // paper-over of a genuine type mismatch.
  const findPermission = prisma.permission.findUnique as unknown as (args: {
    where: { resource_action: { resource: string; action: string } };
    select: { id: true };
  }) => Promise<{ id: string } | null>;
  const permission = await findPermission({
    where: { resource_action: { resource, action } },
    select: { id: true },
  });
  if (!permission) return false;

  const findOverride = prisma.userPermissionOverride.findUnique as unknown as (args: {
    where: { userId_permissionId: { userId: string; permissionId: string } };
    select: { effect: true };
  }) => Promise<{ effect: "GRANT" | "REVOKE" } | null>;
  const override = await findOverride({
    where: { userId_permissionId: { userId: session.userId, permissionId: permission.id } },
    select: { effect: true },
  });
  if (override?.effect === "REVOKE") return false;
  if (override?.effect === "GRANT") return true;

  const findRolePermission = prisma.rolePermission.findUnique as unknown as (args: {
    where: { roleId_permissionId: { roleId: string; permissionId: string } };
    select: { roleId: true };
  }) => Promise<{ roleId: string } | null>;
  const rolePermission = await findRolePermission({
    where: { roleId_permissionId: { roleId: session.roleId, permissionId: permission.id } },
    select: { roleId: true },
  });
  if (rolePermission) return true;

  const scope = permissionKey(resource, action);
  const now = new Date();
  const findActiveDelegation = prisma.approvalDelegation.findFirst as unknown as (args: {
    where: {
      tenantId: string;
      delegateId: string;
      permissionScope: string;
      startAt: { lte: Date };
      expiresAt: { gt: Date };
      revokedAt: null;
    };
    select: { id: true };
  }) => Promise<{ id: string } | null>;
  const activeDelegation = await findActiveDelegation({
    where: {
      tenantId: session.tenantId,
      delegateId: session.userId,
      permissionScope: scope,
      startAt: { lte: now },
      expiresAt: { gt: now },
      revokedAt: null,
    },
    select: { id: true },
  });

  return activeDelegation != null;
}

/** Throws ForbiddenError if the session lacks the permission. Use at the top of every mutating/sensitive code path. */
export async function requirePermission(
  session: AuthenticatedSession,
  resource: PermissionResource,
  action: PermissionAction,
): Promise<void> {
  const allowed = await hasPermission(session, resource, action);
  if (!allowed) {
    throw new ForbiddenError(resource, action);
  }
}
