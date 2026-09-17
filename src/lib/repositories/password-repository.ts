import "server-only";
import { prisma } from "@/lib/db/prisma";
import { tenantWhere } from "@/lib/db/tenant-scope";
import { recordAudit } from "@/lib/audit/record-audit";
import { requirePermission } from "@/lib/auth/authorize";
import { hashPassword, verifyPassword } from "@/lib/auth/password";
import { generateTemporaryPassword } from "@/lib/auth/temporary-password";
import { revokeAllSessionsForUser, revokeOtherSessionsForUser, type AuthenticatedSession } from "@/lib/auth/session";
import { isEligibleToAuthenticate } from "@/lib/auth/login-eligibility";
import { invitePasswordSchema } from "@/lib/validation/auth";
import { invalidateOutstandingResetTokens } from "@/lib/repositories/password-reset-repository";

/**
 * R-24 password lifecycle: temporary credential → forced change at first use → normal access.
 *
 * Both writes below are compare-and-swap on the password hash the caller actually verified
 * (`updateMany ... where passwordHash = <the hash we read>`). Two concurrent changes, or a change
 * racing an administrator reset, therefore cannot interleave into an ambiguous credential state:
 * exactly one wins, the loser is told to retry, and the winner's session revocation still runs.
 *
 * The policy is the existing `invitePasswordSchema` (the one invited users already meet). No second
 * hashing library is introduced: `hashPassword`/`verifyPassword` (bcrypt, cost 12) are reused.
 * Plaintext is never logged, never audited and never returned except the one-time temporary
 * credential an administrator must hand over out of band.
 */

export class InvalidCurrentPasswordError extends Error {
  constructor() {
    super("The current password is incorrect.");
    this.name = "InvalidCurrentPasswordError";
  }
}
export class PasswordPolicyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PasswordPolicyError";
  }
}
export class SameAsCurrentPasswordError extends Error {
  constructor() {
    super("The new password must be different from the current password.");
    this.name = "SameAsCurrentPasswordError";
  }
}
export class PasswordChangeConflictError extends Error {
  constructor() {
    super("The password changed in another session. Sign in again and retry.");
    this.name = "PasswordChangeConflictError";
  }
}
export class PasswordUserNotFoundError extends Error {
  constructor() {
    super("User not found in this company.");
    this.name = "PasswordUserNotFoundError";
  }
}
export class PasswordAccountNotUsableError extends Error {
  constructor() {
    super("This account cannot sign in, so its password cannot be changed.");
    this.name = "PasswordAccountNotUsableError";
  }
}
export class NoPasswordSetError extends Error {
  constructor() {
    super("This account has no password yet; it must accept its invitation first.");
    this.name = "NoPasswordSetError";
  }
}

function assertPolicy(newPassword: string): void {
  const parsed = invitePasswordSchema.safeParse(newPassword);
  if (!parsed.success) throw new PasswordPolicyError(parsed.error.issues[0]?.message ?? "Password does not meet the policy.");
}

export interface ChangeOwnPasswordInput {
  session: AuthenticatedSession;
  currentPassword: string;
  newPassword: string;
  ip?: string | null;
}

/**
 * Authenticated self-service change. Verifies the current password, applies the policy, writes the
 * new hash, clears the forced-change state and signs out every other session. The caller's own
 * session is preserved so the user is not bounced back to the login screen mid-flow.
 */
