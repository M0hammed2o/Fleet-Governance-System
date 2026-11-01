import { NextResponse } from "next/server";
import { requireApiPermission, apiErrorResponse, ApiError } from "@/lib/auth/api-guard";
import { getVehicleTripHistory } from "@/lib/repositories/fleet-map-experience-repository";

export async function GET(request: Request) {
  try {
    const session = await requireApiPermission("telematics", "VIEW");
    const url = new URL(request.url);
    const vehicleId = url.searchParams.get("vehicleId");
    if (!vehicleId) throw new ApiError(400, "vehicleId is required");
    const to = url.searchParams.get("to") ? new Date(`${url.searchParams.get("to")}T23:59:59+02:00`) : new Date();
    const from = url.searchParams.get("from") ? new Date(`${url.searchParams.get("from")}T00:00:00+02:00`) : new Date(to.getTime() - 14 * 86_400_000);
    if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime()) || from > to) throw new ApiError(400, "Invalid date range");
    if (to.getTime() - from.getTime() > 400 * 86_400_000) throw new ApiError(400, "Date range is limited to 400 days");
    const trips = await getVehicleTripHistory(session.tenantId, vehicleId, from, to);
    if (!trips) throw new ApiError(404, "Vehicle not found");
    return NextResponse.json({ trips });
  } catch (err) {
    return apiErrorResponse(err);
  }
}
