import crypto from "node:crypto";
import { describe, it, expect } from "vitest";
import { prisma } from "@/lib/db/prisma";
import { ForbiddenError } from "@/lib/auth/authorize";
import { hashPassword, verifyPassword } from "@/lib/auth/password";
import { generateTemporaryPassword } from "@/lib/auth/temporary-password";
import { createSession, getSessionFromToken, evaluateSession, type AuthenticatedSession } from "@/lib/auth/session";
import {
  changeOwnPassword,
  adminResetUserPassword,
  InvalidCurrentPasswordError,
  PasswordPolicyError,
  SameAsCurrentPasswordError,
  PasswordChangeConflictError,
  PasswordUserNotFoundError,
  PasswordAccountNotUsableError,
  NoPasswordSetError,
} from "@/lib/repositories/password-repository";
import { createTenant, createRole, createUser, grantPermission } from "./helpers/fixtures";

const STRONG = "Correct-Horse-9";
const STRONGER = "Battery-Staple-7";

async function makeUser(tenantId: string, opts: { password?: string | null; permissions?: Array<[string, string]>; mustChange?: boolean; status?: "ACTIVE" | "SUSPENDED" } = {}) {
  const role = await createRole(tenantId, `Role ${crypto.randomUUID().slice(0, 8)}`);
  for (const [resource, action] of opts.permissions ?? []) await grantPermission(role.id, resource, action);
  const user = await createUser({ tenantId, roleId: role.id, email: `${crypto.randomUUID()}@example.test` });
  const passwordHash = opts.password === null ? null : await hashPassword(opts.password ?? STRONG);
  const updated = await prisma.user.update({
    where: { id: user.id },
    data: { passwordHash, mustChangePassword: opts.mustChange ?? false, status: opts.status ?? "ACTIVE" },
  });
  const session: AuthenticatedSession = {
    sessionId: "n/a",
    tenantId,
    userId: user.id,
    roleId: role.id,
    roleName: role.name,
    userStatus: updated.status,
    tenantStatus: "ACTIVE",
    mustChangePassword: updated.mustChangePassword,
  };
  return { user: updated, role, session };
}

/** A real session row, so revocation can be checked the way a request would see it. */
async function signIn(tenantId: string, userId: string) {
  const token = await createSession({ tenantId, userId, ip: null, userAgent: "test" });
  const live = await getSessionFromToken(token);
  if (!live) throw new Error("session did not validate");
  return { token, session: live };
}

describe("temporary credentials (R-24)", () => {
  it("generates distinct 20-character credentials and never stores them in plaintext", async () => {
    const values = new Set(Array.from({ length: 50 }, () => generateTemporaryPassword()));
    expect(values.size).toBe(50);
    for (const value of values) expect(value).toHaveLength(20);

    const tenant = await createTenant();
    const temporary = generateTemporaryPassword();
    const { user } = await makeUser(tenant.id, { password: temporary, mustChange: true });
    const row = await prisma.user.findUniqueOrThrow({ where: { id: user.id }, omit: { passwordHash: false } });
    expect(row.passwordHash).not.toBe(temporary);
    expect(row.passwordHash).toMatch(/^\$2[aby]\$/);
    expect(await verifyPassword(temporary, row.passwordHash!)).toBe(true);
    expect(row.mustChangePassword).toBe(true);
  });

  it("marks the session of a user holding a temporary credential", async () => {
    const tenant = await createTenant();
    const { user } = await makeUser(tenant.id, { mustChange: true });
    const { session } = await signIn(tenant.id, user.id);
    expect(session.mustChangePassword).toBe(true);

    await prisma.user.update({ where: { id: user.id }, data: { mustChangePassword: false } });
    const { session: after } = await signIn(tenant.id, user.id);
    expect(after.mustChangePassword).toBe(false);
  });

  it("evaluateSession reports the flag explicitly and defaults to false when absent", () => {
    const base = {
      id: "s1", tenantId: "t1", userId: "u1", revokedAt: null, expiresAt: new Date(Date.now() + 60_000),
      user: { roleId: "r1", status: "ACTIVE", role: { name: "Role" }, tenant: { status: "ACTIVE" } },
    };
    const withFlag = evaluateSession({ ...base, user: { ...base.user, mustChangePassword: true } });
    expect(withFlag.valid && withFlag.session.mustChangePassword).toBe(true);
    const withoutFlag = evaluateSession(base);
    expect(withoutFlag.valid && withoutFlag.session.mustChangePassword).toBe(false);
  });
});

