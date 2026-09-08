import { NextResponse } from "next/server";
import { requireApiPermission, apiErrorResponse } from "@/lib/auth/api-guard";
import { getFleetMapSnapshot } from "@/lib/repositories/fleet-map-repository";

export async function GET() {
  try {
    const session = await requireApiPermission("telematics", "VIEW");
    const vehicles = await getFleetMapSnapshot(session.tenantId);
    return NextResponse.json({ vehicles });
  } catch (err) {
    return apiErrorResponse(err);
  }
}
