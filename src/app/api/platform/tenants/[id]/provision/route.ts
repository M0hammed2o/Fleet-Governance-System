import { NextResponse } from "next/server";
import { requireApiSession, apiErrorResponse, ApiError } from "@/lib/auth/api-guard";
import {
  provisionTenantDefaultRolesAndFirstAdmin,
  TenantNotFoundError,
  TenantAdminEmailInUseError,
} from "@/lib/repositories/tenant-provisioning-repository";
import { provisionTenantAdminSchema } from "@/lib/validation/auth";

/**
 * Platform-admin-driven tenant bootstrap: creates the tenant's default
 * roles/permissions and its first Company Administrator user, returning a
 * one-time temporary password (no email provider configured yet — same
 * posture as /api/admin/users/invite). Without this, a newly created tenant
 * (POST /api/platform/tenants) has no roles and no way to ever log in.
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await requireApiSession();
    const { id } = await params;
    const body = await request.json().catch(() => null);
    const parsed = provisionTenantAdminSchema.safeParse(body);
    if (!parsed.success) {
      throw new ApiError(400, parsed.error.issues[0]?.message ?? "Invalid input");
    }

    const result = await provisionTenantDefaultRolesAndFirstAdmin(session, id, parsed.data);
    return NextResponse.json({
      adminUserId: result.adminUserId,
      temporaryPassword: result.temporaryPassword,
      rolesCreated: result.rolesCreated,
    });
  } catch (err) {
    if (err instanceof TenantNotFoundError) return apiErrorResponse(new ApiError(404, err.message));
    if (err instanceof TenantAdminEmailInUseError) return apiErrorResponse(new ApiError(409, err.message));
    return apiErrorResponse(err);
  }
}
