import { NextResponse } from "next/server";
import { requireApiPermission, apiErrorResponse, ApiError } from "@/lib/auth/api-guard";
import { revokeExportRequest, ExportRequestNotFoundError } from "@/lib/repositories/retention-repository";

/** Ends an export's availability early; no further download links can be minted for it. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await requireApiPermission("retention", "EXPORT");
    const { id } = await params;
    const body = (await request.json().catch(() => null)) as { reason?: unknown } | null;
    const reason = typeof body?.reason === "string" ? body.reason : "";
    if (!reason.trim()) throw new ApiError(400, "A reason is required to revoke an export.");
    const result = await revokeExportRequest(session, id, reason);
    return NextResponse.json(result);
  } catch (err) {
    if (err instanceof ExportRequestNotFoundError) return apiErrorResponse(new ApiError(404, err.message));
    return apiErrorResponse(err);
  }
}
