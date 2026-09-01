import { describe, it, expect } from "vitest";
import { prisma } from "@/lib/db/prisma";
import type { AuthenticatedSession } from "@/lib/auth/session";
import { createComplianceDocument } from "@/lib/repositories/compliance-document-repository";
import { uploadMediaAsset } from "@/lib/repositories/media-asset-repository";
import {
  queueDocumentExtraction,
  reviewDocumentExtraction,
  getDocumentExtractionInTenant,
  listDocumentExtractions,
  UnsupportedMediaOwnerTypeError,
  ExtractionNotReviewableError,
} from "@/lib/repositories/document-extraction-repository";
import { createTenant, createRole, createUser, grantPermission, createDriver, createVehicle, createSite, fakeImageBytes } from "./helpers/fixtures";

async function makeSession(tenantId: string, roleId: string, userId: string): Promise<AuthenticatedSession> {
  return { sessionId: "n/a", tenantId, userId, roleId, roleName: "Test Role", userStatus: "ACTIVE", tenantStatus: "ACTIVE" };
}

async function sessionWithComplianceEdit(tenantId: string) {
  const role = await createRole(tenantId, "Document Editor");
  await grantPermission(role.id, "complianceDocument", "VIEW");
  await grantPermission(role.id, "complianceDocument", "EDIT");
  await grantPermission(role.id, "driver", "EDIT");
  const user = await createUser({ tenantId, roleId: role.id, email: `${crypto.randomUUID()}@example.test` });
  return makeSession(tenantId, role.id, user.id);
}

