"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import type { FleetPerformanceView } from "@/lib/repositories/fleet-overview-repository";
import { mountFleetUI, type FleetFuelData, type FleetOverviewData, type FleetTrendsData } from "./fleet-engine";
import "./fleet-ui.css";

async function getJson<T>(url: string): Promise<T> {
  const res = await fetch(url, { cache: "no-store" });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((body as { error?: string }).error ?? `Request failed (${res.status})`);
  return body as T;
}

/** The approved v0.3 Dashboard / Vehicles screens, fed by the tenant's real data. */
export function FleetUIView({ route }: { route: "dashboard" | "vehicles" }) {
  const rootRef = useRef<HTMLDivElement>(null);
  const router = useRouter();
  const params = useSearchParams();
  const selectedId = params.get("vehicle");
  const query = params.get("q") ?? "";
  const [state, setState] = useState<{ data: FleetOverviewData; perf: FleetPerformanceView; trends: FleetTrendsData | null; fuel: FleetFuelData | null } | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    // Trends and the fuel estimate are optional: if they fail, the dashboard still renders without them.
    const trends = route === "dashboard" ? getJson<FleetTrendsData>("/api/fleet-governance/trends").catch(() => null) : Promise.resolve(null);
    const fuel = route === "dashboard" ? getJson<{ fuel: FleetFuelData | null }>("/api/fleet-governance/fuel").then((r) => r.fuel).catch(() => null) : Promise.resolve(null);
    Promise.all([getJson<FleetOverviewData>("/api/fleet-governance/overview"), getJson<FleetPerformanceView>("/api/fleet-governance/performance?range=7d"), trends, fuel])
      .then(([data, perf, t, f]) => !cancelled && setState({ data, perf, trends: t, fuel: f }))
      .catch((e: unknown) => !cancelled && setError(e instanceof Error ? e.message : "Could not load fleet data"));
    return () => {
      cancelled = true;
    };
  }, [route]);

  useEffect(() => {
    if (!state || !rootRef.current) return;
    return mountFleetUI(rootRef.current, {
      route,
      data: state.data,
      perf: state.perf,
      trends: state.trends,
      fuel: state.fuel,
      selectedId,
      initialQuery: query,
      navigate: (href) => router.push(href),
      loadPerformance: (range) => getJson<FleetPerformanceView>(`/api/fleet-governance/performance?range=${range}`),
    });
  }, [state, route, selectedId, query, router]);

  return (
    <div className="fg-root fg-page">
      {!state && !error && <p className="fg-loading" role="status">Loading fleet…</p>}
      {error && (
        <div role="alert" className="fg-empty">
          <div style={{ fontWeight: 700, fontSize: 16 }}>Fleet data could not be loaded</div>
          <p className="fg-muted">{error}</p>
        </div>
      )}
      <div ref={rootRef} aria-live="polite" />
    </div>
  );
}
