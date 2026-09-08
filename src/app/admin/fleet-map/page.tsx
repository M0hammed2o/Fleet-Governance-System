"use client";

import { useEffect, useState, useCallback } from "react";
import { Card, Table, TableHead, TableHeaderCell, TableRow, TableCell, StatusBadge, LoadingState, ErrorState, EmptyState } from "@/components/ui";
import { FleetMapView } from "@/components/fleet-map-view";
import type { FleetMapVehicleEntry } from "@/lib/repositories/fleet-map-repository";

function trackerHealthBadge(health: FleetMapVehicleEntry["trackerHealth"]) {
  if (health === "FRESH") return <StatusBadge status="active" label="Live" />;
  if (health === "STALE") return <StatusBadge status="warning" label="Stale" />;
  return <StatusBadge status="offline" label="No signal" />;
}

function movementBadge(vehicle: FleetMapVehicleEntry) {
  if (!vehicle.activeMovement) return <StatusBadge status="inactive" label="Parked" />;
  return <StatusBadge status="out" label={vehicle.activeMovement.movementType.replaceAll("_", " ").toLowerCase()} />;
}

export default function FleetMapPage() {
  const [vehicles, setVehicles] = useState<FleetMapVehicleEntry[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const res = await fetch("/api/telematics/fleet-map");
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Failed to load the fleet map");
      setVehicles(
        data.vehicles.map((v: FleetMapVehicleEntry) => ({
          ...v,
          lastUpdateAt: v.lastUpdateAt ? new Date(v.lastUpdateAt) : null,
        })),
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load the fleet map");
    }
  }, []);

  useEffect(() => {
    queueMicrotask(load);
    // Live-ish view: re-poll periodically rather than a one-time snapshot.
    const interval = setInterval(load, 30_000);
    return () => clearInterval(interval);
  }, [load]);

  if (error) return <ErrorState detail={error} onRetry={load} />;
  if (!vehicles) return <LoadingState label="Loading fleet map…" />;

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-[15px] font-semibold text-ink">Fleet map</h1>
        <p className="mt-1 text-[13px] text-ink-2">
          Live vehicle position, movement state and tracker health from normalized tracker data. Fields show
          &quot;unavailable&quot; rather than a guess when the tracker hasn&apos;t reported one.
        </p>
      </div>

      {vehicles.length === 0 ? (
        <EmptyState title="No vehicles yet" detail="Add a vehicle to see it here." />
      ) : (
        <>
          <FleetMapView vehicles={vehicles} />

          <Card>
            <Table>
              <TableHead>
                <TableRow>
                  <TableHeaderCell>Vehicle</TableHeaderCell>
                  <TableHeaderCell>Driver</TableHeaderCell>
                  <TableHeaderCell>Movement</TableHeaderCell>
                  <TableHeaderCell>Speed</TableHeaderCell>
                  <TableHeaderCell>Ignition</TableHeaderCell>
                  <TableHeaderCell>Stopped for</TableHeaderCell>
                  <TableHeaderCell>Last update</TableHeaderCell>
                  <TableHeaderCell>Tracker</TableHeaderCell>
                </TableRow>
              </TableHead>
              <tbody>
                {vehicles.map((vehicle) => (
                  <TableRow key={vehicle.vehicleId}>
                    <TableCell>
                      <div className="font-semibold text-ink">{vehicle.registrationNumber}</div>
                      {vehicle.fleetNumber && <div className="text-[11px] text-ink-3">{vehicle.fleetNumber}</div>}
                    </TableCell>
                    <TableCell>
                      {vehicle.activeMovement?.driver?.name ?? (vehicle.assignedDriver ? `${vehicle.assignedDriver.name} (assigned)` : "—")}
                    </TableCell>
                    <TableCell>{movementBadge(vehicle)}</TableCell>
                    <TableCell>{vehicle.speedKmh != null ? `${Math.round(vehicle.speedKmh)} km/h` : "—"}</TableCell>
                    <TableCell>{vehicle.ignitionOn == null ? "—" : vehicle.ignitionOn ? "On" : "Off"}</TableCell>
                    <TableCell>{vehicle.stopDurationMinutes > 0 ? `${Math.round(vehicle.stopDurationMinutes)} min` : "—"}</TableCell>
                    <TableCell className="text-[12px] text-ink-2">
                      {vehicle.lastUpdateAt ? vehicle.lastUpdateAt.toLocaleString() : "Never"}
                    </TableCell>
                    <TableCell>{trackerHealthBadge(vehicle.trackerHealth)}</TableCell>
                  </TableRow>
                ))}
              </tbody>
            </Table>
          </Card>
        </>
      )}
    </div>
  );
}
