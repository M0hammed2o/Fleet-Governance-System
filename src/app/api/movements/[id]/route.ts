import { NextResponse } from "next/server";
import { requireApiPermission, apiErrorResponse, ApiError } from "@/lib/auth/api-guard";
import { getMovementInTenant } from "@/lib/repositories/movement-repository";
import { listMediaAssetsForOwner } from "@/lib/repositories/media-asset-repository";
import { hasPermission } from "@/lib/auth/authorize";
import { prisma } from "@/lib/db/prisma";

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await requireApiPermission("movement", "VIEW");
    const { id } = await params;
    const movement = await getMovementInTenant(session.tenantId, id);
    if (!movement) throw new ApiError(404, "Movement not found");

    // Delivery-note/supporting documents (DISPATCH-003) — omitted entirely
    // for a role with no mediaAsset:VIEW at all (e.g. Executive Read-Only
    // Viewer), same evidence-visibility boundary every other media surface
    // in this app already respects.
    let documents: Array<{ id: string; fileName: string; contentType: string; capturedAt: Date; extractionId: string | null; extractionStatus: string | null; documentClass: string | null }> = [];
    if (await hasPermission(session, "mediaAsset", "VIEW")) {
      const assets = await listMediaAssetsForOwner(session.tenantId, "MOVEMENT_DOCUMENT", id);
      const extractions = await prisma.documentExtraction.findMany({
        where: { mediaAssetId: { in: assets.map((a) => a.id) } },
        select: { id: true, mediaAssetId: true, status: true, documentClass: true },
      });
      const byMediaAssetId = new Map(extractions.map((e) => [e.mediaAssetId, e]));
      documents = assets.map((asset) => ({
        id: asset.id,
        fileName: asset.fileName,
        contentType: asset.contentType,
        capturedAt: asset.capturedAt,
        extractionId: byMediaAssetId.get(asset.id)?.id ?? null,
        extractionStatus: byMediaAssetId.get(asset.id)?.status ?? null,
        documentClass: byMediaAssetId.get(asset.id)?.documentClass ?? null,
      }));
    }

    return NextResponse.json({ movement, documents });
  } catch (err) {
    return apiErrorResponse(err);
  }
}
