"use client";

import { useEffect, useRef } from "react";
import "leaflet/dist/leaflet.css";
import type { FleetMapVehicleEntry } from "@/lib/repositories/fleet-map-repository";

// Leaflet reads `window`/`document` at module load time, so it must never be
// statically imported — only dynamically, inside a browser-only effect. This
// keeps the map-rendering vendor isolated to this one file: swapping Leaflet
// for another provider later only touches this component, never its caller
// (Phase 7 "keep map-provider integration replaceable").

const DEFAULT_CENTER: [number, number] = [-26.2041, 28.0473]; // Johannesburg — used only when no vehicle has a position yet.

function markerColorFor(vehicle: FleetMapVehicleEntry): string {
  if (vehicle.trackerHealth === "UNAVAILABLE") return "#8a8f98"; // neutral — no signal
  if (vehicle.trackerHealth === "STALE") return "#c47f17"; // warn
  return vehicle.activeMovement ? "#0f7178" : "#1f8a4c"; // brand teal while moving, ok green while parked but live
}

export function FleetMapView({ vehicles }: { vehicles: FleetMapVehicleEntry[] }) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<import("leaflet").Map | null>(null);
  const markersRef = useRef<import("leaflet").LayerGroup | null>(null);

  useEffect(() => {
    let cancelled = false;

    import("leaflet").then((mod) => {
      if (cancelled || !containerRef.current) return;
      const map = mod.map(containerRef.current).setView(DEFAULT_CENTER, 6);
      mod.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
        attribution: "© OpenStreetMap contributors",
        maxZoom: 19,
      }).addTo(map);
      mapRef.current = map;
      markersRef.current = mod.layerGroup().addTo(map);
    });

    return () => {
      cancelled = true;
      mapRef.current?.remove();
      mapRef.current = null;
    };
    // Map instance is created once; vehicle markers are synced in the effect below.
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    const layer = markersRef.current;
    if (!map || !layer) return;
    let cancelled = false;

    import("leaflet").then((mod) => {
      if (cancelled) return;
      layer.clearLayers();
      const positioned = vehicles.filter((v) => v.position);
      for (const vehicle of positioned) {
        const marker = mod.circleMarker([vehicle.position!.latitude, vehicle.position!.longitude], {
          radius: 7,
          color: markerColorFor(vehicle),
          fillColor: markerColorFor(vehicle),
          fillOpacity: 0.85,
          weight: 2,
        });
        marker.bindTooltip(
          `<strong>${vehicle.registrationNumber}</strong><br/>${vehicle.activeMovement ? "On the move" : "Parked"} · ${vehicle.speedKmh != null ? `${Math.round(vehicle.speedKmh)} km/h` : "speed unknown"}`,
        );
        marker.addTo(layer);
      }
      if (positioned.length > 0) {
        const bounds = mod.latLngBounds(positioned.map((v) => [v.position!.latitude, v.position!.longitude] as [number, number]));
        map.fitBounds(bounds.pad(0.2), { maxZoom: 14 });
      }
    });

    return () => {
      cancelled = true;
    };
  }, [vehicles]);

  return <div ref={containerRef} className="h-[420px] w-full rounded-panel border border-line-soft" role="application" aria-label="Fleet map" />;
}
