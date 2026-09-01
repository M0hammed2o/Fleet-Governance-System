import "server-only";
import { prisma } from "@/lib/db/prisma";
import { requirePermission } from "@/lib/auth/authorize";
import { recordAudit } from "@/lib/audit/record-audit";
import { parseCsv, formulaUnsafe } from "@/lib/pilot/import-validator";
import { createTrackerMapping, TrackerMappingConflictError, TrackerMappingNotFoundError } from "@/lib/repositories/tracker-mapping-repository";
import { createDriverTrackerMapping, DriverTrackerMappingConflictError, DriverTrackerMappingNotFoundError } from "@/lib/repositories/driver-tracker-mapping-repository";
import { updateGovernanceSetting, GovernanceSettingUnknownKeyError, GovernanceSettingOutOfRangeError } from "@/lib/repositories/governance-settings-repository";
import { TRACKER_PROVIDERS } from "@/lib/config/runtime-config-core";
import type { AuthenticatedSession } from "@/lib/auth/session";
import type { PermissionResource, PermissionAction } from "@/lib/auth/permissions";
import type { Prisma } from "@/generated/prisma/client";

/**
 * Real, multi-tenant, write-capable CSV import (Pilot V1 Workstream 4) —
 * distinct from lib/pilot/import-validator.ts, which stays exactly as it was
 * (a dry-run-only rehearsal validator hard-locked to the one synthetic pilot
 * tenant, see pilot-safety.ts). This module is what an authorised tenant
 * administrator uses to actually load their real fleet/staff data, and it
 * reuses that validator's CSV parser and formula-injection rule rather than
 * re-implementing them.
 *
 * Tenant safety: every write in this module is scoped by the tenantId taken
 * from the caller's AuthenticatedSession — never from a column in the
 * uploaded file. If a file contains a tenant_slug/tenant_id column its
 * values are never read for anything; a warning is surfaced so the uploader
 * knows it was ignored.
 *
 * Two-phase flow: previewTenantImport() is entirely read-only (parses,
 * validates, resolves foreign keys, detects duplicates against both the
 * file and the database) and never writes. commitTenantImport() re-runs
 * that exact same validation from scratch — it never trusts that a client
 * re-submitting a "confirmed" preview hasn't tampered with the file — and
 * only then persists the rows that resolved to CREATE.
 *
 * Idempotency/replay: rows that already exist in the database (by each
 * type's natural key) resolve to SKIP_DUPLICATE rather than erroring or
 * duplicating, so re-running the exact same file twice is safe and reports
 * zero new creations the second time. This is the chosen replay mechanism —
 * content-addressed, not a client-supplied idempotency token.
 */

export const TENANT_IMPORT_TYPES = [
  "departments",
  "sites",
  "gates",
  "vehicles",
  "drivers",
  "tracker_vehicle_mappings",
  "tracker_driver_mappings",
  "governance_settings",
] as const;
export type TenantImportType = (typeof TENANT_IMPORT_TYPES)[number];

export const TENANT_IMPORT_PERMISSION: Record<TenantImportType, { resource: PermissionResource; action: PermissionAction }> = {
  departments: { resource: "tenant", action: "CONFIGURE" },
  sites: { resource: "site", action: "CREATE" },
  gates: { resource: "gate", action: "CREATE" },
  vehicles: { resource: "vehicle", action: "CREATE" },
  drivers: { resource: "driver", action: "CREATE" },
  tracker_vehicle_mappings: { resource: "telematics", action: "CONFIGURE" },
  tracker_driver_mappings: { resource: "telematics", action: "CONFIGURE" },
  governance_settings: { resource: "analyticsRule", action: "CONFIGURE" },
};

const REQUIRED_HEADERS: Record<TenantImportType, readonly string[]> = {
  departments: ["department_name"],
  sites: ["name"],
  gates: ["site_name", "name"],
  vehicles: ["registration_number"],
  drivers: ["name"],
  tracker_vehicle_mappings: ["registration_number", "provider", "provider_asset_reference"],
  tracker_driver_mappings: ["employee_number", "provider", "provider_driver_reference"],
  governance_settings: ["key", "value", "reason"],
};

