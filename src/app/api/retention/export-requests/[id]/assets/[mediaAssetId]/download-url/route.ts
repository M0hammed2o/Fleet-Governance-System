import { NextResponse } from "next/server";
import { requireApiPermission, apiErrorResponse, ApiError } from "@/lib/auth/api-guard";
import {
  mintExportDownloadUrl,
  ExportRequestNotFoundError,
  ExportRequestNotAvailableError,
  ExportAssetNotAvailableError,
} from "@/lib/repositories/retention-repository";

/**
 * Mints a fresh short-lived download link for one file of an export (F1). The export stays
 * available for its whole window; each link is minted on demand, re-authorised and audited.
 */
export async function POST(_request: Request, { params }: { params: Promise<{ id: string; mediaAssetId: string }> }) {
  try {
    const session = await requireApiPermission("retention", "EXPORT");
    const { id, mediaAssetId } = await params;
    const link = await mintExportDownloadUrl(session, id, mediaAssetId);
    return NextResponse.json(link, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    if (err instanceof ExportRequestNotFoundError || err instanceof ExportAssetNotAvailableError) return apiErrorResponse(new ApiError(404, err.message));
    if (err instanceof ExportRequestNotAvailableError) return apiErrorResponse(new ApiError(410, err.message));
    return apiErrorResponse(err);
  }
}
