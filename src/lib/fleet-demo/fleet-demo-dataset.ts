import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import bcrypt from "bcryptjs";
import sharp from "sharp";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient, type Driver, type Vehicle } from "../../generated/prisma/client";
import { assertPilotDatabaseSafety } from "../pilot/pilot-safety";

/**
 * Client-demonstration tenant for the Fleet Governance UI.
 *
 * Everything here is FICTIONAL: the company, people, registrations, routes
 * and customers are invented for a demonstration and do not describe any
 * real business or person. The tenant is flagged demoWorkspace so the UI
 * labels it, and every user email uses a non-deliverable example.test
 * domain. Times are seeded relative to "now" so the dashboard looks current
 * on the day; re-run the reset on the morning of a demonstration.
 *
 * Safety: loopback database only (same guard as the pilot seed), and reset
 * deletes exactly this one tenant after verifying its fixed identity.
 */
export const FLEET_DEMO_TENANT_ID = "fleet-demo-kopano-v1";
export const FLEET_DEMO_TENANT_SLUG = "kopano-freight-demo";
export const FLEET_DEMO_TENANT_NAME = "Kopano Freight (Fictional Demo)";
export const FLEET_DEMO_EMAIL_DOMAIN = "fleet-demo.example.test";

const STORAGE_LOCAL_PATH = process.env.STORAGE_LOCAL_PATH || "./.data/media";
const PORTRAIT_DIR = path.resolve(process.cwd(), "prisma/demo-assets/driver-portraits");
const H = 3_600_000;
const DAY = 24 * H;

const ROLES = [
  ["Company Administrator", "admin"],
  ["Dispatch and Logistics Officer", "dispatch"],
  ["Gate Security Officer", "gate"],
  ["Security Supervisor / Approving Manager", "manager"],
  ["Fleet and GPS Manager", "fleet"],
  ["Internal Investigator / Auditor", "auditor"],
  ["Executive Read-Only Viewer", "executive"],
] as const;

const USER_NAMES: Record<string, string> = {
  admin: "Naledi Khoza (demo admin)",
  dispatch: "Themba Nkosi (demo dispatcher)",
  gate: "Sibusiso Mahlaba (demo gate officer)",
  manager: "Lindiwe Cele (demo approving manager)",
  fleet: "Marius Steyn (demo fleet manager)",
  auditor: "Grace Mabuza (demo auditor)",
  executive: "David Govender (demo executive)",
};

export function fleetDemoEmail(localPart: string) {
  return `${localPart}@${FLEET_DEMO_EMAIL_DOMAIN}`;
}

const id = (kind: string, suffix: string | number) => `fdemo-${kind}-${suffix}`;

export function createFleetDemoClient(databaseUrl = process.env.DATABASE_URL): PrismaClient {
  if (!databaseUrl) throw new Error("DATABASE_URL is required.");
  assertPilotDatabaseSafety(databaseUrl);
  return new PrismaClient({ adapter: new PrismaPg({ connectionString: databaseUrl }) });
}

function assertDemoIdentity(tenant: { id: string; slug: string; name: string }) {
  if (tenant.id !== FLEET_DEMO_TENANT_ID || tenant.slug !== FLEET_DEMO_TENANT_SLUG || tenant.name !== FLEET_DEMO_TENANT_NAME) {
    throw new Error("Refusing demo reset: target tenant does not match the fixed fictional demo identity.");
  }
}

function storagePath(storageKey: string) {
  if (!storageKey.startsWith(`${FLEET_DEMO_TENANT_ID}/`)) throw new Error("Refusing a non-demo storage key.");
  const root = path.resolve(process.cwd(), STORAGE_LOCAL_PATH);
  const target = path.resolve(root, storageKey);
  if (!target.startsWith(`${root}${path.sep}`)) throw new Error("Refusing a path outside local storage.");
  return target;
}

