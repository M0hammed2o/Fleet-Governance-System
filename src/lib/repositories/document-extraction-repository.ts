import "server-only";
import { prisma } from "@/lib/db/prisma";
import { tenantWhere } from "@/lib/db/tenant-scope";
import { requirePermission, hasPermission, ForbiddenError } from "@/lib/auth/authorize";
import { recordAudit } from "@/lib/audit/record-audit";
import type { AuthenticatedSession } from "@/lib/auth/session";
import type { DocumentExtractionStatus, DocumentIntelligenceClass as PrismaDocumentClass, MediaAssetOwnerType } from "@/generated/prisma/client";
import { getDefaultStorageResolver } from "@/lib/repositories/media-asset-repository";
import { assertStorageKeyInTenant } from "@/lib/storage/provider-registry";
import { updateComplianceDocumentExtractedFields } from "@/lib/repositories/compliance-document-repository";
import { updateDriver } from "@/lib/repositories/driver-repository";
import { updateVehicle } from "@/lib/repositories/vehicle-repository";
import { computeMovementMatchCheck } from "@/lib/repositories/delivery-note-repository";
import {
  getDefaultDocumentIntelligenceProvider,
  type DocumentIntelligenceClass,
  type ExtractedField,
} from "@/lib/documents/document-intelligence-provider";

/**
 * WS3-9 — the Document Centre's extraction pipeline. The MediaAsset is
 * always the authoritative evidence; this table only ever holds *derived*
 * information, and nothing here updates an authoritative record
 * (ComplianceDocument, Driver) until reviewDocumentExtraction() records an
 * explicit human decision (WS6). OCR never blocks or replaces normal
 * document upload — queueing/processing failure here has no effect on the
 * already-uploaded MediaAsset.
 */

export class UnsupportedMediaOwnerTypeError extends Error {
  constructor() {
    super("Document intelligence only applies to compliance documents and movement documents.");
    this.name = "UnsupportedMediaOwnerTypeError";
  }
}

export class MediaAssetForExtractionNotFoundError extends Error {
  constructor() {
    super("The referenced document was not found in your company.");
    this.name = "MediaAssetForExtractionNotFoundError";
  }
}

export class ExtractionNotFoundError extends Error {
  constructor() {
    super("Document extraction not found.");
    this.name = "ExtractionNotFoundError";
  }
}

export class ExtractionNotReviewableError extends Error {
  constructor(status: string) {
    super(`This document is not awaiting review (status: ${status}).`);
    this.name = "ExtractionNotReviewableError";
  }
}

const DOCUMENT_OWNER_TYPES: MediaAssetOwnerType[] = ["COMPLIANCE_DOCUMENT", "MOVEMENT_DOCUMENT"];

/**
 * Idempotent: queueing the same MediaAsset twice returns the existing
 * extraction (DB-level unique constraint on mediaAssetId) rather than
 * creating a duplicate or reprocessing.
 */
export async function queueDocumentExtraction(session: AuthenticatedSession, mediaAssetId: string) {
  const mediaAsset = await prisma.mediaAsset.findFirst({ where: tenantWhere(session.tenantId, { id: mediaAssetId }) });
  if (!mediaAsset) throw new MediaAssetForExtractionNotFoundError();
  if (!DOCUMENT_OWNER_TYPES.includes(mediaAsset.ownerType)) throw new UnsupportedMediaOwnerTypeError();
  await requirePermission(session, mediaAsset.ownerType === "MOVEMENT_DOCUMENT" ? "movement" : "complianceDocument", "EDIT");

  const existing = await prisma.documentExtraction.findUnique({ where: { mediaAssetId } });
  if (existing) return existing;

  const provider = getDefaultDocumentIntelligenceProvider();
  const created = await prisma.documentExtraction.create({
    data: { tenantId: session.tenantId, mediaAssetId, providerId: provider.providerId, status: "QUEUED" },
  });

  await recordAudit({
    tenantId: session.tenantId,
    userId: session.userId,
    action: "documentExtraction.queued",
    entityType: "DocumentExtraction",
    entityId: created.id,
    afterValue: { mediaAssetId, ownerType: mediaAsset.ownerType },
  });

  // Processing is synchronous here because the only available provider
  // (SyntheticDocumentIntelligenceProvider) is instant and local — a real
  // network-backed OCR vendor would need this decoupled into the job
  // framework/webhook instead (see JOB_MANIFEST.md), which is exactly the
  // kind of thing real-provider activation brings with it.
  return processDocumentExtraction(created.id);
}

