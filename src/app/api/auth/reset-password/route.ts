import { NextResponse } from "next/server";
import { apiErrorResponse, ApiError } from "@/lib/auth/api-guard";
import { resetPasswordSchema } from "@/lib/validation/auth";
import {
  completePasswordReset,
  PasswordResetTokenInvalidError,
  PasswordResetPolicyError,
} from "@/lib/repositories/password-reset-repository";
import { checkLoginRateLimit, normaliseClientIp, recordAuthenticationAttempt } from "@/lib/auth/login-rate-limit";
import { logger } from "@/lib/observability/logger";

/**
 * Redeems a reset link. Rate limited on the same counter as failed logins so a token cannot be
 * guessed by volume, and every invalid-token reason returns the same message: expired, already
 * used, superseded and never-existed are indistinguishable from outside.
 *
 * The token itself is never logged — not on success, not on failure, not in an error.
 */
export async function POST(request: Request) {
  try {
    const body = await request.json().catch(() => null);
    const parsed = resetPasswordSchema.safeParse(body);
    if (!parsed.success) throw new ApiError(400, parsed.error.issues[0]?.message ?? "Invalid input");

    const ip = normaliseClientIp(request.headers.get("x-forwarded-for"));
    // Keyed on the tenant and the IP, not on an email — the redeemer has not told us who they
    // are, and the token is the only claim they hold.
    const rateKey = { tenantSlug: parsed.data.tenantSlug, email: `reset-token:${parsed.data.tenantSlug}`, ip };
    const rateLimit = await checkLoginRateLimit(rateKey);
    if (rateLimit.limited) {
      logger.warn("security.password_reset_redeem_rate_limited", {
        identifierHash: rateLimit.identifierHash,
        ipHash: rateLimit.ipHash,
      });
      return NextResponse.json({ error: "Too many attempts. Try again later." }, { status: 429 });
    }

    try {
      const result = await completePasswordReset({
        tenantSlug: parsed.data.tenantSlug,
        rawToken: parsed.data.token,
        newPassword: parsed.data.newPassword,
        ip,
      });
      await recordAuthenticationAttempt({ ...rateKey, succeeded: true });
      logger.info("auth.password_reset_completed", { tenantId: result.tenantId });
      return NextResponse.json({
        ok: true,
        // The user must sign in again: the reset deliberately ended every session, including
        // any the attacker held.
        signInRequired: true,
      });
    } catch (err) {
      if (err instanceof PasswordResetTokenInvalidError) {
        await recordAuthenticationAttempt({ ...rateKey, succeeded: false });
      }
      throw err;
    }
  } catch (err) {
    if (err instanceof PasswordResetTokenInvalidError) return apiErrorResponse(new ApiError(400, err.message));
    if (err instanceof PasswordResetPolicyError) return apiErrorResponse(new ApiError(400, err.message));
    return apiErrorResponse(err);
  }
}