export async function changeOwnPassword(input: ChangeOwnPasswordInput): Promise<{ otherSessionsRevoked: number; completedForcedChange: boolean }> {
  const { session, currentPassword, newPassword } = input;
  const user = await prisma.user.findFirst({
    where: tenantWhere(session.tenantId, { id: session.userId }),
    select: { id: true, tenantId: true, passwordHash: true, status: true, mustChangePassword: true, tenant: { select: { status: true } } },
  });
  if (!user) throw new PasswordUserNotFoundError();
  if (!isEligibleToAuthenticate({ status: user.status, tenant: { status: user.tenant.status } })) throw new PasswordAccountNotUsableError();
  if (!user.passwordHash) throw new NoPasswordSetError();

  const currentValid = await verifyPassword(currentPassword, user.passwordHash);
  if (!currentValid) throw new InvalidCurrentPasswordError();
  assertPolicy(newPassword);
  if (await verifyPassword(newPassword, user.passwordHash)) throw new SameAsCurrentPasswordError();

  const newHash = await hashPassword(newPassword);
  const now = new Date();
  // Compare-and-swap: only the request that still sees the hash it verified may replace it.
  const updated = await prisma.user.updateMany({
    where: { id: user.id, tenantId: user.tenantId, passwordHash: user.passwordHash },
    data: { passwordHash: newHash, mustChangePassword: false, passwordChangedAt: now },
  });
  if (updated.count === 0) throw new PasswordChangeConflictError();

  const otherSessionsRevoked = await revokeOtherSessionsForUser(user.id, session.sessionId);
  // A reset link emailed before this change must not still open the door.
  await invalidateOutstandingResetTokens(user.id, "PASSWORD_CHANGED", now);

  await recordAudit({
    tenantId: user.tenantId,
    userId: user.id,
    ip: input.ip ?? undefined,
    action: "password.changed",
    entityType: "User",
    entityId: user.id,
    afterValue: { otherSessionsRevoked, completedForcedChange: user.mustChangePassword },
  });
  if (user.mustChangePassword) {
    await recordAudit({
      tenantId: user.tenantId,
      userId: user.id,
      ip: input.ip ?? undefined,
      action: "password.first_login_completed",
      entityType: "User",
      entityId: user.id,
    });
  }
  return { otherSessionsRevoked, completedForcedChange: user.mustChangePassword };
}

export interface AdminResetPasswordInput {
  session: AuthenticatedSession;
  targetUserId: string;
  reason: string;
}

/**
 * Administrator reset. Requires `user:CONFIGURE` in the acting user's own tenant, and the target is
 * looked up inside that tenant only, so a foreign user id simply does not exist. Produces a
 * one-time temporary credential that the administrator hands over out of band (no email or
 * WhatsApp provider is connected), forces a change at first use, and signs out every session the
 * target had.
 */
export async function adminResetUserPassword(input: AdminResetPasswordInput): Promise<{ temporaryPassword: string; sessionsRevoked: boolean }> {
  const { session, targetUserId } = input;
  await requirePermission(session, "user", "CONFIGURE");
  const reason = input.reason.trim();
  if (!reason) throw new PasswordPolicyError("A reason is required to reset another user's password.");

  const target = await prisma.user.findFirst({
    where: tenantWhere(session.tenantId, { id: targetUserId }),
    select: { id: true, tenantId: true, email: true, status: true, passwordHash: true },
  });
  if (!target) throw new PasswordUserNotFoundError();
  // A suspended or deleted account is not given a working credential; reactivate it first.
  if (target.status !== "ACTIVE" && target.status !== "INVITED") throw new PasswordAccountNotUsableError();

  const temporaryPassword = generateTemporaryPassword();
  const temporaryHash = await hashPassword(temporaryPassword);
  const now = new Date();
  const updated = await prisma.user.updateMany({
    // Compare-and-swap against the hash read above (null included), so two concurrent resets cannot
    // both believe their credential is the live one.
    where: { id: target.id, tenantId: target.tenantId, passwordHash: target.passwordHash },
    data: { passwordHash: temporaryHash, mustChangePassword: true, passwordChangedAt: now },
  });
  if (updated.count === 0) throw new PasswordChangeConflictError();

  await revokeAllSessionsForUser(target.id);
  // Same reasoning as a self-service change: the credential has moved on, so every outstanding
  // reset link for this account is dead.
  await invalidateOutstandingResetTokens(target.id, "ADMIN_RESET", now);

  await recordAudit({
    tenantId: session.tenantId,
    userId: session.userId,
    action: "password.admin_reset",
    entityType: "User",
    entityId: target.id,
    reason,
    afterValue: { targetUserId: target.id, mustChangePassword: true, allSessionsRevoked: true },
  });
  return { temporaryPassword, sessionsRevoked: true };
}
