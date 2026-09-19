import "server-only";
import { prisma } from "@/lib/db/prisma";
import { tenantWhere } from "@/lib/db/tenant-scope";
import { getGovernanceSettingValue, GOVERNANCE_SETTING_KEYS } from "@/lib/repositories/governance-settings-repository";
import { overdueCutoff, overdueMovementFilter } from "@/lib/movements/overdue";
// See my-day.ts: `satisfies` stops enum literals widening through tenantWhere's generic.
import type { Prisma } from "@/generated/prisma/client";

/**
 * The four numbers an owner asks for first — how many vehicles are out, how many are on site,
 * how many could go out now, and how many are late back — plus one compliance percentage.
 *
 * Every number here is defined once and stated in FLEET_STATUS_DEFINITIONS, which the UI shows
 * next to the figures. That is deliberate: before this, the web dashboard counted overdue as
 * IN_PROGRESS past the grace period while the mobile owner screen counted every non-terminal
 * movement past its return time, so the same fleet could show two different "overdue" numbers
 * with nothing on either screen explaining the difference.
 */
export const FLEET_STATUS_DEFINITIONS = {
  fleetSize: "Vehicles on your fleet list that have not been archived.",
  out: "Vehicles with a movement in progress — they have left the site and have not been checked back in.",
  onSite: "Every other vehicle on the fleet list. This includes vehicles in the workshop, which are on site but not available.",
  available: "On site and marked operational — a vehicle you could dispatch right now.",
  overdue: "Out, and past the expected return time allowing this company's late-return grace period. Always a subset of Out.",
  compliancePercentage:
    "The share of fleet vehicles with no expired compliance document. A vehicle with no documents loaded is not counted against you — the platform cannot know what that vehicle should have — so vehiclesWithoutDocuments is reported separately and should be read alongside this figure.",
} as const;

export interface FleetStatusSummary {
  fleetSize: number;
  out: number;
  onSite: number;
  available: number;
  overdue: number;
  compliance: {
    /** Null when there are no vehicles: an empty fleet is not 100% compliant, it is unknown. */
    percentage: number | null;
    vehiclesWithExpiredDocuments: number;
    /** Not counted as non-compliant, reported so the percentage is never read as "all loaded". */
    vehiclesWithoutDocuments: number;
  };
  /** Echoed back so a screen can show the grace period the overdue number actually used. */
  lateReturnToleranceMinutes: number;
}

export async function getFleetStatusSummary(tenantId: string, now = new Date()): Promise<FleetStatusSummary> {
  const lateReturnToleranceMinutes = await getGovernanceSettingValue(
    tenantId,
    GOVERNANCE_SETTING_KEYS.LATE_RETURN_TOLERANCE_MINUTES,
  );
  const cutoff = overdueCutoff(now, lateReturnToleranceMinutes);

  const [vehicles, outRows, overdueRows, expiredDocRows, anyDocRows] = await Promise.all([
    prisma.vehicle.findMany({
      where: tenantWhere(tenantId, { archivedAt: null }),
      select: { id: true, operationalStatus: true },
    }),
    prisma.movementAuthorisation.findMany({
      where: tenantWhere(tenantId, { status: "IN_PROGRESS" } satisfies Prisma.MovementAuthorisationWhereInput),
      distinct: ["vehicleId"],
      select: { vehicleId: true },
    }),
    prisma.movementAuthorisation.findMany({
      where: tenantWhere(tenantId, overdueMovementFilter(cutoff) satisfies Prisma.MovementAuthorisationWhereInput),
      distinct: ["vehicleId"],
      select: { vehicleId: true },
    }),
    prisma.complianceDocument.findMany({
      where: tenantWhere(tenantId, { archivedAt: null, vehicleId: { not: null }, expiryDate: { lt: now } }),
      distinct: ["vehicleId"],
      select: { vehicleId: true },
    }),
    prisma.complianceDocument.findMany({
      where: tenantWhere(tenantId, { archivedAt: null, vehicleId: { not: null } }),
      distinct: ["vehicleId"],
      select: { vehicleId: true },
    }),
  ]);

  // Everything is counted against the current fleet list, so a movement or document left
  // pointing at an archived vehicle can never push a count above the fleet size.
  const fleet = new Set(vehicles.map((vehicle) => vehicle.id));
  const inFleet = (rows: { vehicleId: string | null }[]) =>
    new Set(rows.map((row) => row.vehicleId).filter((id): id is string => id !== null && fleet.has(id)));

  const out = inFleet(outRows);
  const overdue = inFleet(overdueRows);
  const withExpiredDocuments = inFleet(expiredDocRows);
  const withAnyDocument = inFleet(anyDocRows);

  const fleetSize = vehicles.length;
  const available = vehicles.filter(
    (vehicle) => vehicle.operationalStatus === "OPERATIONAL" && !out.has(vehicle.id),
  ).length;

  return {
    fleetSize,
    out: out.size,
    onSite: fleetSize - out.size,
    available,
    overdue: overdue.size,
    compliance: {
      percentage: fleetSize === 0 ? null : Math.round(((fleetSize - withExpiredDocuments.size) / fleetSize) * 100),
      vehiclesWithExpiredDocuments: withExpiredDocuments.size,
      vehiclesWithoutDocuments: fleetSize - withAnyDocument.size,
    },
    lateReturnToleranceMinutes,
  };
}
