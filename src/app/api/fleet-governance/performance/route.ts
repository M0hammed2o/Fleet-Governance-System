import { NextResponse } from "next/server";
import { requireApiPermission, apiErrorResponse } from "@/lib/auth/api-guard";
import { getFleetPerformance } from "@/lib/repositories/fleet-overview-repository";

export async function GET(request: Request) {
  try {
    const session = await requireApiPermission("vehicle", "VIEW");
    const param = new URL(request.url).searchParams.get("range");
    const range = param === "30d" || param === "90d" ? param : "7d";
    return NextResponse.json(await getFleetPerformance(session.tenantId, range));
  } catch (err) {
    return apiErrorResponse(err);
  }
}
