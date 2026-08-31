import "server-only";
import crypto from "node:crypto";
import { prisma } from "@/lib/db/prisma";
import { requirePermission } from "@/lib/auth/authorize";
import { recordAudit } from "@/lib/audit/record-audit";
import type { AuthenticatedSession } from "@/lib/auth/session";

/**
 * Explicit Fleet Driver <-> provider driver-reference mapping (Pilot V1
 * Workstream 1D) — same effective-dated/correction/provenance shape as
 * tracker-mapping-repository.ts. Exists so a tracker-vs-gate driver-mismatch
 * finding is only ever raised from a trusted, tenant-authorised mapping,
 * never from fuzzy-comparing an opaque provider string against a driver's
 * name.
 */

export class DriverTrackerMappingConflictError extends Error {
  constructor(message: string) { super(message); this.name = "DriverTrackerMappingConflictError"; }
}

export class DriverTrackerMappingNotFoundError extends Error {
  constructor() { super("Driver tracker mapping not found."); this.name = "DriverTrackerMappingNotFoundError"; }
}

export interface CreateDriverTrackerMappingInput {
  session: AuthenticatedSession;
  driverId: string;
  providerId: string;
  providerDriverReference: string;
  effectiveFrom: Date;
  reason: string;
  correctionOfId?: string;
}

function fingerprint(value: string): string {
  return crypto.createHash("sha256").update(value).digest("hex").slice(0, 16);
}

function isUniqueConflict(error: unknown): boolean {
  return Boolean(error && typeof error === "object" && "code" in error && (error as { code?: string }).code === "P2002");
}

export async function createDriverTrackerMapping(input: CreateDriverTrackerMappingInput) {
  await requirePermission(input.session, "telematics", "CONFIGURE");
  const providerId = input.providerId.trim().toLowerCase();
  const providerDriverReference = input.providerDriverReference.trim();
  if (!providerId || !providerDriverReference) throw new DriverTrackerMappingConflictError("Provider and provider driver reference are required.");

  try {
    return await prisma.$transaction(async (tx) => {
      const driver = await tx.driver.findFirst({ where: { tenantId: input.session.tenantId, id: input.driverId }, select: { id: true } });
      if (!driver) throw new DriverTrackerMappingNotFoundError();
      const actor = await tx.user.findFirst({ where: { tenantId: input.session.tenantId, id: input.session.userId }, select: { id: true } });
      if (!actor) throw new DriverTrackerMappingNotFoundError();

      const [driverConflict, referenceConflict] = await Promise.all([
        tx.driverTrackerMapping.findFirst({ where: { tenantId: input.session.tenantId, driverId: input.driverId, providerId, effectiveTo: null }, select: { id: true } }),
        tx.driverTrackerMapping.findFirst({ where: { tenantId: input.session.tenantId, providerId, providerDriverReference, effectiveTo: null }, select: { id: true, driverId: true } }),
      ]);
      if (driverConflict) throw new DriverTrackerMappingConflictError("This driver already has an active mapping for this provider; end or correct it first.");
      if (referenceConflict) throw new DriverTrackerMappingConflictError("This provider driver reference is already actively mapped to a different driver in this tenant.");

      if (input.correctionOfId) {
        const corrected = await tx.driverTrackerMapping.findFirst({ where: { id: input.correctionOfId, tenantId: input.session.tenantId, effectiveTo: { not: null } }, select: { id: true, driverId: true, effectiveTo: true } });
        if (!corrected) throw new DriverTrackerMappingConflictError("A correction must reference an ended mapping in the same tenant.");
        if (corrected.driverId !== input.driverId) throw new DriverTrackerMappingConflictError("A correction must remain attached to the same driver history.");
        if (input.effectiveFrom < corrected.effectiveTo!) throw new DriverTrackerMappingConflictError("A corrected mapping cannot start before the prior mapping ended.");
      }

      const mapping = await tx.driverTrackerMapping.create({ data: {
        tenantId: input.session.tenantId,
        driverId: input.driverId,
        providerId,
        providerDriverReference,
        effectiveFrom: input.effectiveFrom,
        reason: input.reason.trim(),
        createdByUserId: input.session.userId,
        correctionOfId: input.correctionOfId ?? null,
      } });
      await recordAudit({
        tenantId: input.session.tenantId,
        userId: input.session.userId,
        action: input.correctionOfId ? "driverTrackerMapping.corrected" : "driverTrackerMapping.created",
        entityType: "DriverTrackerMapping",
        entityId: mapping.id,
        afterValue: { driverId: input.driverId, providerId, providerReferenceFingerprint: fingerprint(providerDriverReference), effectiveFrom: input.effectiveFrom.toISOString(), correctionOfId: input.correctionOfId ?? null },
        reason: input.reason.trim(),
      }, tx);
      return mapping;
    });
  } catch (error) {
    if (isUniqueConflict(error)) throw new DriverTrackerMappingConflictError("An active driver tracker mapping conflict was detected.");
    throw error;
  }
}