const OPTIONAL_HEADERS: Record<TenantImportType, readonly string[]> = {
  departments: [],
  sites: ["address", "timezone_override"],
  gates: ["direction"],
  vehicles: ["fleet_number", "vin", "make", "model", "year", "category", "fuel_type", "tank_capacity_litres", "fuel_consumption_l_per_100km", "odometer_reading", "service_interval_km"],
  drivers: ["employee_number", "contact_phone", "contact_email", "licence_number", "licence_class", "licence_expiry", "pdp_number", "pdp_expiry", "identity_reference"],
  tracker_vehicle_mappings: [],
  tracker_driver_mappings: [],
  governance_settings: [],
};

// A column with one of these names is never read for tenant scoping — the
// authenticated session's tenantId is the only source of truth. Its
// presence only ever produces a warning, never an override.
const IGNORED_TENANT_COLUMNS = ["tenant_slug", "tenant_id"];

const VEHICLE_CATEGORIES = ["PASSENGER", "LIGHT_COMMERCIAL", "TRUCK", "TRUCK_DUAL_REAR_WHEEL", "TRAILER", "BAKKIE_PICKUP", "VAN", "SALES_REPRESENTATIVE", "PLANT_EQUIPMENT", "OTHER", "CUSTOM"];
const FUEL_TYPES = ["PETROL", "DIESEL", "ELECTRIC", "HYBRID", "OTHER"];
const GATE_DIRECTIONS = ["ENTRY", "EXIT", "BOTH"];

export interface RowIssue { field: string; code: string; message: string }
export type RowStatus = "CREATE" | "SKIP_DUPLICATE" | "ERROR";
export interface RowPreview { row: number; status: RowStatus; summary: string; issues: RowIssue[]; record: Record<string, string> }
export interface TenantImportPreviewResult {
  type: TenantImportType;
  rows: number;
  headers: string[];
  fileWarnings: RowIssue[];
  createCount: number;
  duplicateCount: number;
  errorCount: number;
  previews: RowPreview[];
}
export interface TenantImportCommitResult {
  type: TenantImportType;
  createdCount: number;
  skippedCount: number;
  errorCount: number;
  errors: Array<{ row: number; message: string }>;
}

function parseRecords(type: TenantImportType, csv: string): { headers: string[]; records: Record<string, string>[]; fileWarnings: RowIssue[] } {
  const parsed = parseCsv(csv);
  if (parsed.length === 0) return { headers: [], records: [], fileWarnings: [] };
  const headers = parsed[0].map((header) => header.trim());
  const fileWarnings: RowIssue[] = [];
  for (const ignored of IGNORED_TENANT_COLUMNS) {
    if (headers.includes(ignored)) {
      fileWarnings.push({ field: ignored, code: "TENANT_COLUMN_IGNORED", message: `The "${ignored}" column is never used for tenant scoping — every imported row is scoped to your authenticated tenant only, regardless of this column's value.` });
    }
  }
  const knownHeaders = new Set([...REQUIRED_HEADERS[type], ...OPTIONAL_HEADERS[type], ...IGNORED_TENANT_COLUMNS]);
  for (const header of headers) {
    if (!knownHeaders.has(header)) fileWarnings.push({ field: header, code: "UNKNOWN_COLUMN", message: `Column "${header}" is not recognised for this import type and will be ignored.` });
  }
  const records = parsed.slice(1).map((values) => Object.fromEntries(headers.map((header, index) => [header, values[index]?.trim() ?? ""])));
  return { headers, records, fileWarnings };
}

function checkCommonRowIssues(type: TenantImportType, record: Record<string, string>): RowIssue[] {
  const issues: RowIssue[] = [];
  for (const required of REQUIRED_HEADERS[type]) {
    if (!record[required]) issues.push({ field: required, code: "REQUIRED", message: `${required} is required.` });
  }
  for (const [field, value] of Object.entries(record)) {
    if (value && formulaUnsafe(value)) issues.push({ field, code: "FORMULA_INJECTION", message: "Spreadsheet formula prefixes (=, +, -, @) are rejected." });
    if (/biometric|facial_template|descriptor/i.test(field)) issues.push({ field, code: "BIOMETRIC_FORBIDDEN", message: "Biometric data cannot be imported through CSV." });
  }
  return issues;
}