export async function resetFleetDemoTenant(prisma: PrismaClient): Promise<boolean> {
  const existing = await prisma.tenant.findUnique({ where: { slug: FLEET_DEMO_TENANT_SLUG }, select: { id: true, slug: true, name: true } });
  if (!existing) return false;
  assertDemoIdentity(existing);
  const media = await prisma.mediaAsset.findMany({ where: { tenantId: existing.id }, select: { storageKey: true } });
  await prisma.$transaction(
    async (tx) => {
      // audit_logs is append-only via triggers; this one fictional tenant's rows
      // are removed with triggers suspended for this transaction only (same
      // approach as the pilot reset).
      await tx.$executeRawUnsafe("SET LOCAL session_replication_role = replica");
      await tx.auditLog.deleteMany({ where: { tenantId: FLEET_DEMO_TENANT_ID } });
      await tx.$executeRawUnsafe("SET LOCAL session_replication_role = origin");
      await tx.tenant.delete({ where: { id: FLEET_DEMO_TENANT_ID } });
    },
    { timeout: 120_000 },
  );
  for (const { storageKey } of media) {
    const target = storagePath(storageKey);
    await fs.unlink(target).catch(() => undefined);
    await fs.unlink(`${target}.meta.json`).catch(() => undefined);
  }
  return true;
}

async function storePortrait(prisma: PrismaClient, driverId: string, portraitFile: string, uploaderId: string) {
  // Illustrated portraits from the approved v0.3 handover (generated
  // illustrations, not photographs of real people), rasterised to PNG so the
  // private media route never serves SVG.
  const contents = await sharp(path.join(PORTRAIT_DIR, portraitFile)).resize(240, 240).png().toBuffer();
  const storageKey = `${FLEET_DEMO_TENANT_ID}/driver-portrait-${driverId}.png`;
  const target = storagePath(storageKey);
  await fs.mkdir(path.dirname(target), { recursive: true });
  await fs.writeFile(target, contents);
  await fs.writeFile(`${target}.meta.json`, JSON.stringify({ contentType: "image/png" }));
  return prisma.mediaAsset.create({
    data: {
      id: id("media", driverId), tenantId: FLEET_DEMO_TENANT_ID, ownerType: "DRIVER_PORTRAIT", ownerId: driverId, capturedByUserId: uploaderId,
      capturedAt: new Date(), fileName: `driver-portrait-${driverId}.png`, contentType: "image/png", fileSizeBytes: contents.byteLength,
      storageKey, checksumSha256: crypto.createHash("sha256").update(contents).digest("hex"), idempotencyKey: `fleet-demo:portrait:${driverId}`,
      category: "DRIVER_PORTRAIT", uploadStatus: "READY",
      captureMetadata: { fictionalDemo: true, illustration: true, containsRealPerson: false, source: "fleet-governance-handover-v0.3" },
    },
  });
}

type BodyType = "ARTICULATED_TRUCK" | "BOX_TRUCK" | "TANKER" | "SINGLE_CAB_BAKKIE" | "DOUBLE_CAB_BAKKIE" | "PANEL_VAN" | "MINIBUS" | "SEDAN" | "SUV";
type Category = "TRUCK" | "BAKKIE_PICKUP" | "VAN" | "PASSENGER" | "SALES_REPRESENTATIVE" | "LIGHT_COMMERCIAL";

interface VehicleSpec {
  fleet: string; reg: string; make: string; model: string; year: number; colour: string;
  body: BodyType; category: Category; capacity?: number; odometer: number; site: "dbn" | "jhb";
  driver?: number; discDays: number; roadworthyDays: number; insuranceDays: number; serviceDays: number; lockout?: "WORKSHOP_LOCKOUT";
}

