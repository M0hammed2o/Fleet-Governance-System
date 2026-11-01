import { NextResponse } from "next/server";
import { requireApiPermission, apiErrorResponse } from "@/lib/auth/api-guard";
import { hasPermission } from "@/lib/auth/authorize";
import { getFleetMapState } from "@/lib/repositories/fleet-map-experience-repository";

export async function GET() {
  try {
    const session = await requireApiPermission("telematics", "VIEW");
    const [state, canViewDrivers, canViewMedia] = await Promise.all([
      getFleetMapState(session.tenantId),
      hasPermission(session, "driver", "VIEW"),
      hasPermission(session, "mediaAsset", "VIEW"),
    ]);
    if (!canViewDrivers) {
      state.drivers = {};
      for (const v of state.vehicles) v.driver = null;
    }
    return NextResponse.json({ ...state, can: { viewDrivers: canViewDrivers, viewMedia: canViewMedia } });
  } catch (err) {
    return apiErrorResponse(err);
  }
}
