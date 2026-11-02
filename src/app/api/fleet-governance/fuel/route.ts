import { NextResponse } from "next/server";
import { requireApiPermission, apiErrorResponse } from "@/lib/auth/api-guard";
import { hasPermission } from "@/lib/auth/authorize";
import { getFleetFuelEstimate } from "@/lib/repositories/fleet-fuel-estimate-repository";

/**
 * Estimated / simulated fuel overview (demonstration tenant only; `{ fuel: null }` otherwise).
 * Rand amounts are included only for roles holding invoice:VIEW (administrator, accountant,
 * auditor, executive); everyone else with vehicle:VIEW gets litres and consumption only.
 */
export async function GET() {
  try {
    const session = await requireApiPermission("vehicle", "VIEW");
    const includeCost = await hasPermission(session, "invoice", "VIEW");
    return NextResponse.json({ fuel: await getFleetFuelEstimate(session.tenantId, { includeCost }) });
  } catch (err) {
    return apiErrorResponse(err);
  }
}