// Fictional fleet across all nine body types. Registrations follow South
// African formats but are invented for this demo.
const VEHICLES: VehicleSpec[] = [
  { fleet: "KF-101", reg: "ND 482-115", make: "Volvo", model: "FH 440", year: 2023, colour: "Orange", body: "ARTICULATED_TRUCK", category: "TRUCK", capacity: 34, odometer: 214_380, site: "dbn", driver: 0, discDays: 140, roadworthyDays: 200, insuranceDays: 260, serviceDays: 30 },
  { fleet: "KF-102", reg: "ND 517-302", make: "Scania", model: "R 500", year: 2022, colour: "Blue", body: "ARTICULATED_TRUCK", category: "TRUCK", capacity: 34, odometer: 301_920, site: "dbn", driver: 1, discDays: 22, roadworthyDays: 160, insuranceDays: 300, serviceDays: 9 },
  { fleet: "KF-103", reg: "JK 44 PL GP", make: "Mercedes-Benz", model: "Actros 2645", year: 2021, colour: "Red", body: "ARTICULATED_TRUCK", category: "TRUCK", capacity: 32, odometer: 388_105, site: "jhb", driver: 2, discDays: 95, roadworthyDays: -4, insuranceDays: 180, serviceDays: 60 },
  { fleet: "KF-104", reg: "ND 623-778", make: "Isuzu", model: "FTR 850", year: 2023, colour: "White", body: "BOX_TRUCK", category: "TRUCK", capacity: 8.5, odometer: 96_410, site: "dbn", driver: 3, discDays: 210, roadworthyDays: 240, insuranceDays: 220, serviceDays: 45 },
  { fleet: "KF-105", reg: "JR 18 WX GP", make: "Hino", model: "500 1627", year: 2022, colour: "Yellow", body: "BOX_TRUCK", category: "TRUCK", capacity: 9, odometer: 142_760, site: "jhb", driver: 4, discDays: 75, roadworthyDays: 120, insuranceDays: 150, serviceDays: 20 },
  { fleet: "KF-106", reg: "ND 731-046", make: "UD Trucks", model: "Quester CWE 370", year: 2021, colour: "Silver", body: "TANKER", category: "TRUCK", capacity: 18, odometer: 256_300, site: "dbn", driver: 5, discDays: 160, roadworthyDays: 90, insuranceDays: 190, serviceDays: 12 },
  { fleet: "KF-107", reg: "ND 244-981", make: "Toyota", model: "Hilux 2.4 GD-6 S/C", year: 2024, colour: "White", body: "SINGLE_CAB_BAKKIE", category: "BAKKIE_PICKUP", capacity: 1.3, odometer: 38_220, site: "dbn", driver: 6, discDays: 280, roadworthyDays: 300, insuranceDays: 290, serviceDays: 70 },
  { fleet: "KF-108", reg: "JT 72 BN GP", make: "Isuzu", model: "D-Max 1.9 S/C", year: 2023, colour: "Silver", body: "SINGLE_CAB_BAKKIE", category: "BAKKIE_PICKUP", capacity: 1.1, odometer: 61_480, site: "jhb", discDays: 18, roadworthyDays: 200, insuranceDays: 140, serviceDays: 25 },
  { fleet: "KF-109", reg: "ND 318-650", make: "Ford", model: "Ranger 2.0 XLT D/C", year: 2024, colour: "Grey", body: "DOUBLE_CAB_BAKKIE", category: "BAKKIE_PICKUP", capacity: 1.0, odometer: 27_905, site: "dbn", driver: 7, discDays: 230, roadworthyDays: 260, insuranceDays: 270, serviceDays: 80 },
  { fleet: "KF-110", reg: "JN 05 CV GP", make: "Toyota", model: "Hilux 2.8 Legend D/C", year: 2023, colour: "White", body: "DOUBLE_CAB_BAKKIE", category: "BAKKIE_PICKUP", capacity: 1.0, odometer: 54_310, site: "jhb", driver: 8, discDays: 120, roadworthyDays: 150, insuranceDays: 160, serviceDays: -3, lockout: "WORKSHOP_LOCKOUT" },
  { fleet: "KF-111", reg: "ND 902-337", make: "Volkswagen", model: "Crafter 50 2.0 TDI", year: 2023, colour: "White", body: "PANEL_VAN", category: "VAN", capacity: 1.8, odometer: 71_640, site: "dbn", driver: 9, discDays: 190, roadworthyDays: 210, insuranceDays: 230, serviceDays: 40 },
  { fleet: "KF-112", reg: "JW 61 DS GP", make: "Hyundai", model: "H100 2.6D", year: 2022, colour: "Silver", body: "PANEL_VAN", category: "VAN", capacity: 1.3, odometer: 118_270, site: "jhb", driver: 10, discDays: 64, roadworthyDays: 110, insuranceDays: 125, serviceDays: 15 },
  { fleet: "KF-113", reg: "ND 455-209", make: "Toyota", model: "Quantum 2.8 GL 14-seater", year: 2023, colour: "White", body: "MINIBUS", category: "PASSENGER", odometer: 88_950, site: "dbn", driver: 11, discDays: 150, roadworthyDays: 170, insuranceDays: 175, serviceDays: 35 },
  { fleet: "KF-114", reg: "JP 33 HM GP", make: "Toyota", model: "Corolla Cross 1.8 XS", year: 2024, colour: "White", body: "SUV", category: "SALES_REPRESENTATIVE", odometer: 19_840, site: "jhb", driver: 12, discDays: 300, roadworthyDays: 330, insuranceDays: 320, serviceDays: 90 },
  { fleet: "KF-115", reg: "ND 116-574", make: "Volkswagen", model: "Polo Sedan 1.6 Life", year: 2023, colour: "Silver", body: "SEDAN", category: "SALES_REPRESENTATIVE", odometer: 44_120, site: "dbn", driver: 13, discDays: 26, roadworthyDays: 250, insuranceDays: 260, serviceDays: 50 },
  { fleet: "KF-116", reg: "JM 90 TT GP", make: "Toyota", model: "Fortuner 2.4 GD-6", year: 2022, colour: "Black", body: "SUV", category: "PASSENGER", odometer: 97_330, site: "jhb", driver: 14, discDays: 140, roadworthyDays: 145, insuranceDays: 150, serviceDays: 28 },
  { fleet: "KF-117", reg: "ND 688-421", make: "MAN", model: "TGS 26.440", year: 2020, colour: "Green", body: "ARTICULATED_TRUCK", category: "TRUCK", capacity: 33, odometer: 455_870, site: "dbn", driver: 15, discDays: 60, roadworthyDays: 70, insuranceDays: 80, serviceDays: 18 },
  { fleet: "KF-118", reg: "JD 27 RL GP", make: "Mercedes-Benz", model: "Sprinter 516 CDI", year: 2024, colour: "White", body: "PANEL_VAN", category: "VAN", capacity: 2.0, odometer: 12_460, site: "jhb", driver: 16, discDays: 330, roadworthyDays: 340, insuranceDays: 335, serviceDays: 100 },
];

