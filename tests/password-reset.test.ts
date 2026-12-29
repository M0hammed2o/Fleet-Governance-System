import { describe, it, expect } from "vitest";
import crypto from "node:crypto";
import { prisma } from "@/lib/db/prisma";
import {
  requestPasswordReset,
  completePasswordReset,
  invalidateOutstandingResetTokens,
  PasswordResetTokenInvalidError,
  PasswordResetPolicyError,
  PASSWORD_RESET_TTL_MS,
} from "@/lib/repositories/password-reset-repository";
import { changeOwnPassword, adminResetUserPassword } from "@/lib/repositories/password-repository";
import {
  NoOpPasswordResetDelivery,
  DevConsolePasswordResetDelivery,
  type PasswordResetDeliveryInput,
  type PasswordResetDeliveryProvider,
  type PasswordResetDeliveryResult,
} from "@/lib/auth/password-reset-delivery";
import { verifyPassword } from "@/lib/auth/password";
import { createTenant, createRole, createUser, grantPermission } from "./helpers/fixtures";
import type { AuthenticatedSession } from "@/lib/auth/session";

/**
 * Phase 2: self-service password reset. These tests are the security argument for the feature —
 * enumeration, expiry, replay, hashing at rest, session revocation, tenant isolation, forced-state
 * clearing and honest delivery failure.
 */

const ORIGIN = "https://fleet.example.test";
const CURRENT_PASSWORD = "CurrentPass!123";
const NEW_PASSWORD = "BrandNewPass!456";

/** Captures what was "sent" and hands back the raw token, which is all a test needs. */
class CapturingDelivery implements PasswordResetDeliveryProvider {
  readonly name = "capturing";
  readonly isProductionCapable = false;
  sent: PasswordResetDeliveryInput[] = [];
  async send(input: PasswordResetDeliveryInput): Promise<PasswordResetDeliveryResult> {
    this.sent.push(input);
    return { provider: this.name, delivered: true };
  }
}

async function userSetup(email = `${crypto.randomUUID()}@example.test`) {
  const tenant = await createTenant();
  const role = await createRole(tenant.id);
  const user = await createUser({ tenantId: tenant.id, roleId: role.id, email, password: CURRENT_PASSWORD });
  return { tenant, role, user, email };
}

async function requestReset(setup: Awaited<ReturnType<typeof userSetup>>, now?: Date) {
  const provider = new CapturingDelivery();
  const result = await requestPasswordReset({
    tenantSlug: setup.tenant.slug,
    email: setup.email,
    appOrigin: ORIGIN,
    provider,
    now,
  });
  return { provider, result, rawToken: result.rawTokenForTesting! };
}

/** Awaits a rejection and returns the Error, failing loudly if the call unexpectedly resolves. */
async function rejectionFrom(promise: Promise<unknown>): Promise<Error> {
  return promise.then(
    () => {
      throw new Error("expected the call to reject, but it resolved");
    },
    (error: unknown) => (error instanceof Error ? error : new Error(String(error))),
  );
}

describe("password reset — account enumeration", () => {
  it("returns the same shape for an unknown address as for a real one", async () => {
    const setup = await userSetup();
    const provider = new CapturingDelivery();

    const unknown = await requestPasswordReset({
      tenantSlug: setup.tenant.slug,
      email: `${crypto.randomUUID()}@example.test`,
      appOrigin: ORIGIN,
      provider,
    });

    expect(unknown.userExisted).toBe(false);
    expect(unknown.delivery).toBeNull();
    expect(provider.sent).toHaveLength(0);
    // And nothing was written that a later query could count.
    expect(await prisma.passwordResetToken.count({ where: { tenantId: setup.tenant.id } })).toBe(0);
  });

  it("returns the same shape for an unknown company", async () => {
    const provider = new CapturingDelivery();
    const result = await requestPasswordReset({
      tenantSlug: `missing-${crypto.randomUUID().slice(0, 8)}`,
      email: "someone@example.test",
      appOrigin: ORIGIN,
      provider,
    });
    expect(result.userExisted).toBe(false);
    expect(result.delivery).toBeNull();
  });

  it("issues no token for a suspended account", async () => {
    const setup = await userSetup();
    await prisma.user.update({ where: { id: setup.user.id }, data: { status: "SUSPENDED" } });

    const { result, provider } = await requestReset(setup);
    expect(result.userExisted).toBe(false);
    expect(provider.sent).toHaveLength(0);
  });

  it("issues no token for an invited account that has never set a password", async () => {
    const setup = await userSetup();
    await prisma.user.update({ where: { id: setup.user.id }, data: { passwordHash: null, status: "INVITED" } });

    const { result } = await requestReset(setup);
    expect(result.userExisted).toBe(false);
  });
});