describe("self-service password change", () => {
  it("replaces the credential, clears the forced state, and audits both events", async () => {
    const tenant = await createTenant();
    const { user } = await makeUser(tenant.id, { password: STRONG, mustChange: true });
    const { session } = await signIn(tenant.id, user.id);

    const result = await changeOwnPassword({ session, currentPassword: STRONG, newPassword: STRONGER });
    expect(result.completedForcedChange).toBe(true);

    const row = await prisma.user.findUniqueOrThrow({ where: { id: user.id }, omit: { passwordHash: false } });
    expect(row.mustChangePassword).toBe(false);
    expect(row.passwordChangedAt).not.toBeNull();
    expect(await verifyPassword(STRONGER, row.passwordHash!)).toBe(true);
    // ATTACK 1: the old temporary password must not authenticate any more.
    expect(await verifyPassword(STRONG, row.passwordHash!)).toBe(false);

    const actions = await prisma.auditLog.findMany({ where: { tenantId: tenant.id, entityId: user.id }, select: { action: true, afterValue: true } });
    expect(actions.map((a) => a.action)).toEqual(expect.arrayContaining(["password.changed", "password.first_login_completed"]));
    // ATTACK 10: no plaintext or hash in the audit trail.
    const serialised = JSON.stringify(actions);
    expect(serialised).not.toContain(STRONG);
    expect(serialised).not.toContain(STRONGER);
    expect(serialised).not.toContain("$2a$");
    expect(serialised).not.toContain("$2b$");
  });

  it("refuses a wrong current password, a weak new password, and reuse of the current one", async () => {
    const tenant = await createTenant();
    const { user } = await makeUser(tenant.id, { password: STRONG });
    const { session } = await signIn(tenant.id, user.id);

    await expect(changeOwnPassword({ session, currentPassword: "not-the-password", newPassword: STRONGER })).rejects.toBeInstanceOf(InvalidCurrentPasswordError);
    await expect(changeOwnPassword({ session, currentPassword: STRONG, newPassword: "short1A" })).rejects.toBeInstanceOf(PasswordPolicyError);
    await expect(changeOwnPassword({ session, currentPassword: STRONG, newPassword: "alllowercase9" })).rejects.toBeInstanceOf(PasswordPolicyError);
    await expect(changeOwnPassword({ session, currentPassword: STRONG, newPassword: STRONG })).rejects.toBeInstanceOf(SameAsCurrentPasswordError);

    const row = await prisma.user.findUniqueOrThrow({ where: { id: user.id }, omit: { passwordHash: false } });
    expect(await verifyPassword(STRONG, row.passwordHash!)).toBe(true);
  });

  it("signs out every other device but keeps the session that made the change", async () => {
    const tenant = await createTenant();
    const { user } = await makeUser(tenant.id, { password: STRONG });
    const other = await signIn(tenant.id, user.id);
    const current = await signIn(tenant.id, user.id);

    const result = await changeOwnPassword({ session: current.session, currentPassword: STRONG, newPassword: STRONGER });
    expect(result.otherSessionsRevoked).toBe(1);
    // ATTACK 2: replaying the other device's token must fail.
    expect(await getSessionFromToken(other.token)).toBeNull();
    expect(await getSessionFromToken(current.token)).not.toBeNull();
  });

  it("refuses a suspended account and an account with no password yet", async () => {
    const tenant = await createTenant();
    const suspended = await makeUser(tenant.id, { password: STRONG, status: "SUSPENDED" });
    // ATTACK 5: a disabled account cannot rotate its credential.
    await expect(changeOwnPassword({ session: suspended.session, currentPassword: STRONG, newPassword: STRONGER })).rejects.toBeInstanceOf(PasswordAccountNotUsableError);

    const invited = await makeUser(tenant.id, { password: null });
    await expect(changeOwnPassword({ session: invited.session, currentPassword: STRONG, newPassword: STRONGER })).rejects.toBeInstanceOf(NoPasswordSetError);
  });

  it("refuses a forged user id from another tenant", async () => {
    const tenantA = await createTenant();
    const tenantB = await createTenant();
    const victim = await makeUser(tenantB.id, { password: STRONG });
    const attacker = await makeUser(tenantA.id, { password: STRONG });
    // ATTACK 9: a session claiming tenant A but carrying tenant B's user id resolves to nothing.
    const forged: AuthenticatedSession = { ...attacker.session, userId: victim.user.id };
    await expect(changeOwnPassword({ session: forged, currentPassword: STRONG, newPassword: STRONGER })).rejects.toBeInstanceOf(PasswordUserNotFoundError);
    const row = await prisma.user.findUniqueOrThrow({ where: { id: victim.user.id }, omit: { passwordHash: false } });
    expect(await verifyPassword(STRONG, row.passwordHash!)).toBe(true);
  });
});

