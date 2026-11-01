import { NextResponse } from "next/server";
import { requireApiPermission, apiErrorResponse, ApiError } from "@/lib/auth/api-guard";
import { getTripTrack } from "@/lib/repositories/fleet-map-experience-repository";

export async function GET(request: Request) {
  try {
    const session = await requireApiPermission("telematics", "VIEW");
    const movementId = new URL(request.url).searchParams.get("movementId");
    if (!movementId) throw new ApiError(400, "movementId is required");
    const track = await getTripTrack(session.tenantId, movementId);
    if (!track) throw new ApiError(404, "Trip not found");
    return NextResponse.json(track);
  } catch (err) {
    return apiErrorResponse(err);
  }
}