export async function endDriverTrackerMapping(input: { session: AuthenticatedSession; driverId: string; mappingId: string; effectiveTo: Date; reason: string }) {
  await requirePermission(input.session, "telematics", "CONFIGURE");
  return prisma.$transaction(async (tx) => {
    const mapping = await tx.driverTrackerMapping.findFirst({ where: { tenantId: input.session.tenantId, driverId: input.driverId, id: input.mappingId, effectiveTo: null } });
    if (!mapping) throw new DriverTrackerMappingNotFoundError();
    if (input.effectiveTo < mapping.effectiveFrom) throw new DriverTrackerMappingConflictError("Mapping end time cannot precede its start time.");
    const ended = await tx.driverTrackerMapping.update({ where: { id: mapping.id }, data: { effectiveTo: input.effectiveTo, endedByUserId: input.session.userId } });
    await recordAudit({
      tenantId: input.session.tenantId,
      userId: input.session.userId,
      action: "driverTrackerMapping.ended",
      entityType: "DriverTrackerMapping",
      entityId: mapping.id,
      beforeValue: { effectiveTo: null },
      afterValue: { effectiveTo: input.effectiveTo.toISOString(), providerReferenceFingerprint: fingerprint(mapping.providerDriverReference) },
      reason: input.reason.trim(),
    }, tx);
    return ended;
  });
}

export async function listDriverTrackerMappingHistory(session: AuthenticatedSession, driverId: string) {
  await requirePermission(session, "telematics", "VIEW");
  const driver = await prisma.driver.findFirst({ where: { tenantId: session.tenantId, id: driverId }, select: { id: true } });
  if (!driver) throw new DriverTrackerMappingNotFoundError();
  const mappings = await prisma.driverTrackerMapping.findMany({ where: { tenantId: session.tenantId, driverId }, orderBy: [{ effectiveFrom: "desc" }, { createdAt: "desc" }] });
  return mappings.map(({ providerDriverReference, ...mapping }) => ({ ...mapping, providerReferenceFingerprint: fingerprint(providerDriverReference) }));
}

/**
 * Server-only lookup used by tracker-discrepancy-engine callers to resolve a
 * driver's *own* active provider reference for a given provider, so the
 * engine can do an exact, trusted comparison rather than guessing. Returns
 * null when no mapping exists (NOT_COMPARABLE case) — never falls back to
 * fuzzy-matching the driver's name.
 */
export async function getActiveDriverTrackerReference(tenantId: string, driverId: string, providerId: string): Promise<string | null> {
  const mapping = await prisma.driverTrackerMapping.findFirst({
    where: { tenantId, driverId, providerId: providerId.trim().toLowerCase(), effectiveTo: null },
    select: { providerDriverReference: true },
  });
  return mapping?.providerDriverReference ?? null;
}
