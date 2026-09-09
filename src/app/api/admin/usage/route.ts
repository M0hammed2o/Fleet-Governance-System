import { NextResponse } from "next/server";
import { requireApiPermission, apiErrorResponse } from "@/lib/auth/api-guard";
import { getTenantUsageSummary } from "@/lib/repositories/usage-summary-repository";

export async function GET() {
  try {
    const session = await requireApiPermission("tenantBilling", "VIEW");
    const usage = await getTenantUsageSummary(session.tenantId);
    return NextResponse.json({ usage });
  } catch (err) {
    return apiErrorResponse(err);
  }
}
