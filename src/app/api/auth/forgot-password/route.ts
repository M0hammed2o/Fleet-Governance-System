import { NextResponse } from "next/server";
import { apiErrorResponse, ApiError } from "@/lib/auth/api-guard";
import { forgotPasswordSchema } from "@/lib/validation/auth";
import { requestPasswordReset } from "@/lib/repositories/password-reset-repository";
import { checkLoginRateLimit, normaliseClientIp, recordAuthenticationAttempt } from "@/lib/auth/login-rate-limit";
import { logger } from "@/lib/observability/logger";

/**
 * "I forgot my password". Unauthenticated by necessity, so two rules govern it:
 *
 *  - **One response, always.** Whether the company exists, the address exists, the account is
 *    suspended, or delivery failed, the body and the status code are identical. Anything that
 *    varied would turn this endpoint into an account-discovery tool.
 *  - **Rate limited on the same counter as failed logins**, so it cannot be used to spray an
 *    address list or to flood one inbox. A limited caller still gets the same generic body.
 */
const GENERIC_RESPONSE = {
  ok: true,
  message:
    "If that email address has an account with this company, a reset link is on its way. The link expires in 30 minutes.",
} as const;

export async function POST(request: Request) {
  try {
    const body = await request.json().catch(() => null);
    const parsed = forgotPasswordSchema.safeParse(body);
    // A malformed request is a client error, not an account signal — no account is looked up.
    if (!parsed.success) throw new ApiError(400, parsed.error.issues[0]?.message ?? "Invalid input");

    const ip = normaliseClientIp(request.headers.get("x-forwarded-for"));
    const rateKey = { tenantSlug: parsed.data.tenantSlug, email: parsed.data.email, ip };
    const rateLimit = await checkLoginRateLimit(rateKey);
    if (rateLimit.limited) {
      logger.warn("security.password_reset_rate_limited", {
        identifierHash: rateLimit.identifierHash,
        ipHash: rateLimit.ipHash,
      });
      return NextResponse.json(GENERIC_RESPONSE);
    }

    const origin = new URL(request.url).origin;
    const result = await requestPasswordReset({
      tenantSlug: parsed.data.tenantSlug,
      email: parsed.data.email,
      appOrigin: origin,
      ip,
    });
    // Counts against the rate limiter whether or not the account exists, so the limiter itself
    // cannot be used as an oracle either.
    await recordAuthenticationAttempt({ ...rateKey, succeeded: false });

    // The honest outcome goes to the server log, never to the caller. A no-op delivery provider
    // means nobody was emailed, and an operator needs to see that.
    if (result.userExisted && result.delivery && !result.delivery.delivered) {
      logger.error("auth.password_reset_delivery_failed", {
        provider: result.delivery.provider,
        reason: result.delivery.reason ?? "UNKNOWN",
        identifierHash: rateLimit.identifierHash,
      });
    }

    return NextResponse.json(GENERIC_RESPONSE);
  } catch (err) {
    return apiErrorResponse(err);
  }
}