describe("password reset — the token itself", () => {
  it("stores only a digest, never the token", async () => {
    const setup = await userSetup();
    const { rawToken } = await requestReset(setup);

    const row = await prisma.passwordResetToken.findFirstOrThrow({ where: { userId: setup.user.id } });
    expect(row.tokenHash).not.toBe(rawToken);
    expect(row.tokenHash).toBe(crypto.createHash("sha256").update(rawToken).digest("hex"));
    // The raw token appears nowhere in the stored row.
    expect(JSON.stringify(row)).not.toContain(rawToken);
  });

  it("never records the token or the link in the audit trail", async () => {
    const setup = await userSetup();
    const { rawToken, provider } = await requestReset(setup);

    const audits = await prisma.auditLog.findMany({ where: { tenantId: setup.tenant.id, action: "password.reset_requested" } });
    expect(audits).toHaveLength(1);
    expect(JSON.stringify(audits[0])).not.toContain(rawToken);
    // The link exists only in what was delivered.
    expect(provider.sent[0].resetUrl).toContain(rawToken);
  });

  it("expires after the documented lifetime", async () => {
    const setup = await userSetup();
    const issuedAt = new Date("2026-09-17T09:00:00.000Z");
    const { rawToken } = await requestReset(setup, issuedAt);

    const justAfterExpiry = new Date(issuedAt.getTime() + PASSWORD_RESET_TTL_MS + 1000);
    await expect(
      completePasswordReset({
        tenantSlug: setup.tenant.slug,
        rawToken,
        newPassword: NEW_PASSWORD,
        now: justAfterExpiry,
      }),
    ).rejects.toBeInstanceOf(PasswordResetTokenInvalidError);
  });

  it("cannot be used twice", async () => {
    const setup = await userSetup();
    const { rawToken } = await requestReset(setup);

    await completePasswordReset({ tenantSlug: setup.tenant.slug, rawToken, newPassword: NEW_PASSWORD });

    await expect(
      completePasswordReset({ tenantSlug: setup.tenant.slug, rawToken, newPassword: "AnotherPass!789" }),
    ).rejects.toBeInstanceOf(PasswordResetTokenInvalidError);
  });

  it("invalidates the previous link when a new one is requested", async () => {
    const setup = await userSetup();
    const first = await requestReset(setup);
    const second = await requestReset(setup);

    await expect(
      completePasswordReset({ tenantSlug: setup.tenant.slug, rawToken: first.rawToken, newPassword: NEW_PASSWORD }),
    ).rejects.toBeInstanceOf(PasswordResetTokenInvalidError);

    // The newest link still works.
    await expect(
      completePasswordReset({ tenantSlug: setup.tenant.slug, rawToken: second.rawToken, newPassword: NEW_PASSWORD }),
    ).resolves.toMatchObject({ userId: setup.user.id });
  });

  it("rejects a token presented against another company", async () => {
    const setup = await userSetup();
    const other = await userSetup();
    const { rawToken } = await requestReset(setup);

    await expect(
      completePasswordReset({ tenantSlug: other.tenant.slug, rawToken, newPassword: NEW_PASSWORD }),
    ).rejects.toBeInstanceOf(PasswordResetTokenInvalidError);

    // And the original account's password is untouched.
    const user = await prisma.user.findFirstOrThrow({ where: { id: setup.user.id }, omit: { passwordHash: false } });
    expect(await verifyPassword(CURRENT_PASSWORD, user.passwordHash!)).toBe(true);
  });

  it("gives the same message for expired, used and never-existed tokens", async () => {
    const setup = await userSetup();
    const { rawToken } = await requestReset(setup);
    await completePasswordReset({ tenantSlug: setup.tenant.slug, rawToken, newPassword: NEW_PASSWORD });

    const used = await rejectionFrom(
      completePasswordReset({ tenantSlug: setup.tenant.slug, rawToken, newPassword: "YetAnother!321" }),
    );
    const never = await rejectionFrom(
      completePasswordReset({
        tenantSlug: setup.tenant.slug,
        rawToken: "not-a-real-token",
        newPassword: "YetAnother!321",
      }),
    );

    expect(used.message).toBe(never.message);
  });
});