export async function processDocumentExtraction(extractionId: string) {
  const extraction = await prisma.documentExtraction.findUnique({ where: { id: extractionId }, include: { mediaAsset: true } });
  if (!extraction) throw new ExtractionNotFoundError();
  if (extraction.status !== "QUEUED" && extraction.status !== "FAILED") return extraction; // already processed — idempotent no-op

  await prisma.documentExtraction.update({ where: { id: extractionId }, data: { status: "PROCESSING" } });

  try {
    const document = extraction.mediaAsset;
    assertStorageKeyInTenant(document.tenantId, document.storageKey);
    const file = await getDefaultStorageResolver().forRecorded(document.storageProvider).read(document.storageKey);
    if (!file) throw new Error("Stored file could not be read.");

    const provider = getDefaultDocumentIntelligenceProvider();
    const input = { contentType: extraction.mediaAsset.contentType, fileName: extraction.mediaAsset.fileName, data: file.data };
    const classification = await provider.classify(input);
    const extractionResult = classification.documentClass === "UNKNOWN"
      ? { fields: [] as ExtractedField[] }
      : await provider.extract(input, classification.documentClass);

    const status: DocumentExtractionStatus = classification.documentClass === "UNKNOWN" ? "UNSUPPORTED" : extractionResult.fields.length > 0 ? "NEEDS_REVIEW" : "EXTRACTED";

    let movementMatchCheck: object | undefined;
    if (classification.documentClass === "DELIVERY_NOTE" && extraction.mediaAsset.ownerType === "MOVEMENT_DOCUMENT") {
      const movement = await prisma.movementAuthorisation.findUnique({
        where: { id: extraction.mediaAsset.ownerId },
        select: { vehicle: { select: { registrationNumber: true } }, purchaseOrderReference: true, deliveryOrCollectionReference: true },
      });
      if (movement) movementMatchCheck = computeMovementMatchCheck(movement, extractionResult.fields) as unknown as object;
    }

    return await prisma.documentExtraction.update({
      where: { id: extractionId },
      data: {
        status,
        documentClass: classification.documentClass as PrismaDocumentClass,
        classificationConfidence: classification.confidence,
        extractedFields: extractionResult.fields as unknown as object,
        lineItems: (extractionResult.lineItems as unknown as object) ?? undefined,
        movementMatchCheck,
      },
    });
  } catch (err) {
    return prisma.documentExtraction.update({
      where: { id: extractionId },
      data: { status: "FAILED", failureReason: err instanceof Error ? err.message : "Unknown extraction failure." },
    });
  }
}

/**
 * A caller may hold complianceDocument:VIEW without movement:VIEW (or vice
 * versa) — they're independent permissions. Only the owner types the
 * caller actually has VIEW on are ever returned, so this never leaks a
 * movement document's extracted fields to someone who can only see
 * compliance documents (or the reverse).
 */
async function viewableDocumentOwnerTypes(session: AuthenticatedSession): Promise<MediaAssetOwnerType[]> {
  const [canViewCompliance, canViewMovement] = await Promise.all([
    hasPermission(session, "complianceDocument", "VIEW"),
    hasPermission(session, "movement", "VIEW"),
  ]);
  const types: MediaAssetOwnerType[] = [];
  if (canViewCompliance) types.push("COMPLIANCE_DOCUMENT");
  if (canViewMovement) types.push("MOVEMENT_DOCUMENT");
  return types;
}

export async function listDocumentExtractions(session: AuthenticatedSession, options: { status?: DocumentExtractionStatus } = {}) {
  const ownerTypes = await viewableDocumentOwnerTypes(session);
  if (ownerTypes.length === 0) throw new ForbiddenError("complianceDocument", "VIEW");
  return prisma.documentExtraction.findMany({
    where: tenantWhere(session.tenantId, {
      ...(options.status ? { status: options.status } : {}),
      mediaAsset: { ownerType: { in: ownerTypes } },
    }),
    include: { mediaAsset: { select: { id: true, fileName: true, contentType: true, ownerType: true, ownerId: true, createdAt: true } } },
    orderBy: { createdAt: "desc" },
    take: 200,
  });
}

