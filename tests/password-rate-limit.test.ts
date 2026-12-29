import crypto from "node:crypto";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { prisma } from "@/lib/db/prisma";
import { hashPassword, verifyPassword } from "@/lib/auth/password";
import type { AuthenticatedSession } from "@/lib/auth/session";
import { authenticationAttemptHashes } from "@/lib/auth/login-rate-limit";
import { createTenant, createRole, createUser } from "./helpers/fixtures";

/**
 * R-24 / brief §40 ATTACK 11: rate-limit abuse.
 *
 * The forced-change screen is reachable by anyone holding a temporary credential, so the change
 * endpoint is an oracle for guessing that credential unless it is throttled. It feeds the SAME
 * limiter as failed logins (15-minute window, 8 failures per identity). This test drives the real
 * route handler against the real database: only `getSession` is replaced, so the api-guard, the
 * repository, the limiter and the audit trail all execute for real.
 */

let currentSession: AuthenticatedSession | null = null;

vi.mock("@/lib/auth/session", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/auth/session")>();
  return { ...actual, getSession: async () => currentSession };
});

const { POST } = await import("@/app/api/auth/change-password/route");

const CURRENT = "Correct-Horse-9";
const REPLACEMENT = "Battery-Staple-7";
// The identifier limit is 8 failures; the IP limit is 30. Each test uses its own IP so that a
// shared IP bucket can never be what trips (or masks) the identifier limit.
const IDENTIFIER_FAILURE_LIMIT = 8;

async function makeUser(opts: { mustChange?: boolean } = {}) {
  const tenant = await createTenant();
  const role = await createRole(tenant.id, `Role ${crypto.randomUUID().slice(0, 8)}`);
  const email = `${crypto.randomUUID()}@example.test`;
  const user = await createUser({ tenantId: tenant.id, roleId: role.id, email });
  const updated = await prisma.user.update({
    where: { id: user.id },
    data: { passwordHash: await hashPassword(CURRENT), mustChangePassword: opts.mustChange ?? true },
  });
  const session: AuthenticatedSession = {
    sessionId: "n/a",
    tenantId: tenant.id,
    userId: user.id,
    roleId: role.id,
    roleName: role.name,
    userStatus: "ACTIVE",
    tenantStatus: "ACTIVE",
    mustChangePassword: updated.mustChangePassword,
  };
  return { tenant, user: updated, email, session };
}

function post(body: unknown, ip: string): Promise<Response> {
  return POST(
    new Request("http://localhost/api/auth/change-password", {
      method: "POST",
      headers: { "content-type": "application/json", "x-forwarded-for": ip },
      body: JSON.stringify(body),
    }),
  );
}

beforeEach(() => {
  currentSession = null;
});

describe("password change is rate limited (R-24, ATTACK 11)", () => {
  it("throttles repeated wrong current passwords, and the throttle outlasts a correct guess", async () => {
    const { session, email, tenant } = await makeUser();
    currentSession = session;
    const ip = `198.51.100.${Math.floor(Math.random() * 200) + 1}`;

    for (let attempt = 0; attempt < IDENTIFIER_FAILURE_LIMIT; attempt += 1) {
      const response = await post({ currentPassword: `wrong-${attempt}`, newPassword: REPLACEMENT }, ip);
      expect(response.status).toBe(401);
    }

    // The attacker now supplies the RIGHT current password. It must still be refused: the limiter
    // runs before the credential is checked, so guessing cannot be resumed by getting lucky.
    const limited = await post({ currentPassword: CURRENT, newPassword: REPLACEMENT }, ip);
    expect(limited.status).toBe(429);
    const body = (await limited.json()) as { error: string };
    expect(body.error).toMatch(/too many attempts/i);
    expect(JSON.stringify(body)).not.toContain(CURRENT);

    // The credential really did not move, and the forced-change state still stands.
    const after = await prisma.user.findUniqueOrThrow({ where: { id: session.userId }, omit: { passwordHash: false } });
    expect(await verifyPassword(CURRENT, after.passwordHash!)).toBe(true);
    expect(await verifyPassword(REPLACEMENT, after.passwordHash!)).toBe(false);
    expect(after.mustChangePassword).toBe(true);

    // Failures are recorded against a hash of the identity, never the address or the password.
    const { identifierHash } = authenticationAttemptHashes({ tenantSlug: tenant.slug, email, ip });
    const recorded = await prisma.authenticationAttempt.findMany({ where: { identifierHash } });
    expect(recorded.length).toBeGreaterThanOrEqual(IDENTIFIER_FAILURE_LIMIT);
    expect(recorded.every((row) => row.succeeded === false)).toBe(true);
    expect(JSON.stringify(recorded)).not.toContain(email);
    expect(JSON.stringify(recorded)).not.toContain(CURRENT);
  });

  it("a genuine user below the limit still succeeds, and the success clears the failure budget", async () => {
    const { session, email, tenant } = await makeUser();
    currentSession = session;
    const ip = `198.51.100.${Math.floor(Math.random() * 200) + 1}`;

    for (let attempt = 0; attempt < IDENTIFIER_FAILURE_LIMIT - 1; attempt += 1) {
      const response = await post({ currentPassword: `wrong-${attempt}`, newPassword: REPLACEMENT }, ip);
      expect(response.status).toBe(401);
    }

    const ok = await post({ currentPassword: CURRENT, newPassword: REPLACEMENT }, ip);
    expect(ok.status).toBe(200);

    const after = await prisma.user.findUniqueOrThrow({ where: { id: session.userId }, omit: { passwordHash: false } });
    expect(await verifyPassword(REPLACEMENT, after.passwordHash!)).toBe(true);
    expect(after.mustChangePassword).toBe(false);

    const { identifierHash } = authenticationAttemptHashes({ tenantSlug: tenant.slug, email, ip });
    const failures = await prisma.authenticationAttempt.count({ where: { identifierHash, succeeded: false } });
    expect(failures).toBe(0);
  });
});
