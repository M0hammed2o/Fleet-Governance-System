import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import bcrypt from "bcryptjs";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../../generated/prisma/client";
import {
  PILOT_EMAIL_DOMAIN,
  PILOT_EXPECTED_COUNTS,
  PILOT_TENANT_ID,
  PILOT_TENANT_NAME,
  PILOT_TENANT_SLUG,
  assertNonDeliverablePilotEmail,
  assertPilotDatabaseSafety,
  assertPilotTenantIdentity,
} from "./pilot-safety";
import { SYNTHETIC_BIOMETRIC_LABEL } from "../facial-verification/contracts";

const FIXED_NOW = new Date("2026-08-01T08:00:00.000Z");
const STORAGE_LOCAL_PATH = process.env.STORAGE_LOCAL_PATH || "./.data/media";

const PILOT_ROLES = [
  ["Company Administrator", "administrator"],
  ["Dispatch and Logistics Officer", "dispatch"],
  ["Gate Security Officer", "security.officer"],
  ["Security Supervisor / Approving Manager", "approving.manager"],
  ["Accountant / Finance and Compliance Officer", "finance.reviewer"],
  ["Fleet and GPS Manager", "fleet.manager"],
  ["Internal Investigator / Auditor", "investigator"],
  ["External Reviewer", "internal.reviewer"],
  ["Executive Read-Only Viewer", "executive.viewer"],
  ["External Auditor (Case-Scoped)", "external.auditor"],
] as const;

function id(kind: string, suffix: string | number): string {
  return `pilot-${kind}-${suffix}`;
}

function pilotEmail(localPart: string): string {
  const email = `${localPart}@${PILOT_EMAIL_DOMAIN}`;
  assertNonDeliverablePilotEmail(email);
  return email;
}

export function createPilotClient(databaseUrl = process.env.DATABASE_URL): PrismaClient {
  if (!databaseUrl) throw new Error("DATABASE_URL is required for pilot operations.");
  assertPilotDatabaseSafety(databaseUrl);
  return new PrismaClient({ adapter: new PrismaPg({ connectionString: databaseUrl }) });
}

async function deletePilotFiles(storageKeys: string[]): Promise<void> {
  const root = path.resolve(process.cwd(), STORAGE_LOCAL_PATH);
  for (const storageKey of storageKeys) {
    if (!storageKey.startsWith(`${PILOT_TENANT_ID}/`)) throw new Error("Refusing to delete a non-pilot storage key.");
    const target = path.resolve(root, storageKey);
    if (!target.startsWith(`${root}${path.sep}`)) throw new Error("Refusing pilot file cleanup outside local storage root.");
    await fs.unlink(target).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== "ENOENT") throw error;
    });
    await fs.unlink(`${target}.meta.json`).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== "ENOENT") throw error;
    });
  }
}

export async function resetPilotTenant(prisma: PrismaClient): Promise<boolean> {
  const existing = await prisma.tenant.findUnique({ where: { slug: PILOT_TENANT_SLUG }, select: { id: true, slug: true, name: true } });
  if (!existing) return false;
  assertPilotTenantIdentity(existing);
  const media = await prisma.mediaAsset.findMany({ where: { tenantId: existing.id }, select: { storageKey: true } });
  await prisma.$transaction(async (tx) => {
    await tx.$executeRawUnsafe("SET LOCAL session_replication_role = replica");
    await tx.auditLog.deleteMany({ where: { tenantId: PILOT_TENANT_ID } });
    await tx.$executeRawUnsafe("SET LOCAL session_replication_role = origin");
    await tx.tenant.delete({ where: { id: PILOT_TENANT_ID } });
  });
  await deletePilotFiles(media.map((entry) => entry.storageKey));
  return true;
}

async function createSyntheticMedia(prisma: PrismaClient, ownerType: "GATE_EVENT_INSPECTION_ITEM" | "INVESTIGATION_CASE", ownerId: string, userId: string, suffix: string, investigationHold = false) {
  const contents = Buffer.from(`SYNTHETIC PILOT EVIDENCE ONLY\nFixture: ${suffix}\nNo real customer, person, vehicle or biometric data.\n`, "utf8");
  const storageKey = `${PILOT_TENANT_ID}/synthetic-${suffix}.txt`;
  const root = path.resolve(process.cwd(), STORAGE_LOCAL_PATH);
  const target = path.resolve(root, storageKey);
  if (!target.startsWith(`${root}${path.sep}`)) throw new Error("Invalid pilot storage path.");
  await fs.mkdir(path.dirname(target), { recursive: true });
  await fs.writeFile(target, contents);
  await fs.writeFile(`${target}.meta.json`, JSON.stringify({ contentType: "text/plain" }));
  return prisma.mediaAsset.create({
    data: {
      id: id("media", suffix), tenantId: PILOT_TENANT_ID, ownerType, ownerId, capturedByUserId: userId,
      capturedAt: FIXED_NOW, fileName: `synthetic-${suffix}.txt`, contentType: "text/plain", fileSizeBytes: contents.byteLength,
      storageKey, checksumSha256: crypto.createHash("sha256").update(contents).digest("hex"), idempotencyKey: `pilot:${suffix}`,
      category: ownerType === "INVESTIGATION_CASE" ? "INVESTIGATION_EVIDENCE" : "DAMAGE_EVIDENCE",
      captureMetadata: { synthetic: true, source: "phase-14a-pilot-generator" }, investigationHold,
    },
  });
}

async function createSyntheticProfileImage(
  prisma: PrismaClient,
  ownerType: "DRIVER_PORTRAIT" | "VEHICLE_IMAGE" | "STAFF_PROFILE",
  ownerId: string,
  userId: string,
  suffix: string,
) {
  // A one-pixel generated colour swatch is deliberately not a photograph of
  // a person or vehicle. It exercises private-image controls without creating
  // biometric or real-world evidence.
  const contents = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=", "base64");
  const storageKey = `${PILOT_TENANT_ID}/synthetic-${suffix}.png`;
  const root = path.resolve(process.cwd(), STORAGE_LOCAL_PATH);
  const target = path.resolve(root, storageKey);
  if (!target.startsWith(`${root}${path.sep}`)) throw new Error("Invalid pilot storage path.");
  await fs.mkdir(path.dirname(target), { recursive: true });
  await fs.writeFile(target, contents);
  await fs.writeFile(`${target}.meta.json`, JSON.stringify({ contentType: "image/png" }));
  return prisma.mediaAsset.create({ data: {
    id: id("media", suffix), tenantId: PILOT_TENANT_ID, ownerType, ownerId, capturedByUserId: userId,
    capturedAt: FIXED_NOW, fileName: `synthetic-${suffix}.png`, contentType: "image/png", fileSizeBytes: contents.byteLength,
    storageKey, checksumSha256: crypto.createHash("sha256").update(contents).digest("hex"), idempotencyKey: `pilot:${suffix}`,
    category: ownerType === "DRIVER_PORTRAIT" || ownerType === "STAFF_PROFILE" ? "DRIVER_PORTRAIT" : "VEHICLE_INSPECTION_PHOTO",
    captureMetadata: { synthetic: true, generatedColourSwatch: true, containsPerson: false, containsRealVehicle: false }, uploadStatus: "READY",
  } });
}

/**
 * WS13 — a plain-text placeholder, same "no real binary content, a tiny
 * fictional blob is enough to exercise the real upload/serve/extraction
 * path" convention as createSyntheticMedia/createSyntheticProfileImage
 * above. Backs the document/OCR review demo scenarios below.
 */
async function createSyntheticDocumentMedia(
  prisma: PrismaClient,
  ownerType: "COMPLIANCE_DOCUMENT" | "MOVEMENT_DOCUMENT",
  ownerId: string,
  userId: string,
  suffix: string,
  category: "OTHER_DOCUMENT" | "DELIVERY_DOCUMENT",
) {
  const contents = Buffer.from(
    `SYNTHETIC DOCUMENT — GENERATED TEST FIXTURE ONLY\nFixture: ${suffix}\nThis is not a real document and contains no real business, personal or vehicle data.\n`,
    "utf8",
  );
  const storageKey = `${PILOT_TENANT_ID}/synthetic-${suffix}.txt`;
  const root = path.resolve(process.cwd(), STORAGE_LOCAL_PATH);
  const target = path.resolve(root, storageKey);
  if (!target.startsWith(`${root}${path.sep}`)) throw new Error("Invalid pilot storage path.");
  await fs.mkdir(path.dirname(target), { recursive: true });
  await fs.writeFile(target, contents);
  await fs.writeFile(`${target}.meta.json`, JSON.stringify({ contentType: "text/plain" }));
  return prisma.mediaAsset.create({
    data: {
      id: id("media", suffix), tenantId: PILOT_TENANT_ID, ownerType, ownerId, capturedByUserId: userId,
      capturedAt: FIXED_NOW, fileName: `synthetic-${suffix}.txt`, contentType: "text/plain", fileSizeBytes: contents.byteLength,
      storageKey, checksumSha256: crypto.createHash("sha256").update(contents).digest("hex"), idempotencyKey: `pilot:${suffix}`,
      category, captureMetadata: { synthetic: true, source: "phase-14a-pilot-generator" }, uploadStatus: "READY",
    },
  });
}