describe("administrator reset", () => {
  it("issues a one-time credential, forces a change, and signs the target out everywhere", async () => {
    const tenant = await createTenant();
    const admin = await makeUser(tenant.id, { permissions: [["user", "CONFIGURE"]] });
    const target = await makeUser(tenant.id, { password: STRONG });
    const targetSession = await signIn(tenant.id, target.user.id);

    const { temporaryPassword } = await adminResetUserPassword({ session: admin.session, targetUserId: target.user.id, reason: "Lost device" });
    expect(temporaryPassword).toHaveLength(20);

    const row = await prisma.user.findUniqueOrThrow({ where: { id: target.user.id }, omit: { passwordHash: false } });
    expect(row.mustChangePassword).toBe(true);
    expect(await verifyPassword(temporaryPassword, row.passwordHash!)).toBe(true);
    expect(await verifyPassword(STRONG, row.passwordHash!)).toBe(false);
    // ATTACK 2: the target's existing session is dead.
    expect(await getSessionFromToken(targetSession.token)).toBeNull();

    const audit = await prisma.auditLog.findFirstOrThrow({ where: { tenantId: tenant.id, action: "password.admin_reset", entityId: target.user.id } });
    expect(audit.reason).toBe("Lost device");
    expect(JSON.stringify(audit)).not.toContain(temporaryPassword);
  });

  it("requires user:CONFIGURE and refuses a cross-tenant target", async () => {
    const tenantA = await createTenant();
    const tenantB = await createTenant();
    const admin = await makeUser(tenantA.id, { permissions: [["user", "CONFIGURE"]] });
    const lowPrivilege = await makeUser(tenantA.id, { permissions: [["user", "VIEW"]] });
    const sameTenantTarget = await makeUser(tenantA.id, { password: STRONG });
    const foreignTarget = await makeUser(tenantB.id, { password: STRONG });

    // ATTACK 4: a user without the permission cannot reset anyone.
    await expect(adminResetUserPassword({ session: lowPrivilege.session, targetUserId: sameTenantTarget.user.id, reason: "x" })).rejects.toBeInstanceOf(ForbiddenError);
    // ATTACK 3: cross-tenant reset is simply not found.
    await expect(adminResetUserPassword({ session: admin.session, targetUserId: foreignTarget.user.id, reason: "x" })).rejects.toBeInstanceOf(PasswordUserNotFoundError);
    await expect(adminResetUserPassword({ session: admin.session, targetUserId: sameTenantTarget.user.id, reason: "   " })).rejects.toBeInstanceOf(PasswordPolicyError);

    const untouched = await prisma.user.findUniqueOrThrow({ where: { id: foreignTarget.user.id }, omit: { passwordHash: false } });
    expect(await verifyPassword(STRONG, untouched.passwordHash!)).toBe(true);
    expect(untouched.mustChangePassword).toBe(false);
  });

  it("refuses to hand a working credential to a suspended account", async () => {
    const tenant = await createTenant();
    const admin = await makeUser(tenant.id, { permissions: [["user", "CONFIGURE"]] });
    const suspended = await makeUser(tenant.id, { password: STRONG, status: "SUSPENDED" });
    await expect(adminResetUserPassword({ session: admin.session, targetUserId: suspended.user.id, reason: "x" })).rejects.toBeInstanceOf(PasswordAccountNotUsableError);
  });

  it("a reset temporary password stops working once the user sets their own", async () => {
    const tenant = await createTenant();
    const admin = await makeUser(tenant.id, { permissions: [["user", "CONFIGURE"]] });
    const target = await makeUser(tenant.id, { password: STRONG });

    const { temporaryPassword } = await adminResetUserPassword({ session: admin.session, targetUserId: target.user.id, reason: "Lost device" });
    const afterReset = await signIn(tenant.id, target.user.id);
    expect(afterReset.session.mustChangePassword).toBe(true);

    await changeOwnPassword({ session: afterReset.session, currentPassword: temporaryPassword, newPassword: STRONGER });
    const row = await prisma.user.findUniqueOrThrow({ where: { id: target.user.id }, omit: { passwordHash: false } });
    // ATTACK 8: replaying the temporary credential after the change must fail.
    expect(await verifyPassword(temporaryPassword, row.passwordHash!)).toBe(false);
    expect(await verifyPassword(STRONGER, row.passwordHash!)).toBe(true);
    expect(row.mustChangePassword).toBe(false);
  });
});

