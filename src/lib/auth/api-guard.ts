import "server-only";
import { NextResponse } from "next/server";
import { getSession, type AuthenticatedSession } from "@/lib/auth/session";
import { hasPermission, ForbiddenError } from "@/lib/auth/authorize";
import type { PermissionResource, PermissionAction } from "@/lib/auth/permissions";
import { logger } from "@/lib/observability/logger";
import { gateDutyApprovalError } from "@/lib/auth/gate-duty";

/**
 * R-24: an account holding a temporary credential may authenticate, but may not do anything else
 * until the password is changed. Routes that are part of completing that flow (change password,
 * logout) use requireApiSessionAllowingPasswordChange() instead.
 */
export const PASSWORD_CHANGE_REQUIRED_MESSAGE =
  "Your temporary password must be changed before you can continue.";

export class PasswordChangeRequiredError extends Error {
  constructor() {
    super(PASSWORD_CHANGE_REQUIRED_MESSAGE);
    this.name = "PasswordChangeRequiredError";
  }
}

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

/** Route-handler entry point: 401s if unauthenticated, 403s if the permission is missing. */
export async function requireApiPermission(
  resource: PermissionResource,
  action: PermissionAction,
): Promise<AuthenticatedSession> {
  const session = await getSession();
  if (!session) throw new ApiError(401, "Not authenticated");
  if (session.mustChangePassword) throw new PasswordChangeRequiredError();
  const allowed = await hasPermission(session, resource, action);
  if (!allowed) throw new ApiError(403, "Forbidden");
  if (resource === "gateEvent" && action !== "VIEW") {
    const dutyError = await gateDutyApprovalError(session);
    if (dutyError) throw new ApiError(403, dutyError);
  }
  return session;
}

/** Same as requireApiPermission but only checks authentication, no permission. */
export async function requireApiSession(): Promise<AuthenticatedSession> {
  const session = await getSession();
  if (!session) throw new ApiError(401, "Not authenticated");
  if (session.mustChangePassword) throw new PasswordChangeRequiredError();
  return session;
}

/**
 * Authentication only, WITHOUT the R-24 forced-change block — for the two routes that exist to
 * complete that flow (change password, logout). Never use this for anything that reads or writes
 * tenant data.
 */
export async function requireApiSessionAllowingPasswordChange(): Promise<AuthenticatedSession> {
  const session = await getSession();
  if (!session) throw new ApiError(401, "Not authenticated");
  return session;
}

/**
 * Converts a thrown ApiError, or a ForbiddenError raised deep inside a
 * repository function's own requirePermission() call (e.g.
 * platform-tenant-repository.ts), into a JSON response. Catch-all for route
 * handlers — every route's try/catch should end with `return apiErrorResponse(err)`.
 */
export function apiErrorResponse(err: unknown): NextResponse {
  if (err instanceof PasswordChangeRequiredError) {
    return NextResponse.json({ error: err.message, code: "PASSWORD_CHANGE_REQUIRED" }, { status: 403 });
  }
  if (err instanceof ApiError) {
    return NextResponse.json({ error: err.message }, { status: err.status });
  }
  if (err instanceof ForbiddenError) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  logger.error("api.unhandled_error", { error: err });
  return NextResponse.json({ error: "Internal server error" }, { status: 500 });
}
