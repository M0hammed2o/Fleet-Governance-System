import { describe, it, expect, vi, beforeEach } from "vitest";
import type { AuthenticatedSession } from "@/lib/auth/session";

const getSession = vi.fn<() => Promise<AuthenticatedSession | null>>();
const hasPermission = vi.fn<() => Promise<boolean>>();

vi.mock("@/lib/auth/session", () => ({ getSession }));
vi.mock("@/lib/auth/authorize", () => ({
  hasPermission,
  ForbiddenError: class ForbiddenError extends Error {},
}));
vi.mock("@/lib/auth/gate-duty", () => ({ gateDutyApprovalError: async () => null }));

const {
  requireApiPermission,
  requireApiSession,
  requireApiSessionAllowingPasswordChange,
  apiErrorResponse,
  PasswordChangeRequiredError,
} = await import("@/lib/auth/api-guard");

const temporaryCredentialSession: AuthenticatedSession = {
  sessionId: "s1",
  tenantId: "t1",
  userId: "u1",
  roleId: "r1",
  roleName: "Company Administrator",
  userStatus: "ACTIVE",
  tenantStatus: "ACTIVE",
  mustChangePassword: true,
};

beforeEach(() => {
  getSession.mockReset();
  hasPermission.mockReset();
  hasPermission.mockResolvedValue(true);
});

describe("R-24 forced change blocks normal API access", () => {
  it("refuses a permission-guarded route while a temporary credential is in force", async () => {
    getSession.mockResolvedValue(temporaryCredentialSession);
    // ATTACK 12: a full-permission session must still not reach a normal protected route.
    await expect(requireApiPermission("vehicle", "VIEW")).rejects.toBeInstanceOf(PasswordChangeRequiredError);
    await expect(requireApiSession()).rejects.toBeInstanceOf(PasswordChangeRequiredError);
  });

  it("lets the same session through the change-password guard only", async () => {
    getSession.mockResolvedValue(temporaryCredentialSession);
    await expect(requireApiSessionAllowingPasswordChange()).resolves.toMatchObject({ userId: "u1", mustChangePassword: true });
  });

  it("allows normal access once the flag is cleared, and still refuses an unauthenticated caller", async () => {
    getSession.mockResolvedValue({ ...temporaryCredentialSession, mustChangePassword: false });
    await expect(requireApiSession()).resolves.toMatchObject({ userId: "u1" });
    await expect(requireApiPermission("vehicle", "VIEW")).resolves.toMatchObject({ userId: "u1" });

    getSession.mockResolvedValue(null);
    await expect(requireApiSession()).rejects.toMatchObject({ status: 401 });
    await expect(requireApiSessionAllowingPasswordChange()).rejects.toMatchObject({ status: 401 });
  });

  it("a session with the flag absent is treated as not requiring a change", async () => {
    const { mustChangePassword: _omitted, ...withoutFlag } = temporaryCredentialSession;
    void _omitted;
    getSession.mockResolvedValue(withoutFlag);
    await expect(requireApiSession()).resolves.toMatchObject({ userId: "u1" });
  });

  it("answers with 403 and a machine-readable code, without leaking internals", async () => {
    const response = apiErrorResponse(new PasswordChangeRequiredError());
    expect(response.status).toBe(403);
    const body = (await response.json()) as { error: string; code: string };
    expect(body.code).toBe("PASSWORD_CHANGE_REQUIRED");
    expect(body.error).toContain("temporary password");
    expect(JSON.stringify(body)).not.toContain("hash");
  });
});