export async function seedPilotTenant(prisma: PrismaClient): Promise<void> {
  const configuredPassword = process.env.DEMO_SEED_PASSWORD;
  if (configuredPassword && configuredPassword.length < 12) {
    throw new Error("DEMO_SEED_PASSWORD must contain at least 12 characters when supplied.");
  }
  // Verification jobs do not need to sign in. Give them an unrevealed random
  // credential so the reset remains one command without storing or logging a
  // password; an operator explicitly supplies DEMO_SEED_PASSWORD when login is
  // needed for an interactive local demonstration.
  const demoSeedPassword = configuredPassword ?? crypto.randomBytes(32).toString("base64url");
  await resetPilotTenant(prisma);
  const templateTenant = await prisma.tenant.findUnique({ where: { slug: "acme-logistics" }, select: { id: true } });
  if (!templateTenant) throw new Error("Run npm run seed first; the local role template tenant is missing.");
  const templateRoles = await prisma.role.findMany({
    where: { tenantId: templateTenant.id, name: { in: PILOT_ROLES.map(([role]) => role) } },
    include: { rolePermissions: { select: { permissionId: true } } },
  });
  if (templateRoles.length !== PILOT_ROLES.length) throw new Error("The local role template is incomplete; refusing to broaden pilot permissions.");

  await prisma.tenant.create({ data: { id: PILOT_TENANT_ID, slug: PILOT_TENANT_SLUG, name: PILOT_TENANT_NAME, timezone: "Africa/Johannesburg", subscriptionStatus: "PAST_DUE", companyRegistrationNumber: "SYNTHETIC-DEMO-0001", industry: "Synthetic logistics demonstration", contactEmail: pilotEmail("workspace"), contactPhone: "+27 00 000 0000", address: "1 Example Test Avenue, Fictional Park", departments: ["Synthetic Distribution", "Synthetic Service Operations", "Synthetic Sales"], demoWorkspace: true, demoTermsAcceptedAt: FIXED_NOW, demoDisclosureVersion: "phase18a-demo-synthetic-v1" } });
  for (const template of templateRoles) {
    const role = await prisma.role.create({ data: { id: id("role", template.name.toLowerCase().replaceAll(/[^a-z0-9]+/g, "-")), tenantId: PILOT_TENANT_ID, name: template.name, description: `${template.description ?? ""} Synthetic pilot role copied without permission expansion.`, isSystem: true } });
    await prisma.rolePermission.createMany({ data: template.rolePermissions.map(({ permissionId }) => ({ roleId: role.id, permissionId })) });
  }

  const roles = new Map((await prisma.role.findMany({ where: { tenantId: PILOT_TENANT_ID } })).map((role) => [role.name, role.id]));
  const passwordHash = await bcrypt.hash(demoSeedPassword, 12);
  for (const [roleName, localPart] of PILOT_ROLES) {
    await prisma.user.create({ data: { id: id("user", localPart), tenantId: PILOT_TENANT_ID, roleId: roles.get(roleName)!, email: pilotEmail(localPart), name: `Synthetic ${roleName}`, employeeNumber: `SYN-${localPart.toUpperCase().replaceAll(".", "-")}`, status: "ACTIVE", approvalStatus: roleName === "Gate Security Officer" ? "APPROVED" : "NOT_REQUIRED", approvalReason: roleName === "Gate Security Officer" ? "Synthetic guard approved for local demonstration duties." : null, approvedAt: roleName === "Gate Security Officer" ? FIXED_NOW : null, passwordHash } });
  }
  const users = new Map((await prisma.user.findMany({ where: { tenantId: PILOT_TENANT_ID } })).map((user) => [user.roleId, user]));
  const userFor = (roleName: string) => users.get(roles.get(roleName)!)!;
  const admin = userFor("Company Administrator");
  const dispatch = userFor("Dispatch and Logistics Officer");
  const officer = userFor("Gate Security Officer");
  const manager = userFor("Security Supervisor / Approving Manager");
  const investigator = userFor("Internal Investigator / Auditor");
  const auditor = userFor("External Auditor (Case-Scoped)");

  const north = await prisma.site.create({ data: { id: id("site", "north"), tenantId: PILOT_TENANT_ID, name: "Synthetic North Logistics Hub", address: "1 Example Test Avenue, Fictional Park" } });
  const service = await prisma.site.create({ data: { id: id("site", "service"), tenantId: PILOT_TENANT_ID, name: "Synthetic Service and Returns Yard", address: "2 Example Test Avenue, Fictional Park" } });
  const gates = await Promise.all([
    prisma.gate.create({ data: { id: id("gate", "north-main"), tenantId: PILOT_TENANT_ID, siteId: north.id, name: "Synthetic North Main Gate", direction: "BOTH" } }),
    prisma.gate.create({ data: { id: id("gate", "north-heavy"), tenantId: PILOT_TENANT_ID, siteId: north.id, name: "Synthetic Heavy Vehicle Gate", direction: "BOTH" } }),
    prisma.gate.create({ data: { id: id("gate", "service-entry"), tenantId: PILOT_TENANT_ID, siteId: service.id, name: "Synthetic Service Entry", direction: "ENTRY" } }),
    prisma.gate.create({ data: { id: id("gate", "service-exit"), tenantId: PILOT_TENANT_ID, siteId: service.id, name: "Synthetic Service Exit", direction: "EXIT" } }),
  ]);
  await prisma.user.update({ where: { id: officer.id }, data: { assignedSiteId: north.id, assignedGateId: gates[0].id, approvedByUserId: manager.id } });
  await prisma.user.create({ data: { id: id("user", "security.pending"), tenantId: PILOT_TENANT_ID, roleId: roles.get("Gate Security Officer")!, email: pilotEmail("security.pending"), name: "Synthetic Pending Security Guard", employeeNumber: "SYN-SEC-PENDING", status: "ACTIVE", approvalStatus: "PENDING", assignedSiteId: north.id, assignedGateId: gates[1].id, passwordHash } });

  const drivers = [];
  for (let index = 1; index <= 15; index += 1) {
    drivers.push(await prisma.driver.create({ data: {
      id: id("driver", index), tenantId: PILOT_TENANT_ID, employeeNumber: index === 3 ? null : `SYN-D${String(index).padStart(3, "0")}`,
      name: `Synthetic Driver ${String(index).padStart(2, "0")}`, contactEmail: index === 3 ? null : pilotEmail(`driver.${String(index).padStart(2, "0")}`),
      department: index <= 8 ? "Synthetic Distribution" : "Synthetic Service Operations", licenceNumber: `SYN-LIC-${String(index).padStart(4, "0")}`,
      licenceClass: index <= 10 ? "C1" : "EC", licenceIssueDate: new Date("2022-01-15T00:00:00.000Z"), licenceExpiry: index === 2 ? new Date("2026-08-25T00:00:00.000Z") : index === 3 ? new Date("2026-07-01T00:00:00.000Z") : new Date("2028-12-31T00:00:00.000Z"), pdpNumber: `SYN-PDP-${String(index).padStart(4, "0")}`,
      pdpStatus: index === 3 ? "EXPIRED" : "VALID", pdpExpiry: index === 2 ? new Date("2026-08-30T00:00:00.000Z") : index === 3 ? new Date("2026-06-30T00:00:00.000Z") : new Date("2028-06-30T00:00:00.000Z"), authorisedVehicleClasses: [index <= 10 ? "LIGHT_COMMERCIAL" : "TRUCK"],
      restrictions: "SYNTHETIC PILOT RECORD — not a real person", facialVerificationEnrolled: false,
    } }));
  }

  // These bytes are an explicit non-biometric sentinel. They are not an
  // image, descriptor, embedding, or material derived from a person. The
  // simulator only needs an enrolled lifecycle row and never decrypts it.
  const syntheticSentinel = Buffer.from("NOT-A-BIOMETRIC-TEMPLATE", "utf8");
  const syntheticIv = Buffer.from("SYNTHETIC-IV", "utf8");
  const syntheticTag = Buffer.from("SYNTHETIC-AUTH-TAG", "utf8");
  const activeSyntheticTemplate = await prisma.driverFacialTemplate.create({
    data: {
      id: id("facial-template", "active"),
      tenantId: PILOT_TENANT_ID,
      driverId: drivers[0].id,
      templateCiphertext: syntheticSentinel,
      templateIv: syntheticIv,
      templateAuthTag: syntheticTag,
      encryptionKeyId: "synthetic-sentinel-no-key",
      templateVersion: "synthetic-non-biometric-sentinel-v1",
      modelVersion: "no-model-simulator-v1",
      version: 1,
      providerId: "genbridge-local-biometric-simulator",
      synthetic: true,
      syntheticDisclosure: SYNTHETIC_BIOMETRIC_LABEL,
      consentAcknowledgedAt: FIXED_NOW,
      lawfulAuthority: "CONSENT",
      noticeVersion: "phase17a-synthetic-pilot-v1",
      retentionPolicyVersion: "phase17a-synthetic-pilot-v1",
      enrolledByUserId: admin.id,
      enrolledAt: FIXED_NOW,
    },
  });
  await prisma.driver.update({
    where: { id: drivers[0].id },
    data: {
      facialVerificationEnrolled: true,
      facialVerificationProvider: "genbridge-local-biometric-simulator",
      facialVerificationEnrolledAt: FIXED_NOW,
    },
  });
  const revokedSyntheticTemplate = await prisma.driverFacialTemplate.create({
    data: {
      id: id("facial-template", "revoked"),
      tenantId: PILOT_TENANT_ID,
      driverId: drivers[2].id,
      templateCiphertext: syntheticSentinel,
      templateIv: syntheticIv,
      templateAuthTag: syntheticTag,
      encryptionKeyId: "synthetic-sentinel-no-key",
      templateVersion: "synthetic-non-biometric-sentinel-v1",
      modelVersion: "no-model-simulator-v1",
      version: 1,
      providerId: "genbridge-local-biometric-simulator",
      synthetic: true,
      syntheticDisclosure: SYNTHETIC_BIOMETRIC_LABEL,
      status: "REVOKED",
      consentAcknowledgedAt: FIXED_NOW,
      lawfulAuthority: "CONSENT",
      noticeVersion: "phase17a-synthetic-pilot-v1",
      retentionPolicyVersion: "phase17a-synthetic-pilot-v1",
      enrolledByUserId: admin.id,
      enrolledAt: FIXED_NOW,
      revokedByUserId: admin.id,
      revokedAt: new Date(FIXED_NOW.getTime() + 60_000),
      revokedReason: "Deterministic revoked-enrolment rehearsal fixture.",
    },
  });

  const vehicles = [];
  for (let index = 1; index <= 15; index += 1) {
    const trailer = index >= 14;
    const category = index <= 2 ? "TRUCK" : index === 3 ? "SALES_REPRESENTATIVE" : index === 4 ? "PASSENGER" : index === 5 ? "BAKKIE_PICKUP" : index === 6 ? "VAN" : index === 7 ? "PLANT_EQUIPMENT" : index === 8 ? "OTHER" : index > 13 ? "TRAILER" : index > 10 ? "TRUCK" : "LIGHT_COMMERCIAL";
    vehicles.push(await prisma.vehicle.create({ data: {
      id: id("vehicle", index), tenantId: PILOT_TENANT_ID, fleetNumber: `SYN-FLT-${String(index).padStart(3, "0")}`,
      registrationNumber: `SYN${String(index).padStart(3, "0")}GP`, vin: `SYNTHETICVIN${String(index).padStart(5, "0")}`,
      make: "Synthetic Motors", model: trailer ? "Test Trailer" : category === "TRUCK" ? "Test Truck" : category === "SALES_REPRESENTATIVE" ? "Test Sales Hatch" : "Test Utility", year: 2025,
      colour: "White", category, ownership: index === 3 ? "LEASED" : "OWNED", fuelType: trailer ? null : index === 4 ? "PETROL" : "DIESEL", department: index === 3 ? "Synthetic Sales" : index <= 8 ? "Synthetic Distribution" : "Synthetic Service Operations",
      carryingCapacityTonnes: category === "TRUCK" ? (index === 1 ? 8 : index === 2 ? 18 : 12) : null, tankCapacityLitres: trailer ? null : 80, odometerReading: trailer ? null : 10000 + index * 100, serviceIntervalKm: trailer ? null : 15000, nextServiceOdometer: trailer ? null : 25000, nextServiceDate: trailer ? null : new Date("2027-02-01T00:00:00.000Z"),
      fuelLevelPercent: trailer ? null : 75, assignedDriverId: trailer || index === 3 ? null : drivers[index - 1].id,
      licenceDiscExpiry: index === 2 ? new Date("2026-08-28T00:00:00.000Z") : new Date("2028-12-31T00:00:00.000Z"), roadworthyExpiry: new Date("2028-06-30T00:00:00.000Z"), insuranceExpiry: new Date("2028-09-30T00:00:00.000Z"),
      gpsProvider: trailer ? null : "synthetic", gpsDeviceReference: trailer ? null : `SYN-TRACK-${index}`, gpsStatus: index === 7 ? "INACTIVE" : trailer ? "UNKNOWN" : "ACTIVE",
      gpsLastCommunicationAt: index === 7 ? new Date("2026-07-20T08:00:00.000Z") : trailer ? null : FIXED_NOW,
      baselineConditionNotes: "SYNTHETIC PILOT VEHICLE — no real asset", operationalStatus: index === 3 ? "WORKSHOP_LOCKOUT" : "OPERATIONAL",
    } }));
  }

  await prisma.driverVehicleAssignment.createMany({ data: vehicles.slice(0, 13).filter((vehicle) => vehicle.assignedDriverId).map((vehicle, index) => ({ id: id("assignment", index + 1), tenantId: PILOT_TENANT_ID, driverId: vehicle.assignedDriverId!, vehicleId: vehicle.id, effectiveFrom: new Date(FIXED_NOW.getTime() - (30 - index) * 86_400_000), status: "ACTIVE", reason: "Deterministic synthetic demo fleet allocation.", assignedByUserId: admin.id })) });
  const driverProfile = await createSyntheticProfileImage(prisma, "DRIVER_PORTRAIT", drivers[0].id, admin.id, "driver-profile-colour-swatch");
  await prisma.driver.update({ where: { id: drivers[0].id }, data: { portraitMediaAssetId: driverProfile.id } });
  const vehicleProfile = await createSyntheticProfileImage(prisma, "VEHICLE_IMAGE", vehicles[0].id, admin.id, "vehicle-profile-colour-swatch");
  await prisma.vehicle.update({ where: { id: vehicles[0].id }, data: { imageMediaAssetId: vehicleProfile.id } });
  const staffProfile = await createSyntheticProfileImage(prisma, "STAFF_PROFILE", officer.id, admin.id, "staff-profile-colour-swatch");
  await prisma.user.update({ where: { id: officer.id }, data: { profileMediaAssetId: staffProfile.id } });
  await prisma.tenantOnboarding.create({ data: { id: id("onboarding", 1), tenantId: PILOT_TENANT_ID, currentStep: 8, completedSections: ["company", "fleet", "sites", "vehicles", "drivers", "staff", "assignments", "review"], declaredFleetSize: 18, fleetComposition: { TRUCK: 5, BAKKIE_PICKUP: 1, VAN: 1, PASSENGER: 1, SALES_REPRESENTATIVE: 1, TRAILER: 2, PLANT_EQUIPMENT: 1, OTHER: 1, LIGHT_COMMERCIAL: 5 }, completedAt: FIXED_NOW } });

  await prisma.trackerVehicleMapping.createMany({
    data: vehicles.slice(0, 13).map((vehicle, offset) => ({
      id: id("tracker-mapping", offset + 1),
      tenantId: PILOT_TENANT_ID,
      vehicleId: vehicle.id,
      providerId: "synthetic",
      providerAssetId: `SYN-TRACK-${offset + 1}`,
      source: "SYNTHETIC",
      effectiveFrom: FIXED_NOW,
      reason: "Deterministic Phase 15A synthetic-pilot mapping; never a live provider assignment.",
      createdByUserId: admin.id,
    })),
  });

  for (const [index, driver] of drivers.entries()) {
    await prisma.complianceDocument.create({ data: { id: id("document", `driver-${driver.id}`), tenantId: PILOT_TENANT_ID, ownerType: "DRIVER", driverId: driver.id, documentType: "DRIVER_LICENCE", documentNumber: `SYN-${driver.employeeNumber ?? `MISSING-${index + 1}`}`, issuer: "Synthetic Licensing Authority", expiryDate: index === 1 ? new Date("2026-08-25T00:00:00.000Z") : index === 2 ? new Date("2026-07-01T00:00:00.000Z") : new Date("2028-12-31T00:00:00.000Z"), verificationStatus: "VERIFIED", verifiedById: admin.id, verifiedAt: FIXED_NOW, notes: "Synthetic UAT document; no real attachment." } });
  }
  for (const [index, vehicle] of vehicles.entries()) {
    await prisma.complianceDocument.create({ data: { id: id("document", `vehicle-${vehicle.id}`), tenantId: PILOT_TENANT_ID, ownerType: "VEHICLE", vehicleId: vehicle.id, documentType: "VEHICLE_LICENCE", documentNumber: `SYN-${vehicle.registrationNumber}`, issuer: "Synthetic Licensing Authority", expiryDate: index === 1 ? new Date("2026-08-28T00:00:00.000Z") : new Date("2028-12-31T00:00:00.000Z"), verificationStatus: "VERIFIED", verifiedById: admin.id, verifiedAt: FIXED_NOW, notes: "Synthetic UAT document; no real attachment." } });
  }

  const template = await prisma.inspectionTemplate.create({ data: { id: id("inspection", "template"), tenantId: PILOT_TENANT_ID, name: "Synthetic Pilot Gate Inspection", description: "Synthetic Phase 14A checklist", isSystem: true } });
  const inspectionItems = await Promise.all([
    prisma.inspectionItem.create({ data: { id: id("inspection", "condition"), templateId: template.id, section: "EXTERIOR_CONDITION", label: "Synthetic exterior condition", sortOrder: 1, defaultExceptionSeverity: "HIGH", requiresSupervisorApprovalOnFail: true } }),
    prisma.inspectionItem.create({ data: { id: id("inspection", "odometer"), templateId: template.id, section: "OPERATIONAL_INFO", label: "Synthetic odometer", sortOrder: 2, responseType: "READING", unit: "km" } }),
    prisma.inspectionItem.create({ data: { id: id("inspection", "cargo"), templateId: template.id, section: "LOAD_VERIFICATION", label: "Synthetic cargo and equipment", sortOrder: 3, defaultExceptionSeverity: "HIGH", requiresSupervisorApprovalOnFail: true } }),
  ]);
  const conditionType = await prisma.exceptionType.create({ data: { id: id("exception-type", "condition"), tenantId: PILOT_TENANT_ID, code: "SYN_CONDITION", label: "Synthetic vehicle-condition failure", defaultSeverity: "HIGH", defaultOutcomeAction: "WORKSHOP_LOCKOUT", requiresSupervisorApproval: true, isSystem: true } });
  const discrepancyType = await prisma.exceptionType.create({ data: { id: id("exception-type", "discrepancy"), tenantId: PILOT_TENANT_ID, code: "SYN_RECON", label: "Synthetic reconciliation discrepancy", defaultSeverity: "HIGH", defaultOutcomeAction: "MANUAL_REVIEW", requiresSupervisorApproval: true, isSystem: true } });

  const scenarioNames = ["normal-return", "late-return", "condition-failure", "cargo-discrepancy", "fuel-discrepancy", "odometer-discrepancy", "tracker-unavailable", "gate-override", "unauthorised-attempt"];
  const movements = [];
  for (let index = 0; index < scenarioNames.length; index += 1) {
    const scenario = scenarioNames[index];
    const completed = index < 6 || scenario === "gate-override";
    movements.push(await prisma.movementAuthorisation.create({ data: {
      id: id("movement", scenario), tenantId: PILOT_TENANT_ID, siteId: north.id, vehicleId: vehicles[index].id, driverId: drivers[index].id,
      movementType: index % 2 === 0 ? "DELIVERY" : "COLLECTION", purpose: `SYNTHETIC PILOT SCENARIO: ${scenario}`,
      destination: "Synthetic Customer, Example Test District", expectedDepartureAt: new Date(FIXED_NOW.getTime() - 4 * 3_600_000), expectedReturnAt: new Date(FIXED_NOW.getTime() + 4 * 3_600_000),
      expectedDistanceKm: 80, approvedCargoSummary: "Synthetic sealed test cargo", senderName: "Synthetic Dispatch", recipientName: "Synthetic Recipient",
      referenceCode: `SYNPILOT${String(index + 1).padStart(3, "0")}`, requesterUserId: dispatch.id,
      approverUserId: scenario === "unauthorised-attempt" ? null : manager.id, status: scenario === "unauthorised-attempt" ? "SUBMITTED" : scenario === "condition-failure" ? "IN_PROGRESS" : completed ? "COMPLETED" : "APPROVED",
      approvalComments: scenario === "unauthorised-attempt" ? null : "Approved for synthetic UAT only.",
    } }));
  }

  const eventPairs = new Map<string, { departureId: string; returnId: string }>();
  for (let index = 0; index < 6; index += 1) {
    const movement = movements[index];
    const scenario = scenarioNames[index];
    const departure = await prisma.gateEvent.create({ data: { id: id("gate-event", `${scenario}-out`), tenantId: PILOT_TENANT_ID, siteId: north.id, gateId: gates[0].id, direction: "EXIT", vehicleId: movement.vehicleId, driverId: movement.driverId, movementAuthorisationId: movement.id, securityOfficerUserId: officer.id, inspectionTemplateId: template.id, status: "COMPLETED", identityVerificationResult: "SYNTHETIC_MANUAL_VERIFIED", identityVerifiedAt: new Date(FIXED_NOW.getTime() - 3 * 3_600_000), startedAt: new Date(FIXED_NOW.getTime() - 3 * 3_600_000), completedAt: new Date(FIXED_NOW.getTime() - 2.8 * 3_600_000), decision: "CLEARED", decisionByUserId: officer.id, decisionAt: new Date(FIXED_NOW.getTime() - 2.8 * 3_600_000), decisionReason: "Synthetic pilot departure checks complete." } });
    const returnOffsetHours = scenario === "late-return" ? 6 : 3;
    const returnEvent = await prisma.gateEvent.create({ data: { id: id("gate-event", `${scenario}-in`), tenantId: PILOT_TENANT_ID, siteId: north.id, gateId: gates[0].id, direction: "ENTRY", vehicleId: movement.vehicleId, driverId: movement.driverId, movementAuthorisationId: movement.id, securityOfficerUserId: officer.id, inspectionTemplateId: template.id, status: scenario === "condition-failure" ? "DENIED" : "COMPLETED", identityVerificationResult: "SYNTHETIC_MANUAL_VERIFIED", identityVerifiedAt: new Date(FIXED_NOW.getTime() + returnOffsetHours * 3_600_000), startedAt: new Date(FIXED_NOW.getTime() + returnOffsetHours * 3_600_000), completedAt: new Date(FIXED_NOW.getTime() + (returnOffsetHours + 0.2) * 3_600_000), decision: scenario === "condition-failure" ? "DENIED" : "CLEARED", decisionByUserId: scenario === "condition-failure" ? manager.id : officer.id, decisionAt: new Date(FIXED_NOW.getTime() + (returnOffsetHours + 0.2) * 3_600_000), decisionReason: scenario === "condition-failure" ? "Synthetic safety defect requires corrective action." : "Synthetic return checks complete." } });
    eventPairs.set(scenario, { departureId: departure.id, returnId: returnEvent.id });
    await prisma.gateEventInspectionItem.createMany({ data: [
      { id: id("inspection-result", `${scenario}-out-condition`), tenantId: PILOT_TENANT_ID, gateEventId: departure.id, inspectionItemId: inspectionItems[0].id, outcome: "PASS", recordedByUserId: officer.id, recordedAt: departure.completedAt! },
      { id: id("inspection-result", `${scenario}-in-condition`), tenantId: PILOT_TENANT_ID, gateEventId: returnEvent.id, inspectionItemId: inspectionItems[0].id, outcome: scenario === "condition-failure" ? "FAIL" : "PASS", comment: scenario === "condition-failure" ? "Synthetic tyre-sidewall defect observed." : null, exceptionSeverity: scenario === "condition-failure" ? "HIGH" : null, supervisorApprovalRequired: scenario === "condition-failure", recordedByUserId: officer.id, recordedAt: returnEvent.completedAt! },
    ] });
  }

  const overrideMovement = movements[scenarioNames.indexOf("gate-override")];
  for (const [suffix, direction, offset] of [["out", "EXIT", -2], ["in", "ENTRY", 2]] as const) {
    const overrideEvent = await prisma.gateEvent.create({ data: { id: id("gate-event", `gate-override-${suffix}`), tenantId: PILOT_TENANT_ID, siteId: north.id, gateId: gates[0].id, direction, vehicleId: overrideMovement.vehicleId, driverId: overrideMovement.driverId, movementAuthorisationId: overrideMovement.id, securityOfficerUserId: officer.id, inspectionTemplateId: template.id, status: "COMPLETED", identityVerificationResult: "SYNTHETIC_MANUAL_VERIFIED", identityVerifiedAt: new Date(FIXED_NOW.getTime() + offset * 3_600_000), startedAt: new Date(FIXED_NOW.getTime() + offset * 3_600_000), completedAt: new Date(FIXED_NOW.getTime() + (offset + 0.2) * 3_600_000), decision: "CLEARED", decisionByUserId: manager.id, decisionAt: new Date(FIXED_NOW.getTime() + (offset + 0.2) * 3_600_000), decisionReason: "Synthetic authorised override with compulsory reason and independent manager attribution." } });
    await prisma.gateEventInspectionItem.create({ data: { id: id("inspection-result", `gate-override-${suffix}-condition`), tenantId: PILOT_TENANT_ID, gateEventId: overrideEvent.id, inspectionItemId: inspectionItems[0].id, outcome: "UNABLE_TO_VERIFY", comment: "Synthetic override retained for human review.", exceptionSeverity: "MEDIUM", supervisorApprovalRequired: true, recordedByUserId: officer.id, recordedAt: overrideEvent.completedAt! } });
  }

  const biometricAttemptSpecs = [
    ["success", "normal-return", "MATCH", "PASSED", 0.91, null],
    ["non-match", "late-return", "NO_MATCH", "PASSED", 0.31, "NON_MATCH"],
    ["liveness-failure", "condition-failure", "LIVENESS_FAILED", "FAILED", null, "LIVENESS_FAILED"],
    ["provider-unavailable", "cargo-discrepancy", "PROVIDER_UNAVAILABLE", "NOT_REQUIRED", null, "PROVIDER_OUTAGE"],
  ] as const;
  for (const [suffix, scenario, result, livenessResult, confidenceScore, safeErrorCode] of biometricAttemptSpecs) {
    const gateEventId = eventPairs.get(scenario)!.departureId;
    await prisma.facialVerificationAttempt.create({
      data: {
        id: id("facial-attempt", suffix),
        tenantId: PILOT_TENANT_ID,
        gateEventId,
        driverId: drivers[scenarioNames.indexOf(scenario)].id,
        templateId: scenario === "condition-failure" ? revokedSyntheticTemplate.id : scenario === "normal-return" ? activeSyntheticTemplate.id : null,
        result,
        idempotencyKey: `pilot:biometric:${suffix}`,
        requestReceivedAt: FIXED_NOW,
        confidenceScore,
        threshold: 0.55,
        templateVersion: scenario === "normal-return" ? activeSyntheticTemplate.templateVersion : null,
        modelVersion: "no-model-simulator-v1",
        providerId: "genbridge-local-biometric-simulator",
        providerVersion: "phase17a-v1",
        policyVersion: "synthetic-policy-v1",
        synthetic: true,
        syntheticDisclosure: SYNTHETIC_BIOMETRIC_LABEL,
        safeErrorCode,
        livenessResult,
        source: "ON_DEVICE",
        gateId: gates[0].id,
        deviceLabel: "synthetic-no-camera",
        securityOfficerUserId: officer.id,
        attemptedAt: FIXED_NOW,
      },
    });
  }
  await prisma.manualFacialVerificationFallback.create({
    data: {
      id: id("manual-fallback", "approved"),
      tenantId: PILOT_TENANT_ID,
      driverId: overrideMovement.driverId,
      reason: "Synthetic document and existing driver record inspected; independent approval required.",
      requestedByUserId: officer.id,
      approvedByUserId: manager.id,
      status: "APPROVED",
      relatedGateEventId: id("gate-event", "gate-override-out"),
      requestedAt: FIXED_NOW,
      resolvedAt: new Date(FIXED_NOW.getTime() + 60_000),
    },
  });

  const conditionResultId = id("inspection-result", "condition-failure-in-condition");
  const conditionException = await prisma.exception.create({ data: { id: id("exception", "condition"), tenantId: PILOT_TENANT_ID, gateEventId: eventPairs.get("condition-failure")!.returnId, inspectionResultId: conditionResultId, exceptionTypeId: conditionType.id, description: "Synthetic safety defect; vehicle held for authorised correction.", severity: "HIGH", requiresSupervisorApproval: true, outcomeAction: "WORKSHOP_LOCKOUT", raisedByUserId: officer.id, raisedAt: FIXED_NOW } });
  await prisma.exception.update({ where: { id: conditionException.id }, data: { resolvedByUserId: manager.id, resolvedAt: new Date(FIXED_NOW.getTime() + 3_600_000), resolutionNotes: "Synthetic corrective inspection recorded and independently reviewed." } });
  const conditionMedia = await createSyntheticMedia(prisma, "GATE_EVENT_INSPECTION_ITEM", conditionResultId, officer.id, "condition-defect");
  await prisma.gateEventInspectionItem.update({ where: { id: conditionResultId }, data: { evidenceMediaAssetId: conditionMedia.id } });
  const cargoResult = await prisma.gateEventInspectionItem.create({ data: { id: id("inspection-result", "cargo-discrepancy-in-cargo"), tenantId: PILOT_TENANT_ID, gateEventId: eventPairs.get("cargo-discrepancy")!.returnId, inspectionItemId: inspectionItems[2].id, outcome: "FAIL", comment: "Synthetic sealed-cargo count differs from departure record.", exceptionSeverity: "HIGH", supervisorApprovalRequired: true, recordedByUserId: officer.id, recordedAt: FIXED_NOW } });
  const cargoMedia = await createSyntheticMedia(prisma, "GATE_EVENT_INSPECTION_ITEM", cargoResult.id, officer.id, "cargo-discrepancy");
  await prisma.gateEventInspectionItem.update({ where: { id: cargoResult.id }, data: { evidenceMediaAssetId: cargoMedia.id } });

  for (const [scenario, category, departureOdometer, returnOdometer, departureFuel, returnFuel] of [
    ["normal-return", null, 10100, 10180, 80, 72], ["late-return", null, 10200, 10280, 75, 68],
    ["cargo-discrepancy", "CARGO_AND_LOAD", 10400, 10480, 78, 70], ["fuel-discrepancy", "FUEL", 10500, 10580, 90, 50],
    ["odometer-discrepancy", "ODOMETER", 10600, 10880, 82, 74],
  ] as const) {
    const movement = movements[scenarioNames.indexOf(scenario)];
    const pair = eventPairs.get(scenario)!;
    const reconciliation = await prisma.reconciliation.create({ data: { id: id("reconciliation", scenario), tenantId: PILOT_TENANT_ID, movementAuthorisationId: movement.id, departureGateEventId: pair.departureId, returnGateEventId: pair.returnId, departureOdometer, returnOdometer, kmTravelled: returnOdometer - departureOdometer, departureFuelPercent: departureFuel, returnFuelPercent: returnFuel, fuelDeltaPercent: returnFuel - departureFuel, status: category ? "OPEN" : "NO_DISCREPANCIES" } });
    if (category) {
      const linked = await prisma.exception.create({ data: { id: id("exception", scenario), tenantId: PILOT_TENANT_ID, gateEventId: pair.returnId, inspectionResultId: scenario === "cargo-discrepancy" ? cargoResult.id : null, exceptionTypeId: discrepancyType.id, description: `Synthetic ${category.toLowerCase().replaceAll("_", " ")} discrepancy requiring neutral human review.`, severity: "HIGH", requiresSupervisorApproval: true, outcomeAction: "MANUAL_REVIEW", raisedByUserId: officer.id, raisedAt: FIXED_NOW } });
      await prisma.reconciliationDiscrepancy.create({ data: { id: id("discrepancy", scenario), tenantId: PILOT_TENANT_ID, reconciliationId: reconciliation.id, category, severity: "HIGH", description: "Synthetic comparison difference; this is not proof of wrongdoing.", departureValue: category === "FUEL" ? `${departureFuel}%` : `${departureOdometer}`, returnValue: category === "FUEL" ? `${returnFuel}%` : `${returnOdometer}`, deltaValue: category === "FUEL" ? returnFuel - departureFuel : returnOdometer - departureOdometer, linkedExceptionId: linked.id } });
    }
  }
  await prisma.telematicsEvent.createMany({ data: [
    {
      id: id("telematics", "mock-current"), tenantId: PILOT_TENANT_ID, vehicleId: vehicles[0].id,
      source: "SYNTHETIC", latitude: -26.2041, longitude: 28.0473, speedKmh: 0, ignitionOn: false,
      odometerKm: 10180, recordedAt: FIXED_NOW, providerReference: "SYNTHETIC-MOCK-CURRENT",
      trackerMappingId: id("tracker-mapping", 1), providerId: "synthetic", providerEventId: "pilot-current",
      collectionMethod: "SIMULATOR", receivedAt: FIXED_NOW, normalizedAt: FIXED_NOW, freshness: "FRESH",
      mappingState: "MAPPED", confidenceLimitations: "Synthetic fixture; not observed from a real vehicle.", isSynthetic: true,
    },
    {
      id: id("telematics", "mock-mismatch"), tenantId: PILOT_TENANT_ID, vehicleId: vehicles[5].id,
      source: "SYNTHETIC", latitude: -26.2, longitude: 28.04, speedKmh: 0, ignitionOn: false,
      odometerKm: 10700, recordedAt: FIXED_NOW, providerReference: "SYNTHETIC-MOCK-MISMATCH",
      trackerMappingId: id("tracker-mapping", 6), providerId: "synthetic", providerEventId: "pilot-mismatch",
      collectionMethod: "SIMULATOR", receivedAt: FIXED_NOW, normalizedAt: FIXED_NOW, freshness: "FRESH",
      mappingState: "MAPPED", confidenceLimitations: "Synthetic fixture; not observed from a real vehicle.", isSynthetic: true,
    },
  ] });
  await prisma.manualGpsConfirmation.create({ data: { id: id("gps", "unavailable"), tenantId: PILOT_TENANT_ID, vehicleId: vehicles[6].id, reason: "Synthetic tracker unavailable; manual confirmation required.", positionDescription: "Synthetic dispatch yard — unverified by provider", requestedByUserId: dispatch.id, requestedAt: FIXED_NOW, status: "PENDING" } });

  await prisma.tenantInvestigationSettings.create({ data: { id: id("investigation", "settings"), tenantId: PILOT_TENANT_ID, casePrefix: "SYN" } });
  const closedCase = await prisma.investigationCase.create({ data: { id: id("case", "closed"), tenantId: PILOT_TENANT_ID, caseNumber: "SYN-2026-000001", title: "Synthetic cargo discrepancy review", description: "Synthetic allegation requiring fair, documented review; not a statement of fact.", source: "RECONCILIATION_DISCREPANCY", category: "DATA_INTEGRITY", priority: "HIGH", status: "CLOSED", outcome: "INCONCLUSIVE", confidentiality: "RESTRICTED", reportingPersonUserId: officer.id, assignedInvestigatorUserId: investigator.id, caseOwnerUserId: manager.id, createdByUserId: manager.id, submittedAt: new Date("2026-08-01T08:30:00.000Z"), triagedAt: new Date("2026-08-01T09:00:00.000Z"), closedAt: new Date("2026-08-02T12:00:00.000Z"), closedByUserId: manager.id, evidenceHoldActive: true } });
  const unrelatedCase = await prisma.investigationCase.create({ data: { id: id("case", "unrelated"), tenantId: PILOT_TENANT_ID, caseNumber: "SYN-2026-000002", title: "Synthetic unrelated restricted review", description: "Must remain invisible to case-scoped external auditors.", source: "MANUAL_CONCERN", category: "OTHER", priority: "MEDIUM", status: "TRIAGE", confidentiality: "HIGHLY_RESTRICTED", caseOwnerUserId: manager.id, createdByUserId: manager.id, submittedAt: FIXED_NOW, evidenceHoldActive: true } });
  await prisma.investigationSubject.create({ data: { id: id("subject", "witness"), tenantId: PILOT_TENANT_ID, caseId: closedCase.id, role: "WITNESS", contractorName: "Synthetic Witness", notes: "Fictional UAT party", explanationResponse: "Synthetic contemporaneous explanation retained separately from findings.", explanationRespondedAt: FIXED_NOW, createdByUserId: investigator.id } });
  await prisma.investigationNote.create({ data: { id: id("note", "restricted"), tenantId: PILOT_TENANT_ID, caseId: closedCase.id, authorUserId: investigator.id, confidentiality: "RESTRICTED", content: "Synthetic restricted note; excluded from external-auditor views." } });
  const finding = await prisma.investigationFinding.create({ data: { id: id("finding", "closed-v1"), tenantId: PILOT_TENANT_ID, caseId: closedCase.id, version: 1, executiveSummary: "Synthetic evidence was insufficient for a definitive conclusion.", detailedFindings: "Neutral synthetic review considered the discrepancy, response and evidence.", subjectResponseSummary: "Synthetic response was retained and considered.", outcome: "INCONCLUSIVE", recommendations: "Review synthetic cargo-control process.", status: "APPROVED", createdByUserId: investigator.id, createdAt: FIXED_NOW, submittedByUserId: investigator.id, submittedAt: new Date("2026-08-02T10:00:00.000Z") } });
  await prisma.investigationApproval.create({ data: { id: id("approval", "closed-v1"), tenantId: PILOT_TENANT_ID, caseId: closedCase.id, findingId: finding.id, action: "APPROVE", actorUserId: manager.id, reason: "Independent synthetic UAT approval.", createdAt: new Date("2026-08-02T11:00:00.000Z") } });
  const investigationMedia = await createSyntheticMedia(prisma, "INVESTIGATION_CASE", closedCase.id, investigator.id, "investigation-evidence", true);
  await prisma.investigationEvidenceLink.create({ data: { id: id("evidence-link", 1), tenantId: PILOT_TENANT_ID, caseId: closedCase.id, evidenceNumber: 1, mediaAssetId: investigationMedia.id, description: "Synthetic cargo comparison document", relevance: "Demonstrates evidence hold and case-scoped access.", confidentiality: "RESTRICTED", addedByUserId: investigator.id, addedAt: FIXED_NOW } });
  await prisma.investigationChronologyEvent.createMany({ data: [
    { id: id("chronology", 1), tenantId: PILOT_TENANT_ID, caseId: closedCase.id, eventType: "CASE_TRIAGED", description: "Synthetic case triaged.", actorUserId: manager.id, occurredAt: new Date("2026-08-01T09:00:00.000Z") },
    { id: id("chronology", 2), tenantId: PILOT_TENANT_ID, caseId: closedCase.id, eventType: "FINDING_APPROVED", description: "Synthetic finding independently approved.", actorUserId: manager.id, occurredAt: new Date("2026-08-02T11:00:00.000Z") },
    { id: id("chronology", 3), tenantId: PILOT_TENANT_ID, caseId: closedCase.id, eventType: "CASE_CLOSED", description: "Synthetic case closed; evidence hold remains active.", actorUserId: manager.id, occurredAt: new Date("2026-08-02T12:00:00.000Z") },
  ] });
  await prisma.externalAuditorAccessGrant.create({ data: { id: id("auditor-grant", 1), tenantId: PILOT_TENANT_ID, externalAuditorUserId: auditor.id, grantedByUserId: admin.id, reason: "Synthetic time-limited UAT access", canDownloadReport: true, canDownloadEvidence: true, startAt: new Date("2026-08-01T00:00:00.000Z"), expiresAt: new Date("2030-01-01T00:00:00.000Z"), cases: { create: { id: id("auditor-grant-case", 1), caseId: closedCase.id } } } });

  // --- WS13: Document Centre / OCR review demo scenarios ------------------
  // Deterministic fixtures covering every extraction status and document
  // class the review UI needs to demonstrate, all clearly SYNTHETIC. Reuses
  // the two ComplianceDocument rows already created above for drivers[0]
  // (DRIVER_LICENCE) and vehicles[0] (VEHICLE_LICENCE) where a scenario
  // wants an *existing* document with a fresh extraction attached, and
  // creates new ones where a distinct document (PDP, ROADWORTHY_CERTIFICATE,
  // SERVICE_INVOICE, FUEL_RECEIPT, OTHER) is the point of the scenario.
  const fleetManager = userFor("Fleet and GPS Manager");
  const soon = new Date(FIXED_NOW.getTime() + 20 * 86_400_000);

  // A. Driver licence — confirmed field (reuses the driver's existing licence document).
  const driverLicenceMedia = await createSyntheticDocumentMedia(prisma, "COMPLIANCE_DOCUMENT", id("document", `driver-${drivers[0].id}`), admin.id, "doc-driver-licence-confirmed", "OTHER_DOCUMENT");
  await prisma.complianceDocument.update({ where: { id: id("document", `driver-${drivers[0].id}`) }, data: { attachmentMediaAssetId: driverLicenceMedia.id } });
  await prisma.documentExtraction.create({ data: {
    id: id("document-extraction", "driver-licence-confirmed"), tenantId: PILOT_TENANT_ID, mediaAssetId: driverLicenceMedia.id, providerId: "synthetic", status: "CONFIRMED",
    documentClass: "DRIVER_LICENCE", classificationConfidence: 0.9,
    extractedFields: [
      { key: "licenceNumber", label: "Licence number", value: `SYN-${drivers[0].employeeNumber}`, confidence: 0.82 },
      { key: "licenceClass", label: "Licence class", value: "C1", confidence: 0.7 },
      { key: "expiryDate", label: "Expiry date", value: "2028-12-31", confidence: 0.75 },
    ],
    reviewDecisions: { licenceNumber: { decision: "CONFIRM" }, licenceClass: { decision: "CONFIRM" }, expiryDate: { decision: "CONFIRM" } },
    reviewedByUserId: fleetManager.id, reviewedAt: FIXED_NOW,
  } });

  // B. PDP — needs review (a distinct document, not yet reviewed by anyone).
  const pdpDocument = await prisma.complianceDocument.create({ data: { id: id("document", "pdp-needs-review"), tenantId: PILOT_TENANT_ID, ownerType: "DRIVER", driverId: drivers[1].id, documentType: "PDP", issuer: "Synthetic Licensing Authority", verificationStatus: "UNVERIFIED", notes: "Synthetic UAT document; awaiting OCR review." } });
  const pdpMedia = await createSyntheticDocumentMedia(prisma, "COMPLIANCE_DOCUMENT", pdpDocument.id, admin.id, "doc-pdp-needs-review", "OTHER_DOCUMENT");
  await prisma.complianceDocument.update({ where: { id: pdpDocument.id }, data: { attachmentMediaAssetId: pdpMedia.id } });
  await prisma.documentExtraction.create({ data: {
    id: id("document-extraction", "pdp-needs-review"), tenantId: PILOT_TENANT_ID, mediaAssetId: pdpMedia.id, providerId: "synthetic", status: "NEEDS_REVIEW",
    documentClass: "PDP", classificationConfidence: 0.9,
    extractedFields: [
      { key: "pdpNumber", label: "PDP number", value: `SYN-PDP-${drivers[1].employeeNumber}`, confidence: 0.8 },
      { key: "expiryDate", label: "Expiry date", value: "2027-05-15", confidence: 0.73 },
    ],
  } });

  // C. Vehicle licence — confirmed with a corrected field (reuses the vehicle's existing licence document).
  const vehicleLicenceMedia = await createSyntheticDocumentMedia(prisma, "COMPLIANCE_DOCUMENT", id("document", `vehicle-${vehicles[0].id}`), fleetManager.id, "doc-vehicle-licence-corrected", "OTHER_DOCUMENT");
  await prisma.complianceDocument.update({ where: { id: id("document", `vehicle-${vehicles[0].id}`) }, data: { attachmentMediaAssetId: vehicleLicenceMedia.id, documentNumber: `SYN-${vehicles[0].registrationNumber}-CORRECTED` } });
  await prisma.documentExtraction.create({ data: {
    id: id("document-extraction", "vehicle-licence-corrected"), tenantId: PILOT_TENANT_ID, mediaAssetId: vehicleLicenceMedia.id, providerId: "synthetic", status: "CONFIRMED",
    documentClass: "VEHICLE_LICENCE", classificationConfidence: 0.9,
    extractedFields: [
      { key: "documentNumber", label: "Licence disc number", value: `SYN-${vehicles[0].registrationNumber}`, confidence: 0.78 },
      { key: "expiryDate", label: "Expiry date", value: "2028-06-30", confidence: 0.71 },
    ],
    reviewDecisions: { documentNumber: { decision: "CORRECT", value: `SYN-${vehicles[0].registrationNumber}-CORRECTED` }, expiryDate: { decision: "CONFIRM" } },
    reviewedByUserId: fleetManager.id, reviewedAt: FIXED_NOW,
  } });

  // D. Roadworthy certificate — confirmed, deliberately expiring soon (exercises the expiring-document view).
  const roadworthyDocument = await prisma.complianceDocument.create({ data: { id: id("document", "roadworthy-expiring"), tenantId: PILOT_TENANT_ID, ownerType: "VEHICLE", vehicleId: vehicles[1].id, documentType: "ROADWORTHY_CERTIFICATE", documentNumber: `SYN-RW-${vehicles[1].registrationNumber}`, issuer: "Synthetic Testing Station", expiryDate: soon, verificationStatus: "VERIFIED", verifiedById: fleetManager.id, verifiedAt: FIXED_NOW, notes: "Synthetic UAT document; confirmed via OCR review." } });
  const roadworthyMedia = await createSyntheticDocumentMedia(prisma, "COMPLIANCE_DOCUMENT", roadworthyDocument.id, fleetManager.id, "doc-roadworthy-expiring", "OTHER_DOCUMENT");
  await prisma.complianceDocument.update({ where: { id: roadworthyDocument.id }, data: { attachmentMediaAssetId: roadworthyMedia.id } });
  await prisma.documentExtraction.create({ data: {
    id: id("document-extraction", "roadworthy-expiring"), tenantId: PILOT_TENANT_ID, mediaAssetId: roadworthyMedia.id, providerId: "synthetic", status: "CONFIRMED",
    documentClass: "ROADWORTHY_CERTIFICATE", classificationConfidence: 0.9,
    extractedFields: [
      { key: "documentNumber", label: "Certificate number", value: `SYN-RW-${vehicles[1].registrationNumber}`, confidence: 0.76 },
      { key: "expiryDate", label: "Expiry date", value: soon.toISOString().slice(0, 10), confidence: 0.68 },
    ],
    reviewDecisions: { documentNumber: { decision: "CONFIRM" }, expiryDate: { decision: "CONFIRM" } },
    reviewedByUserId: fleetManager.id, reviewedAt: FIXED_NOW,
  } });

  // E. Delivery note — matched to its movement (vehicle registration agrees with the movement it's attached to).
  const deliveryNoteMatchedMedia = await createSyntheticDocumentMedia(prisma, "MOVEMENT_DOCUMENT", movements[0].id, dispatch.id, "doc-delivery-note-matched", "DELIVERY_DOCUMENT");
  await prisma.documentExtraction.create({ data: {
    id: id("document-extraction", "delivery-note-matched"), tenantId: PILOT_TENANT_ID, mediaAssetId: deliveryNoteMatchedMedia.id, providerId: "synthetic", status: "NEEDS_REVIEW",
    documentClass: "DELIVERY_NOTE", classificationConfidence: 0.85,
    extractedFields: [
      { key: "deliveryNoteNumber", label: "Delivery note number", value: "SYN-DN-000101", confidence: 0.7 },
      { key: "vehicleRegistration", label: "Vehicle registration", value: vehicles[0].registrationNumber, confidence: 0.72 },
      { key: "purchaseOrderReference", label: "PO / order reference", value: "SYN-PO-4501", confidence: 0.68 },
      { key: "date", label: "Date", value: FIXED_NOW.toISOString().slice(0, 10), confidence: 0.6 },
    ],
    lineItems: [{ description: "Synthetic cargo item A", quantity: "4", unit: "pallets" }],
    movementMatchCheck: { matches: true, reasons: [`Extracted vehicle registration ${vehicles[0].registrationNumber} matches this movement's vehicle.`] },
  } });

  // F. Delivery note — ambiguous (extracted vehicle registration disagrees with the movement it's attached to; never auto-reassigned).
  const deliveryNoteMismatchMedia = await createSyntheticDocumentMedia(prisma, "MOVEMENT_DOCUMENT", movements[1].id, dispatch.id, "doc-delivery-note-mismatch", "DELIVERY_DOCUMENT");
  await prisma.documentExtraction.create({ data: {
    id: id("document-extraction", "delivery-note-mismatch"), tenantId: PILOT_TENANT_ID, mediaAssetId: deliveryNoteMismatchMedia.id, providerId: "synthetic", status: "NEEDS_REVIEW",
    documentClass: "DELIVERY_NOTE", classificationConfidence: 0.85,
    extractedFields: [
      { key: "deliveryNoteNumber", label: "Delivery note number", value: "SYN-DN-000102", confidence: 0.7 },
      { key: "vehicleRegistration", label: "Vehicle registration", value: vehicles[9].registrationNumber, confidence: 0.72 },
      { key: "purchaseOrderReference", label: "PO / order reference", value: "SYN-PO-4502", confidence: 0.68 },
      { key: "date", label: "Date", value: FIXED_NOW.toISOString().slice(0, 10), confidence: 0.6 },
    ],
    lineItems: [{ description: "Synthetic cargo item B", quantity: "2", unit: "boxes" }],
    movementMatchCheck: { matches: false, reasons: [`Extracted vehicle registration ${vehicles[9].registrationNumber} does not match this movement's vehicle ${vehicles[1].registrationNumber}.`] },
  } });

  // G. Service invoice — confirmed, with the authoritative Vehicle write-back reflected (nextServiceDate/odometerReading).
  const serviceInvoiceDocument = await prisma.complianceDocument.create({ data: { id: id("document", "service-invoice-confirmed"), tenantId: PILOT_TENANT_ID, ownerType: "VEHICLE", vehicleId: vehicles[2].id, documentType: "SERVICE_INVOICE", documentNumber: "SYN-SI-90031", issuer: "Synthetic Workshop", verificationStatus: "VERIFIED", verifiedById: fleetManager.id, verifiedAt: FIXED_NOW, notes: "Synthetic UAT document; confirmed via OCR review." } });
  const serviceInvoiceMedia = await createSyntheticDocumentMedia(prisma, "COMPLIANCE_DOCUMENT", serviceInvoiceDocument.id, fleetManager.id, "doc-service-invoice-confirmed", "OTHER_DOCUMENT");
  await prisma.complianceDocument.update({ where: { id: serviceInvoiceDocument.id }, data: { attachmentMediaAssetId: serviceInvoiceMedia.id } });
  await prisma.vehicle.update({ where: { id: vehicles[2].id }, data: { nextServiceDate: new Date("2027-01-15T00:00:00.000Z"), odometerReading: 12500 } });
  await prisma.documentExtraction.create({ data: {
    id: id("document-extraction", "service-invoice-confirmed"), tenantId: PILOT_TENANT_ID, mediaAssetId: serviceInvoiceMedia.id, providerId: "synthetic", status: "CONFIRMED",
    documentClass: "SERVICE_INVOICE", classificationConfidence: 0.88,
    extractedFields: [
      { key: "workshop", label: "Workshop / vendor", value: "Synthetic Workshop", confidence: 0.6 },
      { key: "invoiceReference", label: "Invoice reference", value: "SYN-SI-90031", confidence: 0.7 },
      { key: "vehicleRegistration", label: "Vehicle registration", value: vehicles[2].registrationNumber, confidence: 0.72 },
      { key: "odometer", label: "Odometer at service", value: "12500", confidence: 0.6 },
      { key: "nextServiceDate", label: "Next service date", value: "2027-01-15", confidence: 0.55 },
    ],
    reviewDecisions: { workshop: { decision: "CONFIRM" }, invoiceReference: { decision: "CONFIRM" }, odometer: { decision: "CONFIRM" }, nextServiceDate: { decision: "CONFIRM" } },
    reviewedByUserId: fleetManager.id, reviewedAt: FIXED_NOW,
  } });

  // H. Fuel receipt — confirmed (deliberately no accounting/Vehicle write-back — only the document's own reference is stored).
  const fuelReceiptDocument = await prisma.complianceDocument.create({ data: { id: id("document", "fuel-receipt-confirmed"), tenantId: PILOT_TENANT_ID, ownerType: "VEHICLE", vehicleId: vehicles[3].id, documentType: "FUEL_RECEIPT", documentNumber: "SYN-FR-70021", issuer: "Synthetic Fuel Station", verificationStatus: "VERIFIED", verifiedById: fleetManager.id, verifiedAt: FIXED_NOW, notes: "Synthetic UAT document; confirmed via OCR review." } });
  const fuelReceiptMedia = await createSyntheticDocumentMedia(prisma, "COMPLIANCE_DOCUMENT", fuelReceiptDocument.id, fleetManager.id, "doc-fuel-receipt-confirmed", "OTHER_DOCUMENT");
  await prisma.complianceDocument.update({ where: { id: fuelReceiptDocument.id }, data: { attachmentMediaAssetId: fuelReceiptMedia.id } });
  await prisma.documentExtraction.create({ data: {
    id: id("document-extraction", "fuel-receipt-confirmed"), tenantId: PILOT_TENANT_ID, mediaAssetId: fuelReceiptMedia.id, providerId: "synthetic", status: "CONFIRMED",
    documentClass: "FUEL_RECEIPT", classificationConfidence: 0.85,
    extractedFields: [
      { key: "supplier", label: "Supplier", value: "Synthetic Fuel Station", confidence: 0.6 },
      { key: "receiptReference", label: "Receipt / invoice number", value: "SYN-FR-70021", confidence: 0.68 },
      { key: "litres", label: "Litres", value: "62.4", confidence: 0.6 },
      { key: "amount", label: "Amount", value: "1240.50", confidence: 0.6 },
      { key: "vehicleRegistration", label: "Vehicle registration", value: vehicles[3].registrationNumber, confidence: 0.7 },
    ],
    reviewDecisions: { supplier: { decision: "CONFIRM" }, receiptReference: { decision: "CONFIRM" } },
    reviewedByUserId: fleetManager.id, reviewedAt: FIXED_NOW,
  } });

  // I. Unknown / unsupported document — never lost, just uncategorised, kept searchable for manual filing.
  const unknownDocument = await prisma.complianceDocument.create({ data: { id: id("document", "unknown-unsupported"), tenantId: PILOT_TENANT_ID, ownerType: "DRIVER", driverId: drivers[2].id, documentType: "OTHER", verificationStatus: "UNVERIFIED", notes: "Synthetic UAT document; OCR could not classify it, filed for manual review." } });
  const unknownMedia = await createSyntheticDocumentMedia(prisma, "COMPLIANCE_DOCUMENT", unknownDocument.id, admin.id, "doc-unknown-unsupported", "OTHER_DOCUMENT");
  await prisma.complianceDocument.update({ where: { id: unknownDocument.id }, data: { attachmentMediaAssetId: unknownMedia.id } });
  await prisma.documentExtraction.create({ data: {
    id: id("document-extraction", "unknown-unsupported"), tenantId: PILOT_TENANT_ID, mediaAssetId: unknownMedia.id, providerId: "synthetic", status: "UNSUPPORTED",
    documentClass: "UNKNOWN", classificationConfidence: null, extractedFields: [],
  } });

  // J. Extraction failure — the document exists and is safely stored; only automated reading failed.
  const failedDocument = await prisma.complianceDocument.create({ data: { id: id("document", "extraction-failed"), tenantId: PILOT_TENANT_ID, ownerType: "VEHICLE", vehicleId: vehicles[4].id, documentType: "OTHER", verificationStatus: "UNVERIFIED", notes: "Synthetic UAT document; automated extraction failed, filed for manual review." } });
  const failedMedia = await createSyntheticDocumentMedia(prisma, "COMPLIANCE_DOCUMENT", failedDocument.id, admin.id, "doc-extraction-failed", "OTHER_DOCUMENT");
  await prisma.complianceDocument.update({ where: { id: failedDocument.id }, data: { attachmentMediaAssetId: failedMedia.id } });
  await prisma.documentExtraction.create({ data: {
    id: id("document-extraction", "extraction-failed"), tenantId: PILOT_TENANT_ID, mediaAssetId: failedMedia.id, providerId: "synthetic", status: "FAILED",
    failureReason: "Synthetic failure: the document image was unreadable (deterministic UAT fixture).",
  } });

  const analyticsRule = await prisma.analyticsRule.create({ data: { id: id("analytics-rule", 1), tenantId: PILOT_TENANT_ID, code: "SYNTHETIC_PILOT_REVIEW", label: "Synthetic pilot review signals", description: "Deterministic UAT-only rule; never an accusation.", evaluationPeriodDays: 30, minimumOccurrenceCount: 2, severity: "MEDIUM", operatingHourStart: "06:00", operatingHourEnd: "20:00", configuredByUserId: admin.id, configuredAt: FIXED_NOW } });
  const indicatorSpecs = [
    ["late", "Late return requires explanation", "MOCK", "REVIEWED", movements[1].id, null],
    ["override", "Repeated gate overrides require review", "MANUAL", "OPEN", gates[0].id, null],
    ["tracker", "Tracker data unavailable", "UNAVAILABLE", "OPEN", vehicles[6].id, null],
    ["cargo", "Cargo discrepancy escalated for investigation", "MIXED", "ESCALATED", vehicles[3].id, closedCase.id],
    ["fuel", "Fuel reading difference requires neutral review", "MANUAL", "OPEN", vehicles[4].id, null],
    ["odometer", "Manual and mock odometer readings are inconsistent", "MIXED", "OPEN", vehicles[5].id, null],
  ] as const;
  for (const [suffix, title, quality, status, subjectId, linkedCaseId] of indicatorSpecs) {
    const indicator = await prisma.analyticsIndicator.create({ data: { id: id("indicator", suffix), tenantId: PILOT_TENANT_ID, ruleId: analyticsRule.id, ruleCode: analyticsRule.code, ruleVersion: analyticsRule.version, ruleSnapshot: { synthetic: true, minimumOccurrenceCount: 2, humanReviewRequired: true }, evaluationStart: new Date("2026-07-01T00:00:00.000Z"), evaluationEnd: FIXED_NOW, subjectType: suffix === "late" ? "MOVEMENT" : suffix === "override" ? "GATE" : "VEHICLE", subjectId, subjectLabel: `Synthetic ${suffix} subject`, severity: suffix === "cargo" ? "HIGH" : "MEDIUM", title, explanation: "Synthetic deterministic records met the configured threshold. Missing or mock data is not proof of misconduct.", recommendedAction: "An authorised human should review source records and record context.", supportingRecords: [{ type: "SYNTHETIC_UAT", id: subjectId }], dataQuality: quality, firstDetectedAt: FIXED_NOW, lastDetectedAt: FIXED_NOW, occurrenceCount: 2, status, reviewedByUserId: status === "REVIEWED" ? manager.id : null, reviewedAt: status === "REVIEWED" ? FIXED_NOW : null, reviewNotes: status === "REVIEWED" ? "Synthetic late return explained during UAT." : null, linkedInvestigationCaseId: linkedCaseId, calculationKey: `pilot:${suffix}:2026-08-01` } });
    if (status !== "OPEN") await prisma.analyticsIndicatorEvent.create({ data: { id: id("indicator-event", suffix), tenantId: PILOT_TENANT_ID, indicatorId: indicator.id, action: status, fromStatus: "OPEN", toStatus: status, note: "Synthetic UAT chronology event.", actorUserId: manager.id, occurredAt: FIXED_NOW } });
  }
  await prisma.analyticsCalculationRun.create({ data: { id: id("analytics-run", 1), tenantId: PILOT_TENANT_ID, status: "SUCCEEDED", startedAt: FIXED_NOW, finishedAt: new Date(FIXED_NOW.getTime() + 1_000), rulesEvaluated: 1, indicatorsCreated: 6, dataQuality: "MIXED", resultSummary: { synthetic: true, externalProviderCalls: 0 } } });

  const plan = await prisma.subscriptionPlan.findUnique({ where: { name: "Standard" } });
  if (!plan) throw new Error("Run npm run seed first; the synthetic subscription plan fixture is missing.");
  await prisma.tenantSubscription.create({ data: { id: id("subscription", 1), tenantId: PILOT_TENANT_ID, planId: plan.id, status: "PAST_DUE", startedAt: new Date("2026-07-01T00:00:00.000Z") } });
  await prisma.tenantBillingProfile.create({ data: { id: id("billing-profile", 1), tenantId: PILOT_TENANT_ID, registeredBusinessName: PILOT_TENANT_NAME, tradingName: "SYNTHETIC PILOT — NOT A CUSTOMER", billingAddressLine1: "1 Example Test Avenue", billingCity: "Fictional Park", billingPostalCode: "0000", billingEmail: pilotEmail("billing"), accountsContactName: "Synthetic Finance Contact", accountsContactEmail: pilotEmail("accounts"), notes: "Mock-only billing; no real payment may be initiated." } });
  await prisma.auditLog.create({ data: { id: id("audit", "seed"), tenantId: PILOT_TENANT_ID, userId: admin.id, timestamp: FIXED_NOW, action: "PILOT_SYNTHETIC_DATA_SEEDED", entityType: "Tenant", entityId: PILOT_TENANT_ID, reason: "Local Phase 14A UAT fixture; no external effects.", afterValue: { synthetic: true, version: 1 } } });
  void unrelatedCase;
  void conditionException;
}