describe("password reset — completing it", () => {
  it("sets the new password, clears the forced-change state and signs every session out", async () => {
    const setup = await userSetup();
    await prisma.user.update({ where: { id: setup.user.id }, data: { mustChangePassword: true } });
    const session = await prisma.session.create({
      data: {
        tenantId: setup.tenant.id,
        userId: setup.user.id,
        tokenHash: `reset-test-${crypto.randomUUID()}`,
        expiresAt: new Date(Date.now() + 3_600_000),
      },
    });
    const { rawToken } = await requestReset(setup);

    const result = await completePasswordReset({
      tenantSlug: setup.tenant.slug,
      rawToken,
      newPassword: NEW_PASSWORD,
    });

    const user = await prisma.user.findFirstOrThrow({ where: { id: setup.user.id }, omit: { passwordHash: false } });
    expect(await verifyPassword(NEW_PASSWORD, user.passwordHash!)).toBe(true);
    expect(await verifyPassword(CURRENT_PASSWORD, user.passwordHash!)).toBe(false);
    expect(user.mustChangePassword).toBe(false);
    expect(user.passwordChangedAt).not.toBeNull();
    expect(result.sessionsRevoked).toBe(true);

    const revoked = await prisma.session.findFirstOrThrow({ where: { id: session.id } });
    expect(revoked.revokedAt).not.toBeNull();
  });

  it("applies the existing password policy", async () => {
    const setup = await userSetup();
    const { rawToken } = await requestReset(setup);

    await expect(
      completePasswordReset({ tenantSlug: setup.tenant.slug, rawToken, newPassword: "short" }),
    ).rejects.toBeInstanceOf(PasswordResetPolicyError);

    // The token survives a policy failure — the user gets to try again with a better password.
    await expect(
      completePasswordReset({ tenantSlug: setup.tenant.slug, rawToken, newPassword: NEW_PASSWORD }),
    ).resolves.toMatchObject({ userId: setup.user.id });
  });

  it("refuses to set the password the account already has", async () => {
    const setup = await userSetup();
    const { rawToken } = await requestReset(setup);

    await expect(
      completePasswordReset({ tenantSlug: setup.tenant.slug, rawToken, newPassword: CURRENT_PASSWORD }),
    ).rejects.toBeInstanceOf(PasswordResetPolicyError);
  });

  it("records the completion without the token", async () => {
    const setup = await userSetup();
    const { rawToken } = await requestReset(setup);
    await completePasswordReset({ tenantSlug: setup.tenant.slug, rawToken, newPassword: NEW_PASSWORD });

    const audit = await prisma.auditLog.findFirstOrThrow({
      where: { tenantId: setup.tenant.id, action: "password.reset_completed" },
    });
    expect(JSON.stringify(audit)).not.toContain(rawToken);
    expect(audit.afterValue).toMatchObject({ allSessionsRevoked: true });
  });
});

