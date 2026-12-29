import "server-only";
import { prisma } from "@/lib/db/prisma";
import { tenantWhere } from "@/lib/db/tenant-scope";
import type { Prisma } from "@/generated/prisma/client";

/**
 * Read-only access to the append-only audit_logs table (UPDATE/DELETE are
 * blocked by database triggers). Always scoped to one tenant.
 */
export interface AuditTrailFilters {
  q?: string;
  entityType?: string;
  from?: Date;
  to?: Date;
  page?: number;
  pageSize?: number;
}

/** Entries store record ids, but people search by the trip number they see: resolve it to that trip and its gate events. */
async function recordIdsForTrip(tenantId: string, q: string | undefined): Promise<string[]> {
  if (!q) return [];
  const trip = await prisma.movementAuthorisation.findFirst({
    where: tenantWhere(tenantId, { referenceCode: { equals: q, mode: "insensitive" as const } }),
    select: { id: true, gateEvents: { select: { id: true } } },
  });
  return trip ? [trip.id, ...trip.gateEvents.map((event) => event.id)] : [];
}

async function whereFor(tenantId: string, f: AuditTrailFilters): Promise<Prisma.AuditLogWhereInput> {
  const q = f.q?.trim();
  const tripRecordIds = await recordIdsForTrip(tenantId, q);
  return tenantWhere(tenantId, {
    ...(f.entityType ? { entityType: f.entityType } : {}),
    ...(f.from || f.to ? { timestamp: { ...(f.from ? { gte: f.from } : {}), ...(f.to ? { lte: f.to } : {}) } } : {}),
    ...(q
      ? {
          OR: [
            { action: { contains: q, mode: "insensitive" as const } },
            { entityId: { contains: q } },
            ...(tripRecordIds.length ? [{ entityId: { in: tripRecordIds } }] : []),
            { reason: { contains: q, mode: "insensitive" as const } },
            { user: { name: { contains: q, mode: "insensitive" as const } } },
          ],
        }
      : {}),
  });
}

export async function listAuditTrail(tenantId: string, filters: AuditTrailFilters = {}) {
  const pageSize = Math.min(200, Math.max(1, filters.pageSize ?? 50));
  const page = Math.max(1, filters.page ?? 1);
  const where = await whereFor(tenantId, filters);
  const [items, total, entityTypes] = await Promise.all([
    prisma.auditLog.findMany({
      where,
      orderBy: { timestamp: "desc" },
      skip: (page - 1) * pageSize,
      take: pageSize,
      include: { user: { select: { name: true, email: true } } },
    }),
    prisma.auditLog.count({ where }),
    prisma.auditLog.groupBy({ by: ["entityType"], where: tenantWhere(tenantId), orderBy: { entityType: "asc" } }),
  ]);
  return { items, total, page, pageSize, entityTypes: entityTypes.map((row) => row.entityType) };
}

export async function exportAuditTrailRows(tenantId: string, filters: AuditTrailFilters, limit = 10_000) {
  return prisma.auditLog.findMany({
    where: await whereFor(tenantId, filters),
    orderBy: { timestamp: "desc" },
    take: limit,
    include: { user: { select: { name: true, email: true } } },
  });
}
