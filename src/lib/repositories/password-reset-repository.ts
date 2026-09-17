import "server-only";
import crypto from "node:crypto";
import { prisma } from "@/lib/db/prisma";
import { tenantWhere } from "@/lib/db/tenant-scope";
import { recordAudit } from "@/lib/audit/record-audit";
import { hashPassword, verifyPassword } from "@/lib/auth/password";
import { revokeAllSessionsForUser } from "@/lib/auth/session";
import { isEligibleToAuthenticate } from "@/lib/auth/login-eligibility";
import { invitePasswordSchema } from "@/lib/validation/auth";
import {
  getPasswordResetDeliveryProvider,
  type PasswordResetDeliveryProvider,
} from "@/lib/auth/password-reset-delivery";

/**
 * Self-service password reset, completing the R-24 lifecycle.
 *
 * Properties this file is responsible for, in the order they matter:
 *
 *  1. **No account enumeration.** requestPasswordReset() does the same visible thing whether or
 *     not the address exists: the caller gets a result that carries no information about the
 *     account. The internal fields (`userExisted`, `delivery`) are for the server's own logs and
 *     tests — a route must never put them in a response body.
 *  2. **The raw token is never stored, logged or audited.** Only a SHA-256 digest is persisted.
 *     The token is 256 bits from crypto.randomBytes, so unlike a password there is no
 *     low-entropy input to brute-force offline, and a plain digest is enough to make the stored
 *     row useless on its own.
 *  3. **Single use, short life.** A redeemed token is marked consumed in the same transaction as
 *     the password write; an expired, consumed or invalidated token is refused identically.
 *  4. **One outstanding token per account.** Requesting a new link invalidates the previous one,
 *     and so do a password change and an administrator reset — a link that was emailed before
 *     the password moved on must not still open the door.
 *  5. **A completed reset ends every session.** All of them, including the one that may have
 *     been hijacked, which is the whole point of resetting.
 *  6. **Delivery failure is reported honestly** to the server, never to the browser. See
 *     password-reset-delivery.ts.
 */

/** Short enough that a leaked link ages out quickly; long enough to survive a slow inbox. */
export const PASSWORD_RESET_TTL_MS = 30 * 60 * 1000;

export class PasswordResetTokenInvalidError extends Error {
  constructor() {
    // Deliberately one message for every failure mode — expired, already used, superseded,
    // never existed. A caller must not learn which.
    super("This reset link is no longer valid. Request a new one.");
    this.name = "PasswordResetTokenInvalidError";
  }
}

export class PasswordResetPolicyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PasswordResetPolicyError";
  }
}

function hashResetToken(rawToken: string): string {
  return crypto.createHash("sha256").update(rawToken).digest("hex");
}

export type ResetTokenInvalidationReason =
  | "SUPERSEDED"
  | "PASSWORD_CHANGED"
  | "ADMIN_RESET"
  | "CONSUMED_SIBLING";

/**
 * Invalidates every outstanding (unconsumed, un-invalidated, unexpired) reset token for a user.
 * Called on a new request, on a completed reset, and from the password-change and administrator
 * reset paths — anywhere the credential moves on.
 */
export async function invalidateOutstandingResetTokens(
  userId: string,
  reason: ResetTokenInvalidationReason,
  now = new Date(),
  tx: { passwordResetToken: { updateMany: typeof prisma.passwordResetToken.updateMany } } = prisma,
): Promise<number> {
  const result = await tx.passwordResetToken.updateMany({
    where: { userId, consumedAt: null, invalidatedAt: null },
    data: { invalidatedAt: now, invalidationReason: reason },
  });
  return result.count;
}

export interface RequestPasswordResetInput {
  tenantSlug: string;
  email: string;
  /** Absolute origin of the app, e.g. https://fleet.example.com — used to build the link. */
  appOrigin: string;
  ip?: string | null;
  provider?: PasswordResetDeliveryProvider;
  now?: Date;
}

export interface RequestPasswordResetResult {
  /** Server-side truth for logs and tests. NEVER put this in an HTTP response. */
  userExisted: boolean;
  delivery: { provider: string; delivered: boolean; reason?: string } | null;
  /** Dev/test only: the raw token, when the caller supplied a provider (tests do). */
  rawTokenForTesting?: string;
}

