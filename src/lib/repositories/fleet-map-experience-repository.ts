import "server-only";
import { prisma } from "@/lib/db/prisma";
import { tenantWhere } from "@/lib/db/tenant-scope";
import { getFleetOverview } from "@/lib/repositories/fleet-overview-repository";
import { FLEET_TYPES } from "@/lib/fleet-ui/vehicle-types";

/**
 * Fleet Map data. Positions come only from stored TelematicsEvent rows; each
 * carries isSynthetic, and the UI shows Simulation Mode whenever any position
 * on screen is synthetic. Nothing here interpolates or invents a position.
 */

export type MapGroup = "trucks" | "sales" | "company";

export interface MapPosition { lat: number; lng: number; at: string; speed: number | null; heading: number | null; synthetic: boolean; note: string | null }

export async function getFleetMapState(tenantId: string) {
  const overview = await getFleetOverview(tenantId);
  const ids = overview.vehicles.map((v) => v.id);
  const [latest, vehicles, active] = await Promise.all([
    prisma.telematicsEvent.findMany({
      where: tenantWhere(tenantId, { vehicleId: { in: ids }, latitude: { not: null }, longitude: { not: null } }),
      orderBy: { recordedAt: "desc" },
      distinct: ["vehicleId"],
      select: { vehicleId: true, latitude: true, longitude: true, recordedAt: true, speedKmh: true, headingDegrees: true, isSynthetic: true, confidenceLimitations: true },
    }),
    prisma.vehicle.findMany({ where: tenantWhere(tenantId, { id: { in: ids } }), select: { id: true, category: true, operationalStatus: true } }),
    prisma.movementAuthorisation.findMany({
      where: tenantWhere(tenantId, { vehicleId: { in: ids }, status: "IN_PROGRESS" as const }),
      select: { id: true, vehicleId: true, movementType: true, referenceCode: true, destination: true, expectedReturnAt: true, purpose: true, site: { select: { name: true } }, gateEvents: { where: { direction: "EXIT", decision: "CLEARED" }, select: { completedAt: true }, take: 1 } },
    }),
  ]);
  const pos = new Map(latest.map((p) => [p.vehicleId, p]));
  const meta = new Map(vehicles.map((v) => [v.id, v]));
  const trip = new Map(active.map((m) => [m.vehicleId, m]));

  const tracks = await Promise.all(
    active.map(async (m) => {
      const since = m.gateEvents[0]?.completedAt;
      if (!since) return [m.vehicleId, [] as MapPosition[]] as const;
      const pts = await prisma.telematicsEvent.findMany({
        where: tenantWhere(tenantId, { vehicleId: m.vehicleId, recordedAt: { gte: since }, latitude: { not: null } }),
        orderBy: { recordedAt: "asc" },
        select: { latitude: true, longitude: true, recordedAt: true, speedKmh: true, headingDegrees: true, isSynthetic: true, confidenceLimitations: true },
        take: 2000,
      });
      return [m.vehicleId, pts.map(toPosition)] as const;
    }),
  );
  const trackBy = new Map(tracks);

  const out = overview.vehicles.map((v) => {
    const p = pos.get(v.id);
    const m = trip.get(v.id);
    const vm = meta.get(v.id);
    const group: MapGroup = v.type && FLEET_TYPES[v.type].group === "heavy" ? "trucks" : vm?.category === "SALES_REPRESENTATIVE" ? "sales" : "company";
    const maintenance = vm?.operationalStatus === "WORKSHOP_LOCKOUT" || m?.movementType === "MAINTENANCE";
    return {
      ...v,
      group,
      maintenance,
      available: v.status === "idle" && vm?.operationalStatus === "OPERATIONAL",
      activeTrip: m
        ? { id: m.id, ref: m.referenceCode, type: m.movementType, from: m.site.name, to: m.destination ?? "—", purpose: m.purpose, departedAt: m.gateEvents[0]?.completedAt?.toISOString() ?? null, expectedReturnAt: m.expectedReturnAt?.toISOString() ?? null, track: trackBy.get(v.id) ?? [] }
        : null,
      position: p ? toPosition(p) : null,
    };
  });
  return {
    tenant: overview.tenant,
    drivers: overview.drivers,
    vehicles: out,
    simulation: latest.some((p) => p.isSynthetic),
    generatedAt: new Date().toISOString(),
  };
}

