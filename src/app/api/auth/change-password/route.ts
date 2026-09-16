import { NextResponse } from "next/server";
import { requireApiSessionAllowingPasswordChange, apiErrorResponse, ApiError } from "@/lib/auth/api-guard";
import { changePasswordSchema } from "@/lib/validation/auth";
import {
  changeOwnPassword,
  InvalidCurrentPasswordError,
  PasswordPolicyError,
  SameAsCurrentPasswordError,
  PasswordChangeConflictError,
  PasswordUserNotFoundError,
  PasswordAccountNotUsableError,
  NoPasswordSetError,
} from "@/lib/repositories/password-repository";
import { checkLoginRateLimit, normaliseClientIp, recordAuthenticationAttempt } from "@/lib/auth/login-rate-limit";
import { prisma } from "@/lib/db/prisma";
import { logger } from "@/lib/observability/logger";

/**
 * Authenticated password change, and the only way out of the R-24 forced-change state. It uses the
 * session guard that lets a temporary credential through; every other route refuses that session.
 * Wrong-current-password attempts feed the same rate limiter as failed logins.
 */
export async function POST(request: Request) {
  try {
    const session = await requireApiSessionAllowingPasswordChange();
    const body = await request.json().catch(() => null);
    const parsed = changePasswordSchema.safeParse(body);
    if (!parsed.success) throw new ApiError(400, parsed.error.issues[0]?.message ?? "Invalid input");

    const ip = normaliseClientIp(request.headers.get("x-forwarded-for"));
    const identity = await prisma.user.findFirst({
      where: { id: session.userId, tenantId: session.tenantId },
      select: { email: true, tenant: { select: { slug: true } } },
    });
    if (!identity) throw new ApiError(401, "Not authenticated");
    const rateKey = { tenantSlug: identity.tenant.slug, email: identity.email, ip };

    const rateLimit = await checkLoginRateLimit(rateKey);
    if (rateLimit.limited) {
      logger.warn("security.password_change_rate_limited", { identifierHash: rateLimit.identifierHash, ipHash: rateLimit.ipHash });
      return NextResponse.json({ error: "Too many attempts. Try again later." }, { status: 429 });
    }

    try {
      const result = await changeOwnPassword({
        session,
        currentPassword: parsed.data.currentPassword,
        newPassword: parsed.data.newPassword,
        ip,
      });
      await recordAuthenticationAttempt({ ...rateKey, succeeded: true });
      return NextResponse.json({ ok: true, otherSessionsRevoked: result.otherSessionsRevoked });
    } catch (err) {
      if (err instanceof InvalidCurrentPasswordError) {
        await recordAuthenticationAttempt({ ...rateKey, succeeded: false });
        logger.warn("security.password_change_failed", { identifierHash: rateLimit.identifierHash, ipHash: rateLimit.ipHash });
      }
      throw err;
    }
  } catch (err) {
    if (err instanceof InvalidCurrentPasswordError) return apiErrorResponse(new ApiError(401, err.message));
    if (err instanceof PasswordPolicyError || err instanceof SameAsCurrentPasswordError || err instanceof NoPasswordSetError) {
      return apiErrorResponse(new ApiError(400, err.message));
    }
    if (err instanceof PasswordChangeConflictError) return apiErrorResponse(new ApiError(409, err.message));
    if (err instanceof PasswordUserNotFoundError || err instanceof PasswordAccountNotUsableError) {
      return apiErrorResponse(new ApiError(403, err.message));
    }
    return apiErrorResponse(err);
  }
}