export async function getDocumentExtractionInTenant(session: AuthenticatedSession, extractionId: string) {
  const extraction = await prisma.documentExtraction.findFirst({
    where: tenantWhere(session.tenantId, { id: extractionId }),
    include: { mediaAsset: true },
  });
  if (!extraction) throw new ExtractionNotFoundError();
  await requirePermission(session, extraction.mediaAsset.ownerType === "MOVEMENT_DOCUMENT" ? "movement" : "complianceDocument", "VIEW");
  return extraction;
}

export type FieldReviewDecision = { decision: "CONFIRM" | "CORRECT" | "IGNORE"; value?: string };

/**
 * WS6 human-in-the-loop review. Only CONFIRM/CORRECT fields for a
 * recognised document class flow into an authoritative record — never
 * silently, always with a per-field audited before/after trail.
 */
export async function reviewDocumentExtraction(
  session: AuthenticatedSession,
  extractionId: string,
  decisions: Record<string, FieldReviewDecision>,
) {
  const extraction = await prisma.documentExtraction.findFirst({
    where: tenantWhere(session.tenantId, { id: extractionId }),
    include: { mediaAsset: true },
  });
  if (!extraction) throw new ExtractionNotFoundError();
  if (extraction.status !== "NEEDS_REVIEW" && extraction.status !== "EXTRACTED") throw new ExtractionNotReviewableError(extraction.status);
  await requirePermission(session, extraction.mediaAsset.ownerType === "MOVEMENT_DOCUMENT" ? "movement" : "complianceDocument", "EDIT");

  const rawFields = (extraction.extractedFields as unknown as ExtractedField[] | null) ?? [];
  const finalValues = new Map<string, string>();
  for (const field of rawFields) {
    const decision = decisions[field.key];
    if (!decision || decision.decision === "IGNORE") continue;
    finalValues.set(field.key, decision.decision === "CORRECT" ? (decision.value ?? field.value) : field.value);
  }

  const authoritativeChanges = await applyConfirmedFieldsToAuthoritativeRecord(session, extraction, finalValues);

  const updated = await prisma.documentExtraction.update({
    where: { id: extractionId },
    data: { status: "CONFIRMED", reviewedByUserId: session.userId, reviewedAt: new Date(), reviewDecisions: decisions as unknown as object },
  });

  await recordAudit({
    tenantId: session.tenantId,
    userId: session.userId,
    action: "documentExtraction.reviewed",
    entityType: "DocumentExtraction",
    entityId: extractionId,
    beforeValue: { extractedFields: redactSensitiveFields(rawFields) },
    afterValue: { decisions, authoritativeChanges: redactSensitiveAuthoritativeChanges(authoritativeChanges) },
  });

  return { extraction: updated, authoritativeChanges };
}

// licenceNumber/pdpNumber are driver identity-document numbers — the same
// sensitivity class as Driver.identityReference, which drivers/[id]/route.ts
// already redacts before ever writing it into the append-only audit log.
// Never write these in cleartext into AuditLog; record only that they changed.
const SENSITIVE_FIELD_KEYS = new Set(["licenceNumber", "pdpNumber"]);

function redactSensitiveFields(fields: ExtractedField[]): Array<ExtractedField | (Omit<ExtractedField, "value"> & { value: string })> {
  return fields.map((field) => (SENSITIVE_FIELD_KEYS.has(field.key) ? { ...field, value: "[redacted]" } : field));
}

function redactSensitiveAuthoritativeChanges(changes: Record<string, unknown> | null): Record<string, unknown> | null {
  if (!changes) return changes;
  const redacted: Record<string, unknown> = { ...changes };
  for (const key of SENSITIVE_FIELD_KEYS) {
    if (redacted[key] !== undefined) redacted[key] = "[redacted]";
  }
  return redacted;
}

