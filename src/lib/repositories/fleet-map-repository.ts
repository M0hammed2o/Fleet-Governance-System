import "server-only";
import { prisma } from "@/lib/db/prisma";
import { tenantWhere } from "@/lib/db/tenant-scope";
import { classifyTrackerFreshness, type TrackerFreshness } from "@/lib/telematics/integration-contract";
import { computeCurrentStopDwellMinutes } from "@/lib/telematics/stop-detection";

// Bounded read, not a second warehouse: enough recent samples per vehicle to
// confirm a current stop-dwell run (same bound Phase 6's live dwell check
// uses), never the vehicle's full history.
const RECENT_SAMPLE_LOOKBACK_HOURS = 12;
const RECENT_SAMPLES_PER_VEHICLE = 60;

export interface FleetMapVehicleEntry {
  vehicleId: string;
  registrationNumber: string;
  fleetNumber: string | null;
  category: string;
  operationalStatus: string;
  assignedDriver: { id: string; name: string } | null;
  activeMovement: {
    id: string;
    referenceCode: string;
    movementType: string;
    driver: { id: string; name: string } | null;
  } | null;
  position: { latitude: number; longitude: number } | null;
  headingDegrees: number | null;
  speedKmh: number | null;
  ignitionOn: boolean | null;
  lastUpdateAt: Date | null;
  stopDurationMinutes: number;
  trackerHealth: TrackerFreshness;
  /** True when the latest reading came from the local synthetic simulator, never presented as a live position without this being visible to the caller. */
  isSynthetic: boolean;
}

/**
 * One current-state row per active vehicle for the Fleet Map (Phase 7).
 * Reads only normalized Vehicle/TelematicsEvent/MovementAuthorisation state
 * already maintained by telematics-repository.ts and the movement/gate
 * flows — no second raw tracker warehouse, no fleet-map-specific storage.
 */
export async function getFleetMapSnapshot(tenantId: string, now: Date = new Date()): Promise<FleetMapVehicleEntry[]> {
  const lookbackStart = new Date(now.getTime() - RECENT_SAMPLE_LOOKBACK_HOURS * 60 * 60 * 1000);

  const vehicles = await prisma.vehicle.findMany({
    where: tenantWhere(tenantId, { archivedAt: null }),
    select: {
      id: true,
      registrationNumber: true,
      fleetNumber: true,
      category: true,
      operationalStatus: true,
      gpsLastCommunicationAt: true,
      assignedDriver: { select: { id: true, name: true } },
      movementAuthorisations: {
        where: { status: "IN_PROGRESS" },
        take: 1,
        select: {
          id: true,
          referenceCode: true,
          movementType: true,
          driver: { select: { id: true, name: true } },
        },
      },
      telematicsEvents: {
        where: { recordedAt: { gte: lookbackStart } },
        orderBy: { recordedAt: "desc" },
        take: RECENT_SAMPLES_PER_VEHICLE,
        select: { latitude: true, longitude: true, speedKmh: true, ignitionOn: true, headingDegrees: true, recordedAt: true, isSynthetic: true },
      },
    },
    orderBy: { registrationNumber: "asc" },
  });

  return vehicles.map((vehicle) => {
    // Reverse to chronological order for the dwell-run walk.
    const samplesChronological = [...vehicle.telematicsEvents].reverse();
    const latest = samplesChronological.at(-1) ?? null;
    const lastUpdateAt = latest?.recordedAt ?? vehicle.gpsLastCommunicationAt ?? null;

    return {
      vehicleId: vehicle.id,
      registrationNumber: vehicle.registrationNumber,
      fleetNumber: vehicle.fleetNumber,
      category: vehicle.category,
      operationalStatus: vehicle.operationalStatus,
      assignedDriver: vehicle.assignedDriver,
      activeMovement: vehicle.movementAuthorisations[0] ?? null,
      position: latest?.latitude != null && latest?.longitude != null ? { latitude: latest.latitude, longitude: latest.longitude } : null,
      headingDegrees: latest?.headingDegrees ?? null,
      speedKmh: latest?.speedKmh ?? null,
      ignitionOn: latest?.ignitionOn ?? null,
      lastUpdateAt,
      stopDurationMinutes: computeCurrentStopDwellMinutes(samplesChronological),
      trackerHealth: classifyTrackerFreshness(lastUpdateAt, now),
      isSynthetic: latest?.isSynthetic ?? false,
    };
  });
}