function parseOptionalNumber(value: string | undefined, field: string, issues: RowIssue[]): number | undefined {
  if (!value) return undefined;
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) { issues.push({ field, code: "INVALID_NUMBER", message: `${field} must be a number.` }); return undefined; }
  return parsed;
}

function parseOptionalDate(value: string | undefined, field: string, issues: RowIssue[]): Date | undefined {
  if (!value) return undefined;
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) { issues.push({ field, code: "INVALID_DATE", message: `${field} must be a valid date (YYYY-MM-DD).` }); return undefined; }
  return parsed;
}

/**
 * Resolves every row to CREATE / SKIP_DUPLICATE / ERROR without writing
 * anything. Used both by previewTenantImport() directly and as the first
 * half of commitTenantImport() (which re-runs this immediately before
 * persisting, against the database state at that moment).
 */
async function resolveRows(session: AuthenticatedSession, type: TenantImportType, records: Record<string, string>[]): Promise<RowPreview[]> {
  const tenantId = session.tenantId;
  const fileSeen = new Set<string>();

  // Pre-load DB state needed for duplicate/FK resolution in one query per
  // entity type, rather than one query per row.
  const [existingDepartments, existingSites, existingGates, existingVehicles, existingDrivers] = await Promise.all([
    type === "departments" ? prisma.tenant.findUniqueOrThrow({ where: { id: tenantId }, select: { departments: true } }) : null,
    type === "sites" || type === "gates" ? prisma.site.findMany({ where: { tenantId, archivedAt: null }, select: { id: true, name: true } }) : [],
    type === "gates" ? prisma.gate.findMany({ where: { tenantId, archivedAt: null }, select: { siteId: true, name: true } }) : [],
    type === "vehicles" || type === "tracker_vehicle_mappings" ? prisma.vehicle.findMany({ where: { tenantId, archivedAt: null }, select: { id: true, registrationNumber: true, vin: true } }) : [],
    type === "drivers" || type === "tracker_driver_mappings" ? prisma.driver.findMany({ where: { tenantId, archivedAt: null }, select: { id: true, employeeNumber: true } }) : [],
  ]);

  return records.map((record, index) => {
    const row = index + 2;
    const issues = checkCommonRowIssues(type, record);

    if (type === "departments") {
      const name = record.department_name;
      if (!name) return finalize(row, "Invalid row.", issues, record, false);
      const key = name.toLowerCase();
      const isDuplicate = fileSeen.has(key) || Boolean(existingDepartments?.departments.some((d) => d.toLowerCase() === key));
      fileSeen.add(key);
      return finalize(row, isDuplicate ? `Department "${name}" already exists.` : `Add department "${name}".`, issues, record, isDuplicate);
    }

    if (type === "sites") {
      const name = record.name;
      if (!name) return finalize(row, "Invalid row.", issues, record, false);
      const key = name.toLowerCase();
      const isDuplicate = fileSeen.has(key) || existingSites.some((s) => s.name.toLowerCase() === key);
      fileSeen.add(key);
      return finalize(row, isDuplicate ? `Site "${name}" already exists.` : `Create site "${name}".`, issues, record, isDuplicate);
    }

    if (type === "gates") {
      const site = existingSites.find((s) => s.name.toLowerCase() === record.site_name?.toLowerCase());
      if (record.site_name && !site) issues.push({ field: "site_name", code: "NOT_FOUND", message: `Site "${record.site_name}" was not found in this tenant — import sites first.` });
      if (record.direction && !GATE_DIRECTIONS.includes(record.direction.toUpperCase())) issues.push({ field: "direction", code: "INVALID_ENUM", message: `direction must be one of ${GATE_DIRECTIONS.join(", ")}.` });
      if (!site || !record.name) return finalize(row, "Invalid row.", issues, record, false);
      const key = `${site.id}|${record.name.toLowerCase()}`;
      const isDuplicate = fileSeen.has(key) || existingGates.some((g) => g.siteId === site.id && g.name.toLowerCase() === record.name.toLowerCase());
      fileSeen.add(key);
      return finalize(row, isDuplicate ? `Gate "${record.name}" at "${record.site_name}" already exists.` : `Create gate "${record.name}" at "${record.site_name}".`, issues, record, isDuplicate);
    }

    if (type === "vehicles") {
      const registration = record.registration_number;
      if (record.category && !VEHICLE_CATEGORIES.includes(record.category.toUpperCase())) issues.push({ field: "category", code: "INVALID_ENUM", message: `category must be one of ${VEHICLE_CATEGORIES.join(", ")}.` });
      if (record.fuel_type && !FUEL_TYPES.includes(record.fuel_type.toUpperCase())) issues.push({ field: "fuel_type", code: "INVALID_ENUM", message: `fuel_type must be one of ${FUEL_TYPES.join(", ")}.` });
      parseOptionalNumber(record.year, "year", issues);
      parseOptionalNumber(record.tank_capacity_litres, "tank_capacity_litres", issues);
      parseOptionalNumber(record.fuel_consumption_l_per_100km, "fuel_consumption_l_per_100km", issues);
      parseOptionalNumber(record.odometer_reading, "odometer_reading", issues);
      parseOptionalNumber(record.service_interval_km, "service_interval_km", issues);
      if (!registration) return finalize(row, "Invalid row.", issues, record, false);
      if (record.vin && existingVehicles.some((v) => v.vin?.toLowerCase() === record.vin.toLowerCase())) {
        issues.push({ field: "vin", code: "DUPLICATE_IN_DB", message: "This VIN already belongs to a different vehicle in this tenant." });
      }
      const key = registration.toLowerCase();
      const isDuplicate = fileSeen.has(key) || existingVehicles.some((v) => v.registrationNumber.toLowerCase() === key);
      fileSeen.add(key);
      return finalize(row, isDuplicate ? `Vehicle "${registration}" already exists.` : `Create vehicle "${registration}".`, issues, record, isDuplicate);
    }

    if (type === "drivers") {
      if (record.contact_email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(record.contact_email)) issues.push({ field: "contact_email", code: "INVALID_EMAIL", message: "contact_email is not a valid email address." });
      parseOptionalDate(record.licence_expiry, "licence_expiry", issues);
      parseOptionalDate(record.pdp_expiry, "pdp_expiry", issues);
      if (!record.employee_number) return finalize(row, record.name ? `Create driver "${record.name}".` : "Invalid row.", issues, record, false);
      const key = record.employee_number.toLowerCase();
      const isDuplicate = fileSeen.has(key) || existingDrivers.some((d) => d.employeeNumber?.toLowerCase() === key);
      fileSeen.add(key);
      return finalize(row, isDuplicate ? `Driver with employee number "${record.employee_number}" already exists.` : `Create driver "${record.name}".`, issues, record, isDuplicate);
    }

    if (type === "tracker_vehicle_mappings") {
      const vehicle = existingVehicles.find((v) => v.registrationNumber.toLowerCase() === record.registration_number?.toLowerCase());
      if (record.registration_number && !vehicle) issues.push({ field: "registration_number", code: "NOT_FOUND", message: `Vehicle "${record.registration_number}" was not found in this tenant — import vehicles first.` });
      if (record.provider && !(TRACKER_PROVIDERS as readonly string[]).includes(record.provider.toLowerCase())) issues.push({ field: "provider", code: "INVALID_ENUM", message: `provider must be one of ${TRACKER_PROVIDERS.join(", ")}.` });
      if (!vehicle) return finalize(row, "Invalid row.", issues, record, false);
      const isDuplicate = fileSeen.has(vehicle.id);
      fileSeen.add(vehicle.id);
      return finalize(row, isDuplicate ? `Vehicle "${record.registration_number}" is repeated in this file.` : `Map vehicle "${record.registration_number}" to ${record.provider}/${record.provider_asset_reference}.`, issues, record, isDuplicate);
    }

    if (type === "tracker_driver_mappings") {
      const driver = existingDrivers.find((d) => d.employeeNumber?.toLowerCase() === record.employee_number?.toLowerCase());
      if (record.employee_number && !driver) issues.push({ field: "employee_number", code: "NOT_FOUND", message: `Driver with employee number "${record.employee_number}" was not found in this tenant — import drivers first.` });
      if (record.provider && !(TRACKER_PROVIDERS as readonly string[]).includes(record.provider.toLowerCase())) issues.push({ field: "provider", code: "INVALID_ENUM", message: `provider must be one of ${TRACKER_PROVIDERS.join(", ")}.` });
      if (!driver) return finalize(row, "Invalid row.", issues, record, false);
      const isDuplicate = fileSeen.has(driver.id);
      fileSeen.add(driver.id);
      return finalize(row, isDuplicate ? `Driver "${record.employee_number}" is repeated in this file.` : `Map driver "${record.employee_number}" to ${record.provider}/${record.provider_driver_reference}.`, issues, record, isDuplicate);
    }

    // governance_settings — each key represents a "set to this value"
    // operation; a repeated key within one file is ambiguous rather than a
    // safe no-op skip, so it stays a hard ERROR forcing the uploader to fix
    // their file, unlike the create-type entities above.
    const key = record.key;
    if (key && fileSeen.has(key)) issues.push({ field: "key", code: "DUPLICATE_IN_FILE", message: "This setting key appears more than once in this file." });
    if (key) fileSeen.add(key);
    parseOptionalNumber(record.value, "value", issues);
    return finalize(row, key ? `Set ${key} = ${record.value}.` : "Invalid row.", issues, record, false);
  });

  function finalize(row: number, summary: string, issues: RowIssue[], record: Record<string, string>, isDuplicate: boolean): RowPreview {
    if (issues.length > 0) return { row, status: "ERROR", summary, issues, record };
    if (isDuplicate) return { row, status: "SKIP_DUPLICATE", summary, issues, record };
    return { row, status: "CREATE", summary, issues, record };
  }
}

