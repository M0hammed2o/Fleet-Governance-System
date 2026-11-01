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

function whereFor(tenantId: string, f: AuditTrailFilters): Prisma.AuditLogWhereInput {
  const q = f.q?.trim();
  return tenantWhere(tenantId, {
    ...(f.entityType ? { entityType: f.entityType } : {}),
    ...(f.from || f.to ? { timestamp: { ...(f.from ? { gte: f.from } : {}), ...(f.to ? { lte: f.to } : {}) } } : {}),
    ...(q
      ? {
          OR: [
            { action: { contains: q, mode: "insensitive" as const } },
            { entityId: { contains: q } },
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
  const where = whereFor(tenantId, filters);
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
    where: whereFor(tenantId, filters),
    orderBy: { timestamp: "desc" },
    take: limit,
    include: { user: { select: { name: true, email: true } } },
  });
}