describe("document extraction — synthetic OCR pipeline (WS3-9)", () => {
  it("classifies a driver licence upload, extracts fields, and human confirmation writes to the ComplianceDocument and Driver records", async () => {
    const tenant = await createTenant();
    const session = await sessionWithComplianceEdit(tenant.id);
    const driver = await createDriver(tenant.id);

    const document = await createComplianceDocument({ tenantId: tenant.id, ownerType: "DRIVER", driverId: driver.id, documentType: "DRIVER_LICENCE" });
    const mediaAsset = await uploadMediaAsset({
      tenantId: tenant.id,
      actorUserId: session.userId,
      ownerType: "COMPLIANCE_DOCUMENT",
      ownerId: document.id,
      fileName: "driver-licence-front.jpg",
      contentType: "image/jpeg",
      data: await fakeImageBytes(1),
      idempotencyKey: crypto.randomUUID(),
    });

    const extraction = await queueDocumentExtraction(session, mediaAsset.id);
    expect(extraction.documentClass).toBe("DRIVER_LICENCE");
    expect(extraction.status).toBe("NEEDS_REVIEW");
    const fields = extraction.extractedFields as unknown as { key: string; value: string }[];
    expect(fields.find((f) => f.key === "licenceNumber")?.value).toBeTruthy();
    expect(fields.find((f) => f.key === "expiryDate")?.value).toBeTruthy();

    const confirmed = await reviewDocumentExtraction(session, extraction.id, {
      licenceNumber: { decision: "CONFIRM" },
      licenceClass: { decision: "IGNORE" },
      expiryDate: { decision: "CONFIRM" },
    });
    expect(confirmed.status).toBe("CONFIRMED");
    expect(confirmed.reviewedByUserId).toBe(session.userId);

    const updatedDocument = await prisma.complianceDocument.findUniqueOrThrow({ where: { id: document.id } });
    expect(updatedDocument.documentNumber).toBe(fields.find((f) => f.key === "licenceNumber")?.value);
    expect(updatedDocument.expiryDate).not.toBeNull();

    const updatedDriver = await prisma.driver.findUniqueOrThrow({ where: { id: driver.id } });
    expect(updatedDriver.licenceNumber).toBe(fields.find((f) => f.key === "licenceNumber")?.value);
    expect(updatedDriver.licenceClass).toBeNull(); // ignored field must not be written
    expect(updatedDriver.licenceExpiry).not.toBeNull();
  });

  it("a corrected field value (not the raw provider value) is what gets written to the authoritative record", async () => {
    const tenant = await createTenant();
    const session = await sessionWithComplianceEdit(tenant.id);
    const vehicle = await createVehicle(tenant.id);
    const document = await createComplianceDocument({ tenantId: tenant.id, ownerType: "VEHICLE", vehicleId: vehicle.id, documentType: "VEHICLE_LICENCE" });
    const mediaAsset = await uploadMediaAsset({
      tenantId: tenant.id,
      actorUserId: session.userId,
      ownerType: "COMPLIANCE_DOCUMENT",
      ownerId: document.id,
      fileName: "vehicle-licence-disc.jpg",
      contentType: "image/jpeg",
      data: await fakeImageBytes(2),
      idempotencyKey: crypto.randomUUID(),
    });

    const extraction = await queueDocumentExtraction(session, mediaAsset.id);
    expect(extraction.documentClass).toBe("VEHICLE_LICENCE");

    await reviewDocumentExtraction(session, extraction.id, {
      documentNumber: { decision: "CORRECT", value: "HUMAN-CORRECTED-VL-1" },
      expiryDate: { decision: "CONFIRM" },
    });

    const updatedDocument = await prisma.complianceDocument.findUniqueOrThrow({ where: { id: document.id } });
    expect(updatedDocument.documentNumber).toBe("HUMAN-CORRECTED-VL-1");
  });

  it("an unrecognised document is stored, marked UNSUPPORTED and never auto-fills anything", async () => {
    const tenant = await createTenant();
    const session = await sessionWithComplianceEdit(tenant.id);
    const driver = await createDriver(tenant.id);
    const document = await createComplianceDocument({ tenantId: tenant.id, ownerType: "DRIVER", driverId: driver.id, documentType: "OTHER" });
    const mediaAsset = await uploadMediaAsset({
      tenantId: tenant.id,
      actorUserId: session.userId,
      ownerType: "COMPLIANCE_DOCUMENT",
      ownerId: document.id,
      fileName: "some-random-scan.jpg",
      contentType: "image/jpeg",
      data: await fakeImageBytes(3),
      idempotencyKey: crypto.randomUUID(),
    });

    const extraction = await queueDocumentExtraction(session, mediaAsset.id);
    expect(extraction.status).toBe("UNSUPPORTED");
    expect(extraction.documentClass).toBe("UNKNOWN");

    // Not reviewable in this state.
    await expect(reviewDocumentExtraction(session, extraction.id, {})).rejects.toThrow(ExtractionNotReviewableError);
  });

  it("queueing twice is idempotent — returns the same extraction, never a duplicate", async () => {
    const tenant = await createTenant();
    const session = await sessionWithComplianceEdit(tenant.id);
    const driver = await createDriver(tenant.id);
    const document = await createComplianceDocument({ tenantId: tenant.id, ownerType: "DRIVER", driverId: driver.id, documentType: "PDP" });
    const mediaAsset = await uploadMediaAsset({
      tenantId: tenant.id,
      actorUserId: session.userId,
      ownerType: "COMPLIANCE_DOCUMENT",
      ownerId: document.id,
      fileName: "pdp-card.jpg",
      contentType: "image/jpeg",
      data: await fakeImageBytes(4),
      idempotencyKey: crypto.randomUUID(),
    });

    const first = await queueDocumentExtraction(session, mediaAsset.id);
    const second = await queueDocumentExtraction(session, mediaAsset.id);
    expect(second.id).toBe(first.id);
    const count = await prisma.documentExtraction.count({ where: { mediaAssetId: mediaAsset.id } });
    expect(count).toBe(1);
  });

  it("refuses to queue extraction for a media asset whose owner type is not a document (e.g. a driver portrait)", async () => {
    const tenant = await createTenant();
    const session = await sessionWithComplianceEdit(tenant.id);
    const driver = await createDriver(tenant.id);
    const mediaAsset = await uploadMediaAsset({
      tenantId: tenant.id,
      actorUserId: session.userId,
      ownerType: "DRIVER_PORTRAIT",
      ownerId: driver.id,
      fileName: "portrait.jpg",
      contentType: "image/jpeg",
      data: await fakeImageBytes(5),
      idempotencyKey: crypto.randomUUID(),
    });

    await expect(queueDocumentExtraction(session, mediaAsset.id)).rejects.toThrow(UnsupportedMediaOwnerTypeError);
  });

  it("a tenant-isolated user cannot read another tenant's extraction", async () => {
    const tenantA = await createTenant();
    const tenantB = await createTenant();
    const sessionA = await sessionWithComplianceEdit(tenantA.id);
    const sessionB = await sessionWithComplianceEdit(tenantB.id);
    const driverA = await createDriver(tenantA.id);
    const documentA = await createComplianceDocument({ tenantId: tenantA.id, ownerType: "DRIVER", driverId: driverA.id, documentType: "DRIVER_LICENCE" });
    const mediaAssetA = await uploadMediaAsset({
      tenantId: tenantA.id,
      actorUserId: sessionA.userId,
      ownerType: "COMPLIANCE_DOCUMENT",
      ownerId: documentA.id,
      fileName: "driver-licence-a.jpg",
      contentType: "image/jpeg",
      data: await fakeImageBytes(6),
      idempotencyKey: crypto.randomUUID(),
    });
    const extractionA = await queueDocumentExtraction(sessionA, mediaAssetA.id);

    await expect(getDocumentExtractionInTenant(sessionB, extractionA.id)).rejects.toThrow();
  });

  it("a role with complianceDocument:VIEW but no movement:VIEW cannot see a movement document's extraction, in the list or directly", async () => {
    const tenant = await createTenant();
    const site = await createSite(tenant.id);
    const driver = await createDriver(tenant.id);
    const vehicle = await createVehicle(tenant.id);

    const movementUploaderRole = await createRole(tenant.id, "Movement Uploader");
    await grantPermission(movementUploaderRole.id, "movement", "EDIT");
    await grantPermission(movementUploaderRole.id, "movement", "VIEW");
    await grantPermission(movementUploaderRole.id, "mediaAsset", "CREATE");
    const movementUploaderUser = await createUser({ tenantId: tenant.id, roleId: movementUploaderRole.id, email: `${crypto.randomUUID()}@example.test` });
    const movementSessionActual = await makeSession(tenant.id, movementUploaderRole.id, movementUploaderUser.id);

    const movement = await prisma.movementAuthorisation.create({
      data: { tenantId: tenant.id, referenceCode: `MOV-${crypto.randomUUID()}`, movementType: "DELIVERY", status: "SUBMITTED", vehicleId: vehicle.id, driverId: driver.id, siteId: site.id, requesterUserId: movementSessionActual.userId, purpose: "Test delivery" },
    });

    const mediaAsset = await uploadMediaAsset({
      tenantId: tenant.id,
      actorUserId: movementSessionActual.userId,
      ownerType: "MOVEMENT_DOCUMENT",
      ownerId: movement.id,
      fileName: "delivery-note.jpg",
      contentType: "image/jpeg",
      data: await fakeImageBytes(7),
      idempotencyKey: crypto.randomUUID(),
    });
    const extraction = await queueDocumentExtraction(movementSessionActual, mediaAsset.id);
    expect(extraction.documentClass).toBe("DELIVERY_NOTE");

    // A role that can see compliance documents but was never granted
    // movement:VIEW at all.
    const complianceOnlyRole = await createRole(tenant.id, "Compliance Only Viewer");
    await grantPermission(complianceOnlyRole.id, "complianceDocument", "VIEW");
    const complianceOnlyUser = await createUser({ tenantId: tenant.id, roleId: complianceOnlyRole.id, email: `${crypto.randomUUID()}@example.test` });
    const complianceOnlySession = await makeSession(tenant.id, complianceOnlyRole.id, complianceOnlyUser.id);

    await expect(getDocumentExtractionInTenant(complianceOnlySession, extraction.id)).rejects.toThrow();
    const list = await listDocumentExtractions(complianceOnlySession);
    expect(list.find((e) => e.id === extraction.id)).toBeUndefined();
  });
});