export async function verifyPilotTenant(prisma: PrismaClient) {
  const tenant = await prisma.tenant.findUnique({ where: { slug: PILOT_TENANT_SLUG }, select: { id: true, slug: true, name: true, status: true, subscriptionStatus: true } });
  if (!tenant) throw new Error("Synthetic pilot tenant is not seeded.");
  assertPilotTenantIdentity(tenant);
  const [sites, gates, users, drivers, vehicles, complianceDocuments, movements, gateEvents, reconciliations, exceptions, investigations, analyticsIndicators, trackerVehicleMappings, telematicsEvents, manualGpsConfirmations, driverVehicleAssignments, biometrics, syntheticBiometrics, activeBiometrics, revokedBiometrics, biometricAttempts, syntheticBiometricAttempts, manualFallbacks, deliverableEmails, heldEvidence, externalGrants, approvedGuards, pendingGuards, expiringDocuments, resolvedExceptions, onboarding, truckCapacities, distinctCategories, documentExtractions, confirmedDocumentExtractions, needsReviewDocumentExtractions] = await Promise.all([
    prisma.site.count({ where: { tenantId: tenant.id } }), prisma.gate.count({ where: { tenantId: tenant.id } }), prisma.user.count({ where: { tenantId: tenant.id } }),
    prisma.driver.count({ where: { tenantId: tenant.id } }), prisma.vehicle.count({ where: { tenantId: tenant.id } }), prisma.complianceDocument.count({ where: { tenantId: tenant.id } }),
    prisma.movementAuthorisation.count({ where: { tenantId: tenant.id } }), prisma.gateEvent.count({ where: { tenantId: tenant.id } }), prisma.reconciliation.count({ where: { tenantId: tenant.id } }), prisma.exception.count({ where: { tenantId: tenant.id } }),
    prisma.investigationCase.count({ where: { tenantId: tenant.id } }), prisma.analyticsIndicator.count({ where: { tenantId: tenant.id } }), prisma.trackerVehicleMapping.count({ where: { tenantId: tenant.id } }), prisma.telematicsEvent.count({ where: { tenantId: tenant.id } }), prisma.manualGpsConfirmation.count({ where: { tenantId: tenant.id } }),
    prisma.driverVehicleAssignment.count({ where: { tenantId: tenant.id, status: "ACTIVE", effectiveTo: null } }),
    prisma.driverFacialTemplate.count({ where: { tenantId: tenant.id } }),
    prisma.driverFacialTemplate.count({ where: { tenantId: tenant.id, synthetic: true, syntheticDisclosure: SYNTHETIC_BIOMETRIC_LABEL } }),
    prisma.driverFacialTemplate.count({ where: { tenantId: tenant.id, status: "ACTIVE" } }),
    prisma.driverFacialTemplate.count({ where: { tenantId: tenant.id, status: "REVOKED" } }),
    prisma.facialVerificationAttempt.count({ where: { tenantId: tenant.id } }),
    prisma.facialVerificationAttempt.count({ where: { tenantId: tenant.id, synthetic: true, syntheticDisclosure: SYNTHETIC_BIOMETRIC_LABEL } }),
    prisma.manualFacialVerificationFallback.count({ where: { tenantId: tenant.id, status: "APPROVED" } }),
    prisma.user.count({ where: { tenantId: tenant.id, NOT: { email: { endsWith: `@${PILOT_EMAIL_DOMAIN}` } } } }),
    prisma.mediaAsset.count({ where: { tenantId: tenant.id, investigationHold: true } }), prisma.externalAuditorAccessGrant.count({ where: { tenantId: tenant.id, revokedAt: null } }),
    prisma.user.count({ where: { tenantId: tenant.id, role: { name: "Gate Security Officer" }, approvalStatus: "APPROVED" } }),
    prisma.user.count({ where: { tenantId: tenant.id, role: { name: "Gate Security Officer" }, approvalStatus: "PENDING" } }),
    prisma.complianceDocument.count({ where: { tenantId: tenant.id, expiryDate: { lte: new Date("2026-09-30T00:00:00.000Z") } } }),
    prisma.exception.count({ where: { tenantId: tenant.id, resolvedAt: { not: null } } }),
    prisma.tenantOnboarding.findUnique({ where: { tenantId: tenant.id } }),
    prisma.vehicle.findMany({ where: { tenantId: tenant.id, category: "TRUCK" }, select: { carryingCapacityTonnes: true }, orderBy: { carryingCapacityTonnes: "asc" } }),
    prisma.vehicle.groupBy({ by: ["category"], where: { tenantId: tenant.id }, _count: { _all: true } }),
    prisma.documentExtraction.count({ where: { tenantId: tenant.id } }),
    prisma.documentExtraction.count({ where: { tenantId: tenant.id, status: "CONFIRMED" } }),
    prisma.documentExtraction.count({ where: { tenantId: tenant.id, status: "NEEDS_REVIEW" } }),
  ]);
  const counts = { sites, gates, users, drivers, vehicles, complianceDocuments, movements, gateEvents, reconciliations, exceptions, investigations, analyticsIndicators, trackerVehicleMappings, telematicsEvents, manualGpsConfirmations, driverVehicleAssignments };
  for (const [key, expected] of Object.entries(PILOT_EXPECTED_COUNTS)) {
    if (counts[key as keyof typeof counts] !== expected) throw new Error(`Pilot verification failed: ${key} expected ${expected}.`);
  }
  if (
    biometrics !== 2 || syntheticBiometrics !== biometrics || activeBiometrics !== 1 || revokedBiometrics !== 1 ||
    biometricAttempts !== 4 || syntheticBiometricAttempts !== biometricAttempts || manualFallbacks !== 1 ||
    deliverableEmails !== 0 || heldEvidence < 1 || externalGrants !== 1 || approvedGuards !== 1 || pendingGuards !== 1 ||
    expiringDocuments < 3 || resolvedExceptions < 1 || !onboarding?.completedAt || onboarding.declaredFleetSize !== 18 ||
    !truckCapacities.some((vehicle) => vehicle.carryingCapacityTonnes === 8) || !truckCapacities.some((vehicle) => vehicle.carryingCapacityTonnes === 18) || distinctCategories.length < 8 ||
    documentExtractions !== 10 || confirmedDocumentExtractions !== 5 || needsReviewDocumentExtractions !== 3
  ) throw new Error("Pilot privacy/access invariants failed.");
  return {
    tenant: { ...tenant, synthetic: true },
    counts,
    invariants: {
      biometricTemplates: biometrics,
      biometricMaterial: "fixed non-biometric sentinels only",
      biometricAttempts,
      approvedManualFallbacks: manualFallbacks,
      nonDeliverableAddressesOnly: true,
      heldEvidence,
      caseScopedExternalGrants: externalGrants,
      approvedGuards,
      pendingGuards,
      expiringDocuments,
      resolvedExceptions,
      completedOnboarding: true,
      distinctVehicleCategories: distinctCategories.length,
      truckCapacitiesTonnes: truckCapacities.map((vehicle) => vehicle.carryingCapacityTonnes),
      documentExtractions,
      confirmedDocumentExtractions,
      needsReviewDocumentExtractions,
      providers: "synthetic/mock/no-op/disabled",
    },
  };
}

export async function withPilotClient<T>(operation: (prisma: PrismaClient) => Promise<T>): Promise<T> {
  const prisma = createPilotClient();
  try { return await operation(prisma); } finally { await prisma.$disconnect(); }
}
