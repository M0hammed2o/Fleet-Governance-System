import { requireApiPermission, apiErrorResponse } from "@/lib/auth/api-guard";
import { exportAuditTrailRows } from "@/lib/repositories/audit-trail-repository";
import { parseAuditFilters } from "@/lib/audit/audit-filters";
import { recordAudit } from "@/lib/audit/record-audit";

const cell = (value: unknown) => {
  const text = value == null ? "" : typeof value === "string" ? value : JSON.stringify(value);
  // Leading = + - @ would be evaluated as a formula by spreadsheet apps.
  const safe = /^[=+\-@]/.test(text) ? `'${text}` : text;
  return `"${safe.replace(/"/g, '""')}"`;
};

export async function GET(request: Request) {
  try {
    const session = await requireApiPermission("auditLog", "EXPORT");
    const params = new URL(request.url).searchParams;
    const filters = parseAuditFilters((key) => params.get(key));
    const rows = await exportAuditTrailRows(session.tenantId, filters);
    await recordAudit({
      tenantId: session.tenantId,
      userId: session.userId,
      action: "auditLog.exported",
      entityType: "AuditLog",
      entityId: "export",
      afterValue: { rows: rows.length, filters: { ...filters, from: filters.from?.toISOString(), to: filters.to?.toISOString() } },
    });
    const header = ["Timestamp (UTC)", "User", "Action", "Entity type", "Entity id", "Reason", "Before", "After"];
    const lines = [header.map(cell).join(",")].concat(
      rows.map((r) => [r.timestamp.toISOString(), r.user?.name ?? "System", r.action, r.entityType, r.entityId, r.reason, r.beforeValue, r.afterValue].map(cell).join(",")),
    );
    return new Response(lines.join("\r\n"), {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="audit-trail-${new Date().toISOString().slice(0, 10)}.csv"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (err) {
    return apiErrorResponse(err);
  }
}
