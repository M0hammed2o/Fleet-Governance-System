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
import { findCandidateMovementsForDeliveryNote } from "@/lib/repositories/delivery-note-repository";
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

    const { extraction: confirmed } = await reviewDocumentExtraction(session, extraction.id, {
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

  it("a delivery note whose extracted vehicle registration matches its movement passes the match check and can be confirmed", async () => {
    const tenant = await createTenant();
    const site = await createSite(tenant.id);
    const driver = await createDriver(tenant.id);
    const vehicle = await createVehicle(tenant.id, { registrationNumber: "JHB100GP" });
    const role = await createRole(tenant.id, "Movement Uploader");
    await grantPermission(role.id, "movement", "EDIT");
    await grantPermission(role.id, "movement", "VIEW");
    const user = await createUser({ tenantId: tenant.id, roleId: role.id, email: `${crypto.randomUUID()}@example.test` });
    const session = await makeSession(tenant.id, role.id, user.id);
    const movement = await prisma.movementAuthorisation.create({
      data: { tenantId: tenant.id, referenceCode: `MOV-${crypto.randomUUID()}`, movementType: "DELIVERY", status: "SUBMITTED", vehicleId: vehicle.id, driverId: driver.id, siteId: site.id, requesterUserId: user.id, purpose: "Test delivery" },
    });

    const mediaAsset = await uploadMediaAsset({
      tenantId: tenant.id,
      actorUserId: user.id,
      ownerType: "MOVEMENT_DOCUMENT",
      ownerId: movement.id,
      fileName: "delivery-note-JHB100GP.jpg",
      contentType: "image/jpeg",
      data: await fakeImageBytes(8),
      idempotencyKey: crypto.randomUUID(),
    });
    const extraction = await queueDocumentExtraction(session, mediaAsset.id);
    expect(extraction.documentClass).toBe("DELIVERY_NOTE");
    const matchCheck = extraction.movementMatchCheck as unknown as { matches: boolean; reasons: string[] };
    expect(matchCheck.matches).toBe(true);
    expect(extraction.lineItems).not.toBeNull();

    const decisions = Object.fromEntries((extraction.extractedFields as unknown as { key: string }[]).map((f) => [f.key, { decision: "CONFIRM" as const }]));
    const { extraction: confirmed } = await reviewDocumentExtraction(session, extraction.id, decisions);
    expect(confirmed.status).toBe("CONFIRMED");
  });

  it("a delivery note whose extracted vehicle registration does not match its movement fails the match check but can still be reviewed (override, never auto-reassigned)", async () => {
    const tenant = await createTenant();
    const site = await createSite(tenant.id);
    const driver = await createDriver(tenant.id);
    const vehicle = await createVehicle(tenant.id, { registrationNumber: "CPT200WC" });
    const role = await createRole(tenant.id, "Movement Uploader");
    await grantPermission(role.id, "movement", "EDIT");
    await grantPermission(role.id, "movement", "VIEW");
    const user = await createUser({ tenantId: tenant.id, roleId: role.id, email: `${crypto.randomUUID()}@example.test` });
    const session = await makeSession(tenant.id, role.id, user.id);
    const movement = await prisma.movementAuthorisation.create({
      data: { tenantId: tenant.id, referenceCode: `MOV-${crypto.randomUUID()}`, movementType: "DELIVERY", status: "SUBMITTED", vehicleId: vehicle.id, driverId: driver.id, siteId: site.id, requesterUserId: user.id, purpose: "Test delivery" },
    });

    // Filename mentions a completely different registration than the movement's own vehicle.
    const mediaAsset = await uploadMediaAsset({
      tenantId: tenant.id,
      actorUserId: user.id,
      ownerType: "MOVEMENT_DOCUMENT",
      ownerId: movement.id,
      fileName: "delivery-note-DBN999KZ.jpg",
      contentType: "image/jpeg",
      data: await fakeImageBytes(9),
      idempotencyKey: crypto.randomUUID(),
    });
    const extraction = await queueDocumentExtraction(session, mediaAsset.id);
    const matchCheck = extraction.movementMatchCheck as unknown as { matches: boolean; reasons: string[] };
    expect(matchCheck.matches).toBe(false);
    expect(matchCheck.reasons.some((r) => r.includes("CPT200WC"))).toBe(true);

    // Never auto-reassigned to a different movement — the document stays
    // exactly where it was uploaded; the human can still confirm it (an
    // explicit, audited override) or leave it unreviewed.
    const decisions = Object.fromEntries((extraction.extractedFields as unknown as { key: string }[]).map((f) => [f.key, { decision: "CONFIRM" as const }]));
    const { extraction: confirmed } = await reviewDocumentExtraction(session, extraction.id, decisions);
    expect(confirmed.status).toBe("CONFIRMED");
  });

  it("findCandidateMovementsForDeliveryNote ranks a vehicle-registration match above an unrelated movement", async () => {
    const tenant = await createTenant();
    const site = await createSite(tenant.id);
    const driver = await createDriver(tenant.id);
    const matchingVehicle = await createVehicle(tenant.id, { registrationNumber: "PTA555LP" });
    const otherVehicle = await createVehicle(tenant.id, { registrationNumber: "BFN777FS" });
    const role = await createRole(tenant.id, "Movement Viewer");
    await grantPermission(role.id, "movement", "VIEW");
    const user = await createUser({ tenantId: tenant.id, roleId: role.id, email: `${crypto.randomUUID()}@example.test` });
    const session = await makeSession(tenant.id, role.id, user.id);
    await prisma.movementAuthorisation.create({ data: { tenantId: tenant.id, referenceCode: `MOV-${crypto.randomUUID()}`, movementType: "DELIVERY", status: "SUBMITTED", vehicleId: matchingVehicle.id, driverId: driver.id, siteId: site.id, requesterUserId: user.id, purpose: "Match" } });
    await prisma.movementAuthorisation.create({ data: { tenantId: tenant.id, referenceCode: `MOV-${crypto.randomUUID()}`, movementType: "DELIVERY", status: "SUBMITTED", vehicleId: otherVehicle.id, driverId: driver.id, siteId: site.id, requesterUserId: user.id, purpose: "No match" } });

    const candidates = await findCandidateMovementsForDeliveryNote(session, { vehicleRegistration: "PTA555LP" });
    expect(candidates.length).toBeGreaterThan(0);
    expect(candidates[0].vehicleRegistration).toBe("PTA555LP");
    expect(candidates[0].score).toBeGreaterThan(0);
  });

  it("a service invoice's confirmed odometer/next-service-date write to the vehicle record, and require vehicle:EDIT separately from complianceDocument:EDIT", async () => {
    const tenant = await createTenant();
    const vehicle = await createVehicle(tenant.id);
    const complianceOnlyRole = await createRole(tenant.id, "Compliance Only Editor");
    await grantPermission(complianceOnlyRole.id, "complianceDocument", "VIEW");
    await grantPermission(complianceOnlyRole.id, "complianceDocument", "EDIT");
    const complianceOnlyUser = await createUser({ tenantId: tenant.id, roleId: complianceOnlyRole.id, email: `${crypto.randomUUID()}@example.test` });
    const complianceOnlySession = await makeSession(tenant.id, complianceOnlyRole.id, complianceOnlyUser.id);

    const document = await createComplianceDocument({ tenantId: tenant.id, ownerType: "VEHICLE", vehicleId: vehicle.id, documentType: "SERVICE_INVOICE" });
    const mediaAsset = await uploadMediaAsset({
      tenantId: tenant.id,
      actorUserId: complianceOnlySession.userId,
      ownerType: "COMPLIANCE_DOCUMENT",
      ownerId: document.id,
      fileName: "service-invoice.jpg",
      contentType: "image/jpeg",
      data: await fakeImageBytes(10),
      idempotencyKey: crypto.randomUUID(),
    });
    const extraction = await queueDocumentExtraction(complianceOnlySession, mediaAsset.id);
    expect(extraction.documentClass).toBe("SERVICE_INVOICE");

    const decisions = { invoiceReference: { decision: "CONFIRM" as const }, odometer: { decision: "CONFIRM" as const }, nextServiceDate: { decision: "CONFIRM" as const } };
    // complianceDocument:EDIT alone is not enough to write to Vehicle.
    await expect(reviewDocumentExtraction(complianceOnlySession, extraction.id, decisions)).rejects.toThrow();

    const fullRole = await createRole(tenant.id, "Fleet Editor");
    await grantPermission(fullRole.id, "complianceDocument", "VIEW");
    await grantPermission(fullRole.id, "complianceDocument", "EDIT");
    await grantPermission(fullRole.id, "vehicle", "EDIT");
    const fullUser = await createUser({ tenantId: tenant.id, roleId: fullRole.id, email: `${crypto.randomUUID()}@example.test` });
    const fullSession = await makeSession(tenant.id, fullRole.id, fullUser.id);

    const { extraction: confirmed } = await reviewDocumentExtraction(fullSession, extraction.id, decisions);
    expect(confirmed.status).toBe("CONFIRMED");
    const updatedVehicle = await prisma.vehicle.findUniqueOrThrow({ where: { id: vehicle.id } });
    expect(updatedVehicle.nextServiceDate).not.toBeNull();
    expect(updatedVehicle.odometerReading).not.toBeNull();
  });

  it("a fuel receipt is stored and reviewable with no forced vehicle field write-back", async () => {
    const tenant = await createTenant();
    const vehicle = await createVehicle(tenant.id);
    const session = await sessionWithComplianceEdit(tenant.id);
    const document = await createComplianceDocument({ tenantId: tenant.id, ownerType: "VEHICLE", vehicleId: vehicle.id, documentType: "FUEL_RECEIPT" });
    const mediaAsset = await uploadMediaAsset({
      tenantId: tenant.id,
      actorUserId: session.userId,
      ownerType: "COMPLIANCE_DOCUMENT",
      ownerId: document.id,
      fileName: "fuel-receipt.jpg",
      contentType: "image/jpeg",
      data: await fakeImageBytes(11),
      idempotencyKey: crypto.randomUUID(),
    });
    const extraction = await queueDocumentExtraction(session, mediaAsset.id);
    expect(extraction.documentClass).toBe("FUEL_RECEIPT");

    const decisions = Object.fromEntries((extraction.extractedFields as unknown as { key: string }[]).map((f) => [f.key, { decision: "CONFIRM" as const }]));
    const { extraction: confirmed, authoritativeChanges } = await reviewDocumentExtraction(session, extraction.id, decisions);
    expect(confirmed.status).toBe("CONFIRMED");
    expect(authoritativeChanges).toEqual({ receiptReference: expect.any(String) });

    const unchangedVehicle = await prisma.vehicle.findUniqueOrThrow({ where: { id: vehicle.id } });
    expect(unchangedVehicle.odometerReading).toBeNull();
  });
});