// Names match the illustrated v0.3 portraits (tools/driver-portraits/people.json). Fictional.
const DRIVERS = [
  ["Sipho Ndlovu", "D01", "EC"], ["Ayesha Naidoo", "D02", "EC"], ["Pieter van Wyk", "D03", "EC"], ["Thandi Mokoena", "D04", "C1"],
  ["Rajesh Pillay", "D05", "C1"], ["Lungelo Dlamini", "D06", "EC"], ["Johan Botha", "D07", "B"], ["Nomvula Khumalo", "D08", "B"],
  ["Kagiso Molefe", "D09", "B"], ["Fatima Essop", "D10", "C1"], ["Bongani Zulu", "D11", "C1"], ["Anele Mthembu", "D12", "C1"],
  ["Ruan Pretorius", "D13", "B"], ["Zanele Mahlangu", "D14", "B"], ["Yusuf Adams", "D15", "B"], ["Lerato Sithole", "D16", "EC"],
  ["Craig Jacobs", "D17", "C1"], ["Priya Moodley", "D18", "B"],
] as const;

export async function seedFleetDemoTenant(prisma: PrismaClient, now = new Date()): Promise<{ users: string[] }> {
  const password = process.env.DEMO_SEED_PASSWORD;
  if (!password || password.length < 12) throw new Error("Set DEMO_SEED_PASSWORD (12+ characters) in .env so the demo accounts can sign in.");
  await resetFleetDemoTenant(prisma);

  const templateTenant = await prisma.tenant.findUnique({ where: { slug: "acme-logistics" }, select: { id: true } });
  if (!templateTenant) throw new Error("Run `npm run seed` first; the local role template tenant is missing.");
  const templateRoles = await prisma.role.findMany({
    where: { tenantId: templateTenant.id, name: { in: ROLES.map(([r]) => r) } },
    include: { rolePermissions: { select: { permissionId: true } } },
  });
  if (templateRoles.length !== ROLES.length) throw new Error("Local role template is incomplete; refusing to invent permissions.");

  await prisma.tenant.create({
    data: {
      id: FLEET_DEMO_TENANT_ID, slug: FLEET_DEMO_TENANT_SLUG, name: FLEET_DEMO_TENANT_NAME, timezone: "Africa/Johannesburg",
      industry: "Fictional road freight demonstration", contactEmail: fleetDemoEmail("workspace"), contactPhone: "+27 00 000 0000",
      address: "Fictional address for demonstration only", departments: ["Long haul", "Regional distribution", "Sales"],
      demoWorkspace: true, demoTermsAcceptedAt: now, demoDisclosureVersion: "fleet-demo-v0.3-fictional",
    },
  });
  for (const template of templateRoles) {
    const role = await prisma.role.create({ data: { id: id("role", template.name.toLowerCase().replaceAll(/[^a-z0-9]+/g, "-")), tenantId: FLEET_DEMO_TENANT_ID, name: template.name, description: `${template.description ?? ""} (copied for the fictional demo tenant; no permission changes)`, isSystem: true } });
    await prisma.rolePermission.createMany({ data: template.rolePermissions.map(({ permissionId }) => ({ roleId: role.id, permissionId })) });
  }
  const roleIds = new Map((await prisma.role.findMany({ where: { tenantId: FLEET_DEMO_TENANT_ID } })).map((r) => [r.name, r.id]));
  const passwordHash = await bcrypt.hash(password, 12);
  const users: Record<string, { id: string }> = {};
  for (const [roleName, local] of ROLES) {
    users[local] = await prisma.user.create({
      data: {
        id: id("user", local), tenantId: FLEET_DEMO_TENANT_ID, roleId: roleIds.get(roleName)!, email: fleetDemoEmail(local), name: USER_NAMES[local],
        employeeNumber: `KF-U-${local.toUpperCase()}`, status: "ACTIVE", passwordHash,
        approvalStatus: roleName === "Gate Security Officer" ? "APPROVED" : "NOT_REQUIRED", approvedAt: roleName === "Gate Security Officer" ? now : null,
        approvalReason: roleName === "Gate Security Officer" ? "Fictional demo gate officer approved for Bayhead Main Gate." : null,
      },
    });
  }

  const dbn = await prisma.site.create({ data: { id: id("site", "dbn"), tenantId: FLEET_DEMO_TENANT_ID, name: "Durban: Bayhead Depot", address: "Fictional depot, Bayhead, Durban" } });
  const jhb = await prisma.site.create({ data: { id: id("site", "jhb"), tenantId: FLEET_DEMO_TENANT_ID, name: "Johannesburg: City Deep DC", address: "Fictional DC, City Deep, Johannesburg" } });
  const dbnGate = await prisma.gate.create({ data: { id: id("gate", "dbn-main"), tenantId: FLEET_DEMO_TENANT_ID, siteId: dbn.id, name: "Bayhead Main Gate", direction: "BOTH" } });
  const dbnHeavy = await prisma.gate.create({ data: { id: id("gate", "dbn-heavy"), tenantId: FLEET_DEMO_TENANT_ID, siteId: dbn.id, name: "Bayhead Heavy Vehicle Gate", direction: "BOTH" } });
  const jhbGate = await prisma.gate.create({ data: { id: id("gate", "jhb-main"), tenantId: FLEET_DEMO_TENANT_ID, siteId: jhb.id, name: "City Deep Gate 2", direction: "BOTH" } });
  await prisma.user.update({ where: { id: users.gate.id }, data: { assignedSiteId: dbn.id, assignedGateId: dbnGate.id, approvedByUserId: users.manager.id } });

  const drivers: Driver[] = [];
  for (let i = 0; i < DRIVERS.length; i++) {
    const [name, portrait, licenceClass] = DRIVERS[i];
    const heavy = licenceClass !== "B";
    const driver = await prisma.driver.create({
      data: {
        id: id("driver", portrait), tenantId: FLEET_DEMO_TENANT_ID, name, employeeNumber: `KF-D${String(i + 1).padStart(3, "0")}`,
        contactPhone: `+27 00 000 ${String(1000 + i).padStart(4, "0")}`, department: i % 2 === 0 ? "Long haul" : "Regional distribution",
        licenceNumber: `DEMO-LIC-${String(i + 1).padStart(4, "0")}`, licenceClass, licenceIssueDate: new Date(now.getTime() - (900 + i * 40) * DAY),
        licenceExpiry: new Date(now.getTime() + (i === 4 ? 20 : i === 9 ? -12 : 400 + i * 30) * DAY),
        pdpStatus: heavy ? (i === 9 ? "EXPIRED" : "VALID") : "NOT_REQUIRED", pdpNumber: heavy ? `DEMO-PDP-${i + 1}` : null,
        pdpExpiry: heavy ? new Date(now.getTime() + (i === 9 ? -30 : i === 2 ? 25 : 300 + i * 10) * DAY) : null,
        authorisedVehicleClasses: [heavy ? "TRUCK" : "LIGHT_COMMERCIAL"], notes: "FICTIONAL DEMO RECORD: not a real person.",
      },
    });
    const media = await storePortrait(prisma, driver.id, `${portrait}.svg`, users.admin.id);
    drivers.push(await prisma.driver.update({ where: { id: driver.id }, data: { portraitMediaAssetId: media.id } }));
  }

  const vehicles: Vehicle[] = [];
  for (let i = 0; i < VEHICLES.length; i++) {
    const v = VEHICLES[i];
    const vehicle = await prisma.vehicle.create({
      data: {
        id: id("vehicle", v.fleet), tenantId: FLEET_DEMO_TENANT_ID, fleetNumber: v.fleet, registrationNumber: v.reg, make: v.make, model: v.model, year: v.year,
        colour: v.colour, category: v.category, bodyType: v.body, fuelType: "DIESEL", carryingCapacityTonnes: v.capacity ?? null, odometerReading: v.odometer,
        department: v.site === "dbn" ? "Durban operations" : "Gauteng operations", serviceIntervalKm: 15_000,
        nextServiceDate: new Date(now.getTime() + v.serviceDays * DAY), licenceDiscExpiry: new Date(now.getTime() + v.discDays * DAY),
        roadworthyExpiry: new Date(now.getTime() + v.roadworthyDays * DAY), insuranceExpiry: new Date(now.getTime() + v.insuranceDays * DAY),
        gpsStatus: "UNKNOWN", operationalStatus: v.lockout ?? "OPERATIONAL", assignedDriverId: v.driver != null ? drivers[v.driver].id : null,
      },
    });
    vehicles.push(vehicle);
    if (v.driver != null) {
      await prisma.driverVehicleAssignment.create({ data: { id: id("assign", v.fleet), tenantId: FLEET_DEMO_TENANT_ID, driverId: drivers[v.driver].id, vehicleId: vehicle.id, effectiveFrom: new Date(now.getTime() - 120 * DAY), reason: "Primary driver (fictional demo)", assignedByUserId: users.fleet.id } });
    }
  }

  const template = await prisma.inspectionTemplate.create({ data: { id: id("template", "gate"), tenantId: FLEET_DEMO_TENANT_ID, name: "Gate departure & return check", description: "Standard gate checklist (demo)", isSystem: true } });
  const items = [
    ["licence", "DRIVER_AUTHORISATION", "Driver licence and PrDP sighted", "CHECK", null],
    ["reg", "VEHICLE_IDENTITY", "Registration and licence disc match", "CHECK", null],
    ["body", "EXTERIOR_CONDITION", "Body, mirrors and windscreen: no new damage", "CHECK", "HIGH"],
    ["lights", "LIGHTS", "Head, tail, brake and indicator lights working", "CHECK", "MEDIUM"],
    ["tyres", "TYRES_WHEELS", "Tyres and wheel nuts visually sound", "CHECK", "HIGH"],
    ["odometer", "OPERATIONAL_INFO", "Odometer reading", "READING", null],
    ["seal", "LOAD_VERIFICATION", "Seal number matches the approved trip", "CHECK", "HIGH"],
  ] as const;
  const itemIds: Record<string, string> = {};
  for (let i = 0; i < items.length; i++) {
    const [key, section, label, responseType, severity] = items[i];
    itemIds[key] = (await prisma.inspectionItem.create({ data: { id: id("item", key), templateId: template.id, section, label, sortOrder: i + 1, responseType, unit: responseType === "READING" ? "km" : null, defaultExceptionSeverity: severity, requiresSupervisorApprovalOnFail: severity === "HIGH" } })).id;
  }

  let seq = 0;
  async function movement(vehicleIndex: number, opts: { status: "SUBMITTED" | "APPROVED" | "IN_PROGRESS" | "COMPLETED"; depart: number; ret: number; destination: string; cargo: string; seal?: string; driverIndex?: number }) {
    const v = VEHICLES[vehicleIndex];
    seq += 1;
    return prisma.movementAuthorisation.create({
      data: {
        id: id("movement", seq), tenantId: FLEET_DEMO_TENANT_ID, siteId: v.site === "dbn" ? dbn.id : jhb.id, vehicleId: vehicles[vehicleIndex].id,
        driverId: drivers[opts.driverIndex ?? v.driver ?? 17].id, movementType: "DELIVERY", purpose: "Customer delivery (fictional)",
        destination: opts.destination, expectedDepartureAt: new Date(now.getTime() + opts.depart), expectedReturnAt: new Date(now.getTime() + opts.ret),
        approvedCargoSummary: opts.cargo, sealOrContainerReference: opts.seal ?? null, referenceCode: `KF-DEMO-${String(seq).padStart(4, "0")}`,
        requesterUserId: users.dispatch.id, approverUserId: opts.status === "SUBMITTED" ? null : users.manager.id, status: opts.status,
        senderName: "Kopano Freight dispatch (fictional)", recipientName: "Fictional customer receiving desk",
      },
    });
  }
  async function leg(m: { id: string; vehicleId: string; driverId: string; siteId: string }, direction: "EXIT" | "ENTRY", at: number, opts: { odometer: number; fail?: "body" | "seal"; open?: boolean } ) {
    seq += 1;
    const when = new Date(now.getTime() + at);
    const gate = m.siteId === dbn.id ? (VEHICLES.find((x) => id("vehicle", x.fleet) === m.vehicleId)?.capacity ?? 0) > 10 ? dbnHeavy : dbnGate : jhbGate;
    const denied = !!opts.fail;
    const event = await prisma.gateEvent.create({
      data: {
        id: id("gate-event", seq), tenantId: FLEET_DEMO_TENANT_ID, siteId: m.siteId, gateId: gate.id, direction, vehicleId: m.vehicleId, driverId: m.driverId,
        movementAuthorisationId: m.id, securityOfficerUserId: users.gate.id, inspectionTemplateId: template.id,
        status: opts.open ? "VEHICLE_CHECKS_IN_PROGRESS" : denied ? "DENIED" : "COMPLETED",
        identityVerificationResult: "MANUAL_VERIFIED_DEMO", identityVerifiedAt: when, startedAt: when,
        completedAt: opts.open ? null : new Date(when.getTime() + 12 * 60_000), decision: opts.open ? null : denied ? "DENIED" : "CLEARED",
        decisionByUserId: opts.open ? null : denied ? users.manager.id : users.gate.id, decisionAt: opts.open ? null : new Date(when.getTime() + 11 * 60_000),
        decisionReason: opts.open ? null : denied ? "Held for supervisor review (fictional demo scenario)." : "All checks passed.",
      },
    });
    const keys = opts.open ? ["licence", "reg", "body"] : Object.keys(itemIds);
    for (const key of keys) {
      const failed = opts.fail === key;
      const result = await prisma.gateEventInspectionItem.create({
        data: {
          id: id("result", `${seq}-${key}`), tenantId: FLEET_DEMO_TENANT_ID, gateEventId: event.id, inspectionItemId: itemIds[key],
          outcome: failed ? "FAIL" : "PASS", readingValue: key === "odometer" ? String(opts.odometer) : null, readingUnit: key === "odometer" ? "km" : null,
          comment: failed ? (key === "seal" ? "Seal number on doors does not match the approved trip." : "Fresh scrape and cracked lens, left rear.") : null,
          exceptionSeverity: failed ? "HIGH" : null, supervisorApprovalRequired: failed, recordedByUserId: users.gate.id, recordedAt: when,
        },
      });
      if (failed) {
        await prisma.exception.create({
          data: {
            id: id("exception", seq), tenantId: FLEET_DEMO_TENANT_ID, gateEventId: event.id, vehicleId: m.vehicleId, inspectionResultId: result.id,
            description: result.comment!, severity: "HIGH", requiresSupervisorApproval: true, raisedByUserId: users.gate.id, raisedAt: when,
            violationType: key === "seal" ? "SEAL_MISMATCH" : "NEW_DAMAGE_ON_RETURN",
          },
        });
      }
    }
    return event;
  }

  // Completed history over the last 3 weeks (feeds on-time returns).
  const history: Array<[number, number, number, string, string]> = [
    [0, -20, 0.2, "Fictional DC, Pietermaritzburg", "22 pallets packaged foods"], [3, -18, -0.5, "Fictional retailer, Umhlanga", "Chilled dairy, 6 t"],
    [4, -15, 1.4, "Fictional wholesaler, Midrand", "Hardware stock, 7 t"], [6, -12, -0.3, "Fictional site, Pinetown", "Tools and spares"],
    [10, -9, 0.1, "Fictional pharmacy chain, Westville", "Pharmaceuticals, 1.2 t"], [1, -7, 2.5, "Fictional port terminal, Durban", "40 ft container, empty return"],
    [11, -5, -0.4, "Fictional retailer, Sandton", "Electronics, 900 kg"], [12, -4, 0.0, "Staff shuttle, King Shaka Airport", "12 passengers"],
    [16, -3, -0.2, "Fictional mill, Richards Bay", "Bagged maize, 30 t"], [8, -2, 0.6, "Fictional client site, Ballito", "Sales visit"],
    [15, -1, -0.1, "Fictional client, Durban North", "Sales visit"], [17, -1, 0.3, "Fictional retailer, Rosebank", "Apparel, 1.5 t"],
  ];
  for (const [vi, dayOffset, lateHours, destination, cargo] of history) {
    const m = await movement(vi, { status: "COMPLETED", depart: dayOffset * DAY - 6 * H, ret: dayOffset * DAY, destination, cargo, seal: VEHICLES[vi].capacity && VEHICLES[vi].capacity! > 2 ? `SL-${700000 + vi * 97}` : undefined });
    await leg(m, "EXIT", dayOffset * DAY - 6 * H, { odometer: VEHICLES[vi].odometer - 900 });
    await leg(m, "ENTRY", dayOffset * DAY + lateHours * H, { odometer: VEHICLES[vi].odometer - 400 });
  }

  // Live board: trips on the road now.
  const onRoad = await movement(0, { status: "IN_PROGRESS", depart: -3 * H, ret: 5 * H, destination: "Fictional DC, Pietermaritzburg", cargo: "24 pallets canned goods, 31.2 t", seal: "SL-882041" });
  await leg(onRoad, "EXIT", -3 * H, { odometer: VEHICLES[0].odometer - 210 });
  const onRoad2 = await movement(5, { status: "IN_PROGRESS", depart: -2 * H, ret: 3 * H, destination: "Fictional fuel depot, Isipingo", cargo: "Diesel 50 ppm, 18 000 L (UN1202)", seal: "SL-882107" });
  await leg(onRoad2, "EXIT", -2 * H, { odometer: VEHICLES[5].odometer - 140 });
  const overdue = await movement(4, { status: "IN_PROGRESS", depart: -9 * H, ret: -2 * H, destination: "Fictional wholesaler, Germiston", cargo: "Building materials, 8 t", seal: "SL-882233" });
  await leg(overdue, "EXIT", -9 * H, { odometer: VEHICLES[4].odometer - 320 });
  const vanTrip = await movement(10, { status: "IN_PROGRESS", depart: -1.5 * H, ret: 2.5 * H, destination: "Fictional pharmacy, Umhlanga", cargo: "Medical consumables, 1.1 t", seal: "SL-882301" });
  await leg(vanTrip, "EXIT", -1.5 * H, { odometer: VEHICLES[10].odometer - 60 });

  // At the gate right now (checks in progress).
  const atGate = await movement(3, { status: "APPROVED", depart: -0.25 * H, ret: 6 * H, destination: "Fictional retailer, Ballito", cargo: "Chilled dairy, 7.4 t", seal: "SL-882350" });
  await leg(atGate, "EXIT", -0.2 * H, { odometer: VEHICLES[3].odometer, open: true });

  // Approved and waiting for the gate; one awaiting approval (for the live approval step).
  await movement(1, { status: "APPROVED", depart: 1 * H, ret: 10 * H, destination: "Fictional port terminal, Durban", cargo: "40 ft container MSKU 731 004-2", seal: "SL-882377" });
  await movement(16, { status: "SUBMITTED", depart: 2 * H, ret: 12 * H, destination: "Fictional mill, Richards Bay", cargo: "Bagged sugar, 30 t", seal: "SL-882390" });

  // Open exception: the last return of KF-102 failed a seal check.
  const sealCase = await movement(1, { status: "COMPLETED", depart: -30 * H, ret: -22 * H, destination: "Fictional DC, Pinetown", cargo: "Mixed retail stock, 21 t", seal: "SL-881990" });
  await leg(sealCase, "EXIT", -30 * H, { odometer: VEHICLES[1].odometer - 700 });
  await leg(sealCase, "ENTRY", -21.5 * H, { odometer: VEHICLES[1].odometer - 300, fail: "seal" });

  await prisma.auditLog.create({
    data: { tenantId: FLEET_DEMO_TENANT_ID, userId: null, action: "fleetDemo.seeded", entityType: "Tenant", entityId: FLEET_DEMO_TENANT_ID, reason: "Fictional demonstration data loaded by npm run fleet-demo:reset. Records before this entry were seeded, not performed in the app." },
  });

  return { users: ROLES.map(([role, local]) => `${fleetDemoEmail(local)} (${role})`) };
}