async function applyConfirmedFieldsToAuthoritativeRecord(
  session: AuthenticatedSession,
  extraction: { documentClass: PrismaDocumentClass | null; mediaAsset: { ownerType: MediaAssetOwnerType; ownerId: string } },
  finalValues: Map<string, string>,
): Promise<Record<string, unknown> | null> {
  if (extraction.mediaAsset.ownerType !== "COMPLIANCE_DOCUMENT" || finalValues.size === 0) return null;

  const documentId = extraction.mediaAsset.ownerId;
  const complianceDocument = await prisma.complianceDocument.findFirst({ where: tenantWhere(session.tenantId, { id: documentId }) });
  if (!complianceDocument) return null;

  const parseDate = (value: string | undefined) => (value ? new Date(value) : undefined);

  if (extraction.documentClass === "DRIVER_LICENCE") {
    const licenceNumber = finalValues.get("licenceNumber");
    const licenceClass = finalValues.get("licenceClass");
    const expiryDate = parseDate(finalValues.get("expiryDate"));
    await updateComplianceDocumentExtractedFields(session.tenantId, documentId, { documentNumber: licenceNumber ?? undefined, expiryDate: expiryDate ?? undefined });
    if (complianceDocument.driverId) {
      // complianceDocument:EDIT alone (already required to reach this
      // point) does not imply driver:EDIT — they are independent grants —
      // so this is checked separately before ever writing to Driver.
      await requirePermission(session, "driver", "EDIT");
      await updateDriver(session.tenantId, complianceDocument.driverId, {
        ...(licenceNumber ? { licenceNumber } : {}),
        ...(licenceClass ? { licenceClass } : {}),
        ...(expiryDate ? { licenceExpiry: expiryDate } : {}),
      });
    }
    return { licenceNumber, licenceClass, expiryDate };
  }

  if (extraction.documentClass === "PDP") {
    const pdpNumber = finalValues.get("pdpNumber");
    const expiryDate = parseDate(finalValues.get("expiryDate"));
    await updateComplianceDocumentExtractedFields(session.tenantId, documentId, { documentNumber: pdpNumber ?? undefined, expiryDate: expiryDate ?? undefined });
    if (complianceDocument.driverId) {
      await requirePermission(session, "driver", "EDIT");
      await updateDriver(session.tenantId, complianceDocument.driverId, {
        ...(pdpNumber ? { pdpNumber } : {}),
        ...(expiryDate ? { pdpExpiry: expiryDate, pdpStatus: "VALID" } : {}),
      });
    }
    return { pdpNumber, expiryDate };
  }

  if (extraction.documentClass === "VEHICLE_LICENCE" || extraction.documentClass === "ROADWORTHY_CERTIFICATE") {
    const documentNumber = finalValues.get("documentNumber");
    const expiryDate = parseDate(finalValues.get("expiryDate"));
    await updateComplianceDocumentExtractedFields(session.tenantId, documentId, { documentNumber: documentNumber ?? undefined, expiryDate: expiryDate ?? undefined });
    return { documentNumber, expiryDate };
  }

  if (extraction.documentClass === "SERVICE_INVOICE") {
    const invoiceReference = finalValues.get("invoiceReference");
    const nextServiceDate = parseDate(finalValues.get("nextServiceDate"));
    const odometerRaw = finalValues.get("odometer");
    const odometer = odometerRaw ? Number.parseInt(odometerRaw, 10) : undefined;
    await updateComplianceDocumentExtractedFields(session.tenantId, documentId, { documentNumber: invoiceReference ?? undefined });
    // Only ever writes to fields that already have a clear existing home
    // on Vehicle (nextServiceDate, odometerReading) — deliberately no new
    // service-history model (see the ComplianceDocumentType enum comment).
    if (complianceDocument.vehicleId && (nextServiceDate || (odometer && Number.isFinite(odometer)))) {
      // Same defense-in-depth principle as the driver write-backs above —
      // complianceDocument:EDIT does not imply vehicle:EDIT.
      await requirePermission(session, "vehicle", "EDIT");
      await updateVehicle(session.tenantId, complianceDocument.vehicleId, {
        ...(nextServiceDate ? { nextServiceDate } : {}),
        ...(odometer && Number.isFinite(odometer) ? { odometerReading: odometer } : {}),
      });
    }
    return { invoiceReference, nextServiceDate, odometer };
  }

  if (extraction.documentClass === "FUEL_RECEIPT") {
    // Deliberately no accounting/Vehicle write-back (the brief: "do not
    // build accounting") — only the document's own searchable reference is
    // stored, exactly like every other confirmed document.
    const receiptReference = finalValues.get("receiptReference");
    if (receiptReference) await updateComplianceDocumentExtractedFields(session.tenantId, documentId, { documentNumber: receiptReference });
    return { receiptReference };
  }

  return null;
}

export type { DocumentIntelligenceClass };
