import { NextResponse } from "next/server";
import { requireApiSession } from "@/lib/auth/api-guard";
import { analyticsErrorResponse } from "@/lib/analytics/analytics-api-errors";
import { getPilotGovernanceSummary, generatePilotGovernanceSummaryReport } from "@/lib/repositories/pilot-governance-summary-repository";
import { analyticsFiltersFromUrl, analyticsFilterSchema } from "@/lib/validation/analytics";

export async function GET(request: Request) {
  try {
    const session = await requireApiSession();
    return NextResponse.json({ summary: await getPilotGovernanceSummary(session, analyticsFiltersFromUrl(request.url)) });
  } catch (error) {
    return analyticsErrorResponse(error);
  }
}

export async function POST(request: Request) {
  try {
    const session = await requireApiSession();
    const filters = analyticsFilterSchema.parse(await request.json().catch(() => ({})));
    return NextResponse.json({ report: await generatePilotGovernanceSummaryReport(session, filters) }, { status: 201 });
  } catch (error) {
    return analyticsErrorResponse(error);
  }
}
