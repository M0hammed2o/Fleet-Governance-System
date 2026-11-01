import { NextResponse } from "next/server";
import { requireApiPermission, apiErrorResponse } from "@/lib/auth/api-guard";
import { getFleetTrends } from "@/lib/repositories/fleet-trends-repository";
import { recordAudit } from "@/lib/audit/record-audit";

/** Twelve-month trends for the dashboard; ?format=csv returns the monthly management report. */
export async function GET(request: Request) {
  try {
    const session = await requireApiPermission("vehicle", "VIEW");
    const trends = await getFleetTrends(session.tenantId);
    if (new URL(request.url).searchParams.get("format") !== "csv") return NextResponse.json(trends);
    await recordAudit({ tenantId: session.tenantId, userId: session.userId, action: "fleetReport.monthlyExported", entityType: "Tenant", entityId: session.tenantId });
    const rows = [["Month", "Completed trips", "Kilometres (gate odometer)", "Utilisation %", "Workshop downtime (days)", "Exceptions raised"], ...trends.months.map((m) => [m.month, m.trips, m.km, m.utilisation, m.downtimeDays, m.exceptions])];
    const notes = Object.entries(trends.definitions).map(([k, v]) => [`# ${k}: ${v}`]);
    const csv = [...rows, [], ...notes].map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(",")).join("\r\n");
    return new Response(csv, { headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="monthly-fleet-report-${new Date().toISOString().slice(0, 7)}.csv"`, "Cache-Control": "no-store" } });
  } catch (err) {
    return apiErrorResponse(err);
  }
}