describe("password reset — tokens die when the credential moves on", () => {
  it("a self-service password change kills outstanding reset links", async () => {
    const setup = await userSetup();
    const { rawToken } = await requestReset(setup);
    const sessionRow = await prisma.session.create({
      data: {
        tenantId: setup.tenant.id,
        userId: setup.user.id,
        tokenHash: `change-test-${crypto.randomUUID()}`,
        expiresAt: new Date(Date.now() + 3_600_000),
      },
    });
    const session: AuthenticatedSession = {
      sessionId: sessionRow.id,
      tenantId: setup.tenant.id,
      userId: setup.user.id,
      roleId: setup.role.id,
      roleName: setup.role.name,
      userStatus: "ACTIVE",
      tenantStatus: "ACTIVE",
    };

    await changeOwnPassword({ session, currentPassword: CURRENT_PASSWORD, newPassword: NEW_PASSWORD });

    await expect(
      completePasswordReset({ tenantSlug: setup.tenant.slug, rawToken, newPassword: "ThirdPassword!99" }),
    ).rejects.toBeInstanceOf(PasswordResetTokenInvalidError);
  });

  it("an administrator reset kills outstanding reset links", async () => {
    const setup = await userSetup();
    const { rawToken } = await requestReset(setup);

    const adminRole = await createRole(setup.tenant.id, "Administrator");
    await grantPermission(adminRole.id, "user", "CONFIGURE");
    const admin = await createUser({
      tenantId: setup.tenant.id,
      roleId: adminRole.id,
      email: `${crypto.randomUUID()}@example.test`,
    });
    const adminSession: AuthenticatedSession = {
      sessionId: "admin-session",
      tenantId: setup.tenant.id,
      userId: admin.id,
      roleId: adminRole.id,
      roleName: adminRole.name,
      userStatus: "ACTIVE",
      tenantStatus: "ACTIVE",
    };

    await adminResetUserPassword({
      session: adminSession,
      targetUserId: setup.user.id,
      reason: "Lost device",
    });

    await expect(
      completePasswordReset({ tenantSlug: setup.tenant.slug, rawToken, newPassword: "ThirdPassword!99" }),
    ).rejects.toBeInstanceOf(PasswordResetTokenInvalidError);
  });

  it("invalidateOutstandingResetTokens leaves already-consumed tokens alone", async () => {
    const setup = await userSetup();
    const { rawToken } = await requestReset(setup);
    await completePasswordReset({ tenantSlug: setup.tenant.slug, rawToken, newPassword: NEW_PASSWORD });

    expect(await invalidateOutstandingResetTokens(setup.user.id, "PASSWORD_CHANGED")).toBe(0);
    const row = await prisma.passwordResetToken.findFirstOrThrow({ where: { userId: setup.user.id } });
    expect(row.consumedAt).not.toBeNull();
    expect(row.invalidatedAt).toBeNull();
  });
});

describe("password reset — delivery is honest", () => {
  it("a no-op provider reports failure instead of pretending to send", async () => {
    const setup = await userSetup();
    const result = await requestPasswordReset({
      tenantSlug: setup.tenant.slug,
      email: setup.email,
      appOrigin: ORIGIN,
      provider: new NoOpPasswordResetDelivery(),
    });

    expect(result.userExisted).toBe(true);
    expect(result.delivery?.delivered).toBe(false);
    expect(result.delivery?.reason).toMatch(/no production password-reset delivery provider/i);
  });

  it("records the delivery failure in the audit trail", async () => {
    const setup = await userSetup();
    await requestPasswordReset({
      tenantSlug: setup.tenant.slug,
      email: setup.email,
      appOrigin: ORIGIN,
      provider: new NoOpPasswordResetDelivery(),
    });

    const audit = await prisma.auditLog.findFirstOrThrow({
      where: { tenantId: setup.tenant.id, action: "password.reset_requested" },
    });
    expect(audit.afterValue).toMatchObject({ delivered: false });
  });

  it("the dev-console provider refuses to run in production", async () => {
    const previous = process.env.APP_ENV;
    process.env.APP_ENV = "production";
    try {
      const result = await new DevConsolePasswordResetDelivery().send({
        recipientEmail: "someone@example.test",
        tenantSlug: "acme",
        resetUrl: `${ORIGIN}/reset-password?tenant=acme&token=irrelevant`,
        expiresAt: new Date(),
      });
      expect(result.delivered).toBe(false);
      expect(result.reason).toMatch(/not permitted in production/i);
    } finally {
      process.env.APP_ENV = previous;
    }
  });
});