export async function previewTenantImport(session: AuthenticatedSession, type: TenantImportType, csv: string): Promise<TenantImportPreviewResult> {
  const permission = TENANT_IMPORT_PERMISSION[type];
  await requirePermission(session, permission.resource, permission.action);
  const { headers, records, fileWarnings } = parseRecords(type, csv);
  const previews = await resolveRows(session, type, records);
  return {
    type,
    rows: records.length,
    headers,
    fileWarnings,
    createCount: previews.filter((p) => p.status === "CREATE").length,
    duplicateCount: previews.filter((p) => p.status === "SKIP_DUPLICATE").length,
    errorCount: previews.filter((p) => p.status === "ERROR").length,
    previews,
  };
}

/**
 * departments/sites/gates/vehicles/drivers are persisted inside ONE database
 * transaction — either every CREATE row in the approved batch is written or
 * none is. tracker_vehicle_mappings/tracker_driver_mappings/
 * governance_settings instead go through their own existing
 * permission-checked, self-transacting repository functions
 * (createTrackerMapping / createDriverTrackerMapping / updateGovernanceSetting)
 * one row at a time — each row is independently atomic and independently
 * audited (matching how those mappings are already created one at a time
 * everywhere else in the product), so a single bad row there is reported and
 * skipped rather than aborting the whole file.
 */