function toPosition(p: { latitude: number | null; longitude: number | null; recordedAt: Date; speedKmh: number | null; headingDegrees: number | null; isSynthetic: boolean; confidenceLimitations: string | null }): MapPosition {
  return { lat: p.latitude!, lng: p.longitude!, at: p.recordedAt.toISOString(), speed: p.speedKmh, heading: p.headingDegrees, synthetic: p.isSynthetic, note: p.confidenceLimitations };
}

/** Trips for one vehicle in a date range (departure-gate time), newest first. */
export async function getVehicleTripHistory(tenantId: string, vehicleId: string, from: Date, to: Date) {
  const vehicle = await prisma.vehicle.findFirst({ where: tenantWhere(tenantId, { id: vehicleId }), select: { id: true } });
  if (!vehicle) return null;
  const trips = await prisma.movementAuthorisation.findMany({
    where: tenantWhere(tenantId, { vehicleId, status: { in: ["COMPLETED", "IN_PROGRESS"] as Array<"COMPLETED" | "IN_PROGRESS"> }, gateEvents: { some: { direction: "EXIT" as const, decision: "CLEARED" as const, completedAt: { gte: from, lte: to } } } }),
    orderBy: { expectedDepartureAt: "desc" },
    take: 200,
    select: {
      id: true, referenceCode: true, movementType: true, status: true, destination: true, purpose: true, approvedCargoSummary: true,
      site: { select: { name: true } }, driver: { select: { id: true, name: true } }, reconciliation: { select: { kmTravelled: true } },
      gateEvents: { where: { decision: "CLEARED" }, select: { direction: true, completedAt: true } },
    },
  });
  const ids = trips.map((t) => t.id);
  const tracked = ids.length
    ? await prisma.telematicsEvent.groupBy({ by: ["providerReference"], where: tenantWhere(tenantId, { vehicleId, providerReference: { in: ids } }), _count: { _all: true }, orderBy: { providerReference: "asc" } })
    : [];
  const trackCount = new Map(tracked.map((r) => [r.providerReference, (r._count as { _all: number } | undefined)?._all ?? 0]));
  return trips.map((t) => {
    const out = t.gateEvents.find((g) => g.direction === "EXIT")?.completedAt ?? null;
    const back = t.gateEvents.find((g) => g.direction === "ENTRY")?.completedAt ?? null;
    return {
      id: t.id, ref: t.referenceCode, type: t.movementType, status: t.status, from: t.site.name, to: t.destination ?? "—", purpose: t.purpose, cargo: t.approvedCargoSummary,
      driver: t.driver, departedAt: out?.toISOString() ?? null, returnedAt: back?.toISOString() ?? null, km: t.reconciliation?.kmTravelled ?? null, points: trackCount.get(t.id) ?? 0,
    };
  });
}

/** Recorded positions for one trip (tenant-scoped), between its departure and return gate events. */
export async function getTripTrack(tenantId: string, movementId: string) {
  const m = await prisma.movementAuthorisation.findFirst({
    where: tenantWhere(tenantId, { id: movementId }),
    select: { id: true, vehicleId: true, referenceCode: true, destination: true, site: { select: { name: true } }, gateEvents: { where: { decision: "CLEARED" }, select: { direction: true, completedAt: true } } },
  });
  if (!m) return null;
  const out = m.gateEvents.find((g) => g.direction === "EXIT")?.completedAt;
  const back = m.gateEvents.find((g) => g.direction === "ENTRY")?.completedAt ?? new Date();
  if (!out) return { movementId: m.id, points: [] as MapPosition[] };
  const pts = await prisma.telematicsEvent.findMany({
    where: tenantWhere(tenantId, { vehicleId: m.vehicleId, recordedAt: { gte: new Date(out.getTime() - 20 * 60_000), lte: back }, latitude: { not: null } }),
    orderBy: { recordedAt: "asc" },
    take: 5000,
    select: { latitude: true, longitude: true, recordedAt: true, speedKmh: true, headingDegrees: true, isSynthetic: true, confidenceLimitations: true },
  });
  return { movementId: m.id, ref: m.referenceCode, from: m.site.name, to: m.destination, points: pts.map(toPosition) };
}