export async function requestPasswordReset(
  input: RequestPasswordResetInput,
): Promise<RequestPasswordResetResult> {
  const now = input.now ?? new Date();
  const email = input.email.trim().toLowerCase();

  const tenant = await prisma.tenant.findFirst({
    where: { slug: input.tenantSlug.trim().toLowerCase() },
    select: { id: true, slug: true, status: true },
  });
  // No tenant, no user, an ineligible account: all produce exactly the same shape, and no row
  // is written. The caller's response does not vary either.
  if (!tenant) return { userExisted: false, delivery: null };

  const user = await prisma.user.findFirst({
    where: tenantWhere(tenant.id, { email }),
    select: { id: true, email: true, status: true, passwordHash: true },
  });
  if (!user) return { userExisted: false, delivery: null };
  if (!isEligibleToAuthenticate({ status: user.status, tenant: { status: tenant.status } }))
    return { userExisted: false, delivery: null };
  // An invited user who has never set a password completes their invitation instead; a reset
  // link would be a second, parallel way to claim an account.
  if (!user.passwordHash) return { userExisted: false, delivery: null };

  const rawToken = crypto.randomBytes(32).toString("base64url");
  const expiresAt = new Date(now.getTime() + PASSWORD_RESET_TTL_MS);

  await invalidateOutstandingResetTokens(user.id, "SUPERSEDED", now);
  await prisma.passwordResetToken.create({
    data: {
      tenantId: tenant.id,
      userId: user.id,
      tokenHash: hashResetToken(rawToken),
      expiresAt,
      requestIp: input.ip ?? null,
    },
  });

  const provider = input.provider ?? getPasswordResetDeliveryProvider();
  const resetUrl = `${input.appOrigin.replace(/\/$/, "")}/reset-password?tenant=${encodeURIComponent(
    tenant.slug,
  )}&token=${encodeURIComponent(rawToken)}`;
  const delivery = await provider.send({
    recipientEmail: user.email,
    tenantSlug: tenant.slug,
    resetUrl,
    expiresAt,
  });

  // The audit records that a reset was requested and whether anyone actually delivered it.
  // It does not record the token, and it does not record the link.
  await recordAudit({
    tenantId: tenant.id,
    userId: user.id,
    ip: input.ip ?? undefined,
    action: "password.reset_requested",
    entityType: "User",
    entityId: user.id,
    afterValue: {
      deliveryProvider: delivery.provider,
      delivered: delivery.delivered,
      deliveryFailureReason: delivery.reason ?? null,
      expiresAt: expiresAt.toISOString(),
    },
  });

  return {
    userExisted: true,
    delivery: { provider: delivery.provider, delivered: delivery.delivered, reason: delivery.reason },
    ...(input.provider ? { rawTokenForTesting: rawToken } : {}),
  };
}

export interface CompletePasswordResetInput {
  tenantSlug: string;
  rawToken: string;
  newPassword: string;
  ip?: string | null;
  now?: Date;
}

export interface CompletePasswordResetResult {
  userId: string;
  tenantId: string;
  sessionsRevoked: boolean;
  otherTokensInvalidated: number;
}

export async function completePasswordReset(
  input: CompletePasswordResetInput,
): Promise<CompletePasswordResetResult> {
  const now = input.now ?? new Date();

  const tenant = await prisma.tenant.findFirst({
    where: { slug: input.tenantSlug.trim().toLowerCase() },
    select: { id: true, status: true },
  });
  if (!tenant) throw new PasswordResetTokenInvalidError();

  // Scoped by tenant as well as by hash: a token is only valid inside the company it was
  // issued for, even in the impossible event of a digest collision or a copied row.
  const token = await prisma.passwordResetToken.findFirst({
    where: tenantWhere(tenant.id, { tokenHash: hashResetToken(input.rawToken) }),
    select: {
      id: true,
      userId: true,
      tenantId: true,
      expiresAt: true,
      consumedAt: true,
      invalidatedAt: true,
    },
  });
  if (!token) throw new PasswordResetTokenInvalidError();
  if (token.consumedAt || token.invalidatedAt || token.expiresAt.getTime() <= now.getTime())
    throw new PasswordResetTokenInvalidError();

  const user = await prisma.user.findFirst({
    where: tenantWhere(token.tenantId, { id: token.userId }),
    select: { id: true, tenantId: true, passwordHash: true, status: true, mustChangePassword: true },
  });
  if (!user) throw new PasswordResetTokenInvalidError();
  if (!isEligibleToAuthenticate({ status: user.status, tenant: { status: tenant.status } }))
    throw new PasswordResetTokenInvalidError();

  const policy = invitePasswordSchema.safeParse(input.newPassword);
  if (!policy.success)
    throw new PasswordResetPolicyError(
      policy.error.issues[0]?.message ?? "Password does not meet the policy.",
    );
  if (user.passwordHash && (await verifyPassword(input.newPassword, user.passwordHash)))
    throw new PasswordResetPolicyError("The new password must be different from the current password.");

  const newHash = await hashPassword(input.newPassword);

  // One transaction: the password moves, the token is spent, and every sibling token dies
  // together. A token consumed without the password landing (or the reverse) would be a real
  // security hole, so they are never allowed to separate.
  const consumed = await prisma.$transaction(async (tx) => {
    const spend = await tx.passwordResetToken.updateMany({
      where: { id: token.id, consumedAt: null, invalidatedAt: null },
      data: { consumedAt: now },
    });
    // Lost the race against a concurrent redemption of the same link: do nothing at all.
    if (spend.count === 0) return { spent: false, otherTokensInvalidated: 0 };

    await tx.user.update({
      where: { id: user.id },
      data: {
        passwordHash: newHash,
        // A reset clears the forced-change state: the user has just chosen a password of their
        // own, so there is nothing left to force.
        mustChangePassword: false,
        passwordChangedAt: now,
      },
    });
    const others = await tx.passwordResetToken.updateMany({
      where: { userId: user.id, consumedAt: null, invalidatedAt: null },
      data: { invalidatedAt: now, invalidationReason: "CONSUMED_SIBLING" },
    });
    return { spent: true, otherTokensInvalidated: others.count };
  });
  if (!consumed.spent) throw new PasswordResetTokenInvalidError();

  // Every session, not just the others: a reset is the remedy for a session you do not control.
  await revokeAllSessionsForUser(user.id);

  await recordAudit({
    tenantId: user.tenantId,
    userId: user.id,
    ip: input.ip ?? undefined,
    action: "password.reset_completed",
    entityType: "User",
    entityId: user.id,
    afterValue: {
      allSessionsRevoked: true,
      otherTokensInvalidated: consumed.otherTokensInvalidated,
      clearedForcedChange: user.mustChangePassword,
    },
  });

  return {
    userId: user.id,
    tenantId: user.tenantId,
    sessionsRevoked: true,
    otherTokensInvalidated: consumed.otherTokensInvalidated,
  };
}
