import { NextResponse } from "next/server";
import { requireApiSession, apiErrorResponse, ApiError } from "@/lib/auth/api-guard";
import { adminResetPasswordSchema } from "@/lib/validation/auth";
import {
  adminResetUserPassword,
  PasswordPolicyError,
  PasswordChangeConflictError,
  PasswordUserNotFoundError,
  PasswordAccountNotUsableError,
} from "@/lib/repositories/password-repository";

/**
 * Administrator reset (`user:CONFIGURE`, own tenant only). Returns the temporary credential exactly
 * once, for out-of-band handover: no email or WhatsApp provider is connected, and the value is
 * never logged or audited.
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await requireApiSession();
    const { id } = await params;
    const body = await request.json().catch(() => null);
    const parsed = adminResetPasswordSchema.safeParse(body);
    if (!parsed.success) throw new ApiError(400, parsed.error.issues[0]?.message ?? "Invalid input");

    const result = await adminResetUserPassword({ session, targetUserId: id, reason: parsed.data.reason });
    return NextResponse.json(
      {
        temporaryPassword: result.temporaryPassword,
        mustChangePassword: true,
        sessionsRevoked: result.sessionsRevoked,
        handover:
          "Give this temporary password to the user in person or over a channel you trust. They must set their own password at next sign-in.",
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (err) {
    if (err instanceof PasswordUserNotFoundError) return apiErrorResponse(new ApiError(404, err.message));
    if (err instanceof PasswordAccountNotUsableError) return apiErrorResponse(new ApiError(409, err.message));
    if (err instanceof PasswordPolicyError) return apiErrorResponse(new ApiError(400, err.message));
    if (err instanceof PasswordChangeConflictError) return apiErrorResponse(new ApiError(409, err.message));
    return apiErrorResponse(err);
  }
}