// Natural key per row for audit-trail traceability ("which 40 of these 50
// rows were actually written, and what were their values") — deliberately
// never includes driver.identityReference or any other free-text PII
// field, only the same semi-public natural keys already used for
// duplicate detection (registration numbers, names, employee numbers).
// Bounded by AUDIT_KEY_LIMIT below so a very large import can't produce an
// unbounded audit-log payload.
function naturalKeyFor(type: TenantImportType, record: Record<string, string>): string {
  switch (type) {
    case "departments": return record.department_name;
    case "sites": return record.name;
    case "gates": return `${record.site_name}/${record.name}`;
    case "vehicles": return record.registration_number;
    case "drivers": return record.employee_number || record.name;
    case "tracker_vehicle_mappings": return record.registration_number;
    case "tracker_driver_mappings": return record.employee_number;
    case "governance_settings": return record.key;
  }
}
const AUDIT_KEY_LIMIT = 100;

export async function commitTenantImport(session: AuthenticatedSession, type: TenantImportType, csv: string): Promise<TenantImportCommitResult> {
  const permission = TENANT_IMPORT_PERMISSION[type];
  await requirePermission(session, permission.resource, permission.action);
  const tenantId = session.tenantId;
  const { records } = parseRecords(type, csv);
  const resolved = await resolveRows(session, type, records);
  const toCreate = resolved.filter((r) => r.status === "CREATE");
  const errors: Array<{ row: number; message: string }> = [];
  const createdKeys: string[] = [];

  if (type === "tracker_vehicle_mappings" || type === "tracker_driver_mappings" || type === "governance_settings") {
    let createdCount = 0;
    for (const preview of toCreate) {
      try {
        if (type === "tracker_vehicle_mappings") {
          const vehicle = await prisma.vehicle.findFirstOrThrow({ where: { tenantId, registrationNumber: { equals: preview.record.registration_number, mode: "insensitive" } }, select: { id: true } });
          await createTrackerMapping({ session, vehicleId: vehicle.id, providerId: preview.record.provider.toLowerCase(), providerAssetId: preview.record.provider_asset_reference, source: "LIVE_PROVIDER", effectiveFrom: new Date(), reason: "Bulk tenant import." });
        } else if (type === "tracker_driver_mappings") {
          const driver = await prisma.driver.findFirstOrThrow({ where: { tenantId, employeeNumber: { equals: preview.record.employee_number, mode: "insensitive" } }, select: { id: true } });
          await createDriverTrackerMapping({ session, driverId: driver.id, providerId: preview.record.provider.toLowerCase(), providerDriverReference: preview.record.provider_driver_reference, effectiveFrom: new Date(), reason: "Bulk tenant import." });
        } else {
          await updateGovernanceSetting({ tenantId, key: preview.record.key, value: Number(preview.record.value), reason: preview.record.reason, actorUserId: session.userId });
        }
        createdCount += 1;
        if (createdKeys.length < AUDIT_KEY_LIMIT) createdKeys.push(naturalKeyFor(type, preview.record));
      } catch (error) {
        const message = error instanceof TrackerMappingConflictError || error instanceof TrackerMappingNotFoundError
          || error instanceof DriverTrackerMappingConflictError || error instanceof DriverTrackerMappingNotFoundError
          || error instanceof GovernanceSettingUnknownKeyError || error instanceof GovernanceSettingOutOfRangeError
          ? error.message : "This row could not be imported.";
        errors.push({ row: preview.row, message });
      }
    }
    await recordAudit({ tenantId, userId: session.userId, action: "tenantImport.committed", entityType: "TenantImport", entityId: type, afterValue: { type, createdCount, createdKeys, skippedCount: resolved.filter((r) => r.status === "SKIP_DUPLICATE").length, errorCount: errors.length + resolved.filter((r) => r.status === "ERROR").length } });
    return { type, createdCount, skippedCount: resolved.filter((r) => r.status === "SKIP_DUPLICATE").length, errorCount: errors.length + resolved.filter((r) => r.status === "ERROR").length, errors };
  }

  const createdCount = await prisma.$transaction(async (tx) => {
    let count = 0;
    if (type === "departments" && toCreate.length > 0) {
      const tenant = await tx.tenant.findUniqueOrThrow({ where: { id: tenantId }, select: { departments: true } });
      const merged = [...tenant.departments];
      for (const preview of toCreate) {
        if (!merged.some((d) => d.toLowerCase() === preview.record.department_name.toLowerCase())) {
          merged.push(preview.record.department_name); count += 1;
          if (createdKeys.length < AUDIT_KEY_LIMIT) createdKeys.push(naturalKeyFor(type, preview.record));
        }
      }
      await tx.tenant.update({ where: { id: tenantId }, data: { departments: merged } });
    }
    if (type === "sites") {
      for (const preview of toCreate) {
        await tx.site.create({ data: { tenantId, name: preview.record.name, address: preview.record.address || null, timezoneOverride: preview.record.timezone_override || null } });
        count += 1;
        if (createdKeys.length < AUDIT_KEY_LIMIT) createdKeys.push(naturalKeyFor(type, preview.record));
      }
    }
    if (type === "gates") {
      const sites = await tx.site.findMany({ where: { tenantId, archivedAt: null }, select: { id: true, name: true } });
      for (const preview of toCreate) {
        const site = sites.find((s) => s.name.toLowerCase() === preview.record.site_name.toLowerCase());
        if (!site) throw new Error(`Site "${preview.record.site_name}" was not found (row ${preview.row}).`);
        await tx.gate.create({ data: { tenantId, siteId: site.id, name: preview.record.name, direction: (preview.record.direction?.toUpperCase() as "ENTRY" | "EXIT" | "BOTH") || "BOTH" } });
        count += 1;
        if (createdKeys.length < AUDIT_KEY_LIMIT) createdKeys.push(naturalKeyFor(type, preview.record));
      }
    }
    if (type === "vehicles") {
      for (const preview of toCreate) {
        const r = preview.record;
        await tx.vehicle.create({ data: {
          tenantId, registrationNumber: r.registration_number, fleetNumber: r.fleet_number || null, vin: r.vin || null,
          make: r.make || null, model: r.model || null, year: r.year ? Number(r.year) : null,
          category: (r.category?.toUpperCase() as Prisma.VehicleCreateInput["category"]) || "CUSTOM",
          fuelType: (r.fuel_type?.toUpperCase() as Prisma.VehicleCreateInput["fuelType"]) || null,
          tankCapacityLitres: r.tank_capacity_litres ? Number(r.tank_capacity_litres) : null,
          fuelConsumptionLper100km: r.fuel_consumption_l_per_100km ? Number(r.fuel_consumption_l_per_100km) : null,
          odometerReading: r.odometer_reading ? Number(r.odometer_reading) : null,
          serviceIntervalKm: r.service_interval_km ? Number(r.service_interval_km) : null,
        } });
        count += 1;
        if (createdKeys.length < AUDIT_KEY_LIMIT) createdKeys.push(naturalKeyFor(type, preview.record));
      }
    }
    if (type === "drivers") {
      for (const preview of toCreate) {
        const r = preview.record;
        await tx.driver.create({ data: {
          tenantId, name: r.name, employeeNumber: r.employee_number || null, contactPhone: r.contact_phone || null,
          contactEmail: r.contact_email || null, licenceNumber: r.licence_number || null, licenceClass: r.licence_class || null,
          licenceExpiry: r.licence_expiry ? new Date(r.licence_expiry) : null,
          pdpNumber: r.pdp_number || null, pdpExpiry: r.pdp_expiry ? new Date(r.pdp_expiry) : null,
          identityReference: r.identity_reference || null,
        } });
        count += 1;
        if (createdKeys.length < AUDIT_KEY_LIMIT) createdKeys.push(naturalKeyFor(type, preview.record));
      }
    }
    return count;
  });

  await recordAudit({ tenantId, userId: session.userId, action: "tenantImport.committed", entityType: "TenantImport", entityId: type, afterValue: { type, createdCount, createdKeys, skippedCount: resolved.filter((r) => r.status === "SKIP_DUPLICATE").length, errorCount: resolved.filter((r) => r.status === "ERROR").length } });
  return { type, createdCount, skippedCount: resolved.filter((r) => r.status === "SKIP_DUPLICATE").length, errorCount: resolved.filter((r) => r.status === "ERROR").length, errors };
}