describe("concurrency (R-24)", () => {
  it("two concurrent changes from the same starting credential leave exactly one winner", async () => {
    const tenant = await createTenant();
    const { user } = await makeUser(tenant.id, { password: STRONG });
    const a = await signIn(tenant.id, user.id);
    const b = await signIn(tenant.id, user.id);

    const results = await Promise.allSettled([
      changeOwnPassword({ session: a.session, currentPassword: STRONG, newPassword: STRONGER }),
      changeOwnPassword({ session: b.session, currentPassword: STRONG, newPassword: "Third-Choice-3" }),
    ]);
    // ATTACK 6: one succeeds; the loser is told the credential moved, never silently applied.
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const loser = results.find((r): r is PromiseRejectedResult => r.status === "rejected");
    expect(loser?.reason).toBeInstanceOf(PasswordChangeConflictError);

    const row = await prisma.user.findUniqueOrThrow({ where: { id: user.id }, omit: { passwordHash: false } });
    const matches = await Promise.all([STRONGER, "Third-Choice-3"].map((candidate) => verifyPassword(candidate, row.passwordHash!)));
    expect(matches.filter(Boolean)).toHaveLength(1);
    expect(await verifyPassword(STRONG, row.passwordHash!)).toBe(false);
  });

  it("two concurrent administrator resets leave exactly one usable credential", async () => {
    const tenant = await createTenant();
    const admin = await makeUser(tenant.id, { permissions: [["user", "CONFIGURE"]] });
    const target = await makeUser(tenant.id, { password: STRONG });

    const results = await Promise.allSettled([
      adminResetUserPassword({ session: admin.session, targetUserId: target.user.id, reason: "one" }),
      adminResetUserPassword({ session: admin.session, targetUserId: target.user.id, reason: "two" }),
    ]);
    // ATTACK 7: the losing reset must not leave a second credential that also works.
    const winners = results.filter((r): r is PromiseFulfilledResult<{ temporaryPassword: string; sessionsRevoked: boolean }> => r.status === "fulfilled");
    expect(winners).toHaveLength(1);
    const row = await prisma.user.findUniqueOrThrow({ where: { id: target.user.id }, omit: { passwordHash: false } });
    expect(await verifyPassword(winners[0].value.temporaryPassword, row.passwordHash!)).toBe(true);
    expect(row.mustChangePassword).toBe(true);
  });

  it("a session created before a reset cannot survive it", async () => {
    const tenant = await createTenant();
    const admin = await makeUser(tenant.id, { permissions: [["user", "CONFIGURE"]] });
    const target = await makeUser(tenant.id, { password: STRONG });
    const before = await signIn(tenant.id, target.user.id);

    await adminResetUserPassword({ session: admin.session, targetUserId: target.user.id, reason: "compromised" });
    expect(await getSessionFromToken(before.token)).toBeNull();
  });
});
