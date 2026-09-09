import { NextResponse } from "next/server";
import { requireApiSession, apiErrorResponse } from "@/lib/auth/api-guard";
import { getPlatformUsageVisibility } from "@/lib/repositories/platform-usage-visibility-repository";

/** Platform-admin usage visibility (Phase 10) — every tenant's current-period usage posture. Permission-checked inside the repository (platformTenant:VIEW). */
export async function GET() {
  try {
    const session = await requireApiSession();
    const rows = await getPlatformUsageVisibility(session);
    return NextResponse.json({ rows });
  } catch (err) {
    return apiErrorResponse(err);
  }
}
