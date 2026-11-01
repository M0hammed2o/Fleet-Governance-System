import type { AuditTrailFilters } from "@/lib/repositories/audit-trail-repository";

/** Parses ?q=&entityType=&from=YYYY-MM-DD&to=YYYY-MM-DD&page= into repository filters. */
export function parseAuditFilters(get: (key: string) => string | null | undefined): AuditTrailFilters {
  const date = (value: string | null | undefined, endOfDay: boolean) => {
    if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return undefined;
    const d = new Date(`${value}T${endOfDay ? "23:59:59.999" : "00:00:00.000"}+02:00`);
    return Number.isNaN(d.getTime()) ? undefined : d;
  };
  return {
    q: get("q")?.slice(0, 200) || undefined,
    entityType: get("entityType")?.slice(0, 100) || undefined,
    from: date(get("from"), false),
    to: date(get("to"), true),
    page: Number(get("page")) || 1,
  };
}
