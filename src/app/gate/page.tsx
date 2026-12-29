"use client";

import { useState, useEffect, useCallback } from "react";
import { useRouter } from "next/navigation";
import { Button, Card, StatusBadge } from "@/components/ui";
import { humanizeStatus } from "@/lib/format/status-labels";

interface MovementResult {
  id: string;
  referenceCode: string;
  movementType: string;
  status: string;
  destination: string | null;
  deliveryOrCollectionReference: string | null;
  purchaseOrderReference: string | null;
  approvedCargoSummary: string | null;
  sealOrContainerReference: string | null;
  vehicle: { registrationNumber: string; fleetNumber: string | null };
  driver: { name: string };
  trailerVehicle: { registrationNumber: string } | null;
  site: { name: string };
}

interface GateOption {
  id: string;
  name: string;
  direction: "ENTRY" | "EXIT" | "BOTH";
}

const SELECT_CLASS = "h-[44px] flex-1 rounded-control border border-line-strong px-3 text-[15px] text-ink focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/20";

/**
 * Tablet-friendly gate lookup + check-in start (build brief 7.5 "gate-facing
 * lookup", GATE item 6 "one connected flow, not disconnected pages"). The
 * lookup itself stays read-only against the movement record — starting a
 * gate event doesn't edit the movement, it creates a new GateEvent that
 * references it. Once started, the officer is taken straight into the guided
 * flow at /gate/events/[id].
 */
export default function GateLookupPage() {
  const router = useRouter();
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<MovementResult[]>([]);
  const [selected, setSelected] = useState<MovementResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [gates, setGates] = useState<GateOption[]>([]);
  const [gateId, setGateId] = useState("");
  const [direction, setDirection] = useState<"ENTRY" | "EXIT">("ENTRY");
  const [starting, setStarting] = useState(false);

  const loadGates = useCallback(async () => {
    try {
      const res = await fetch("/api/admin/gates");
      if (!res.ok) return;
      const data = await res.json();
      const opts: GateOption[] = data.gates.map((g: { id: string; name: string; direction: string }) => ({
        id: g.id,
        name: g.name,
        direction: g.direction,
      }));
      setGates(opts);
      setGateId((current) => current || opts[0]?.id || "");
    } catch {
      setError("Network unavailable. Gate configuration could not be refreshed.");
    }
  }, []);

  useEffect(() => {
    queueMicrotask(loadGates);
  }, [loadGates]);

  async function handleSearch(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSelected(null);
    setLoading(true);
    try {
      const res = await fetch(`/api/gate/movements/search?q=${encodeURIComponent(query)}`);
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Search failed");
      setResults(data.movements);
    } catch (e2) {
      setError(e2 instanceof Error ? e2.message : "Search failed");
    } finally {
      setLoading(false);
    }
  }

  async function handleStartGateEvent() {
    if (!selected || !gateId) return;
    setError(null);
    setStarting(true);
    try {
      const res = await fetch("/api/gate/gate-events", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ movementAuthorisationId: selected.id, gateId, direction }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Failed to start gate event");
      router.push(`/gate/events/${data.gateEvent.id}`);
    } catch (e2) {
      setError(e2 instanceof Error ? e2.message : "Failed to start gate event");
    } finally {
      setStarting(false);
    }
  }

  return (
    <main className="min-h-screen bg-canvas p-6">
      <div className="mx-auto max-w-xl space-y-4">
        <h1 className="text-[21px] font-semibold text-ink">Find approved movement</h1>

        {/* Stacks below the sm breakpoint, then becomes one row.
            Button size="lg" carries `w-full sm:w-auto`, so as a flex item in a
            horizontal row it claimed 100% of the container next to the flex-1
            input and pushed the page into horizontal overflow (53px at 390px,
            e2e/responsive-and-accessibility-qa.spec.ts). Stacking makes that
            `w-full` correct instead of fighting it, and a guard on a phone gets a
            full-width field and a full-width Search button rather than two
            cramped controls. Nothing is hidden at any width. */}
        <form onSubmit={handleSearch} className="flex flex-col gap-2 sm:flex-row">
          <input
            aria-label="Movement search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Registration, fleet #, driver, reference…"
            autoFocus
            className="h-[44px] w-full shrink-0 rounded-control border border-line-strong px-4 sm:w-auto sm:flex-1 text-[16px] text-ink focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/20"
          />
          <Button type="submit" size="lg" disabled={loading} loading={loading} loadingText="Searching…">
            Search
          </Button>
        </form>

        {error && <div role="alert" className="rounded-panel border-l-[3px] border-l-crit-strong bg-crit-tint p-md"><p className="text-[13px] font-semibold text-crit-dark">{error}</p></div>}

        {!selected && results.length > 0 && (
          <ul className="space-y-2">
            {results.map((m) => (
              <li key={m.id}>
                <button
                  onClick={() => {
                    setSelected(m);
                    // An approved trip is leaving (EXIT); a trip already under
                    // way is coming back (ENTRY). The officer can still change it.
                    setDirection(m.status === "IN_PROGRESS" ? "ENTRY" : "EXIT");
                  }}
                  className="w-full rounded-panel border border-line bg-panel p-md text-left hover:border-line-strong hover:shadow-e1"
                >
                  <div className="flex items-center justify-between">
                    <span className="font-mono text-[17px] font-semibold text-ink">{m.vehicle.registrationNumber}</span>
                    <span className="font-mono text-[13px] text-ink-3">{m.referenceCode}</span>
                  </div>
                  <div className="text-[13px] text-ink-2">
                    {m.driver.name}, {humanizeStatus(m.movementType)}, <span className="font-medium">{humanizeStatus(m.status)}</span>
                  </div>
                </button>
              </li>
            ))}
          </ul>
        )}

        {!loading && !error && results.length === 0 && query && (
          <p className="text-[13px] text-ink-3">No matching approved movement found.</p>
        )}

        {selected && (
          <Card>
            <button onClick={() => setSelected(null)} className="mb-4 text-[13px] text-ink-3 underline">
              ← Back to results
            </button>

            <div className="mb-2 flex items-center justify-between">
              <h2 className="font-mono text-[24px] font-bold text-ink">{selected.vehicle.registrationNumber}</h2>
              <StatusBadge status={selected.status === "APPROVED" || selected.status === "IN_PROGRESS" ? "approved" : "pending"} label={selected.status === "IN_PROGRESS" ? "On trip, return leg" : humanizeStatus(selected.status)} />
            </div>

            <dl className="grid grid-cols-2 gap-x-4 gap-y-3 text-[15px]">
              <dt className="text-ink-3">Driver</dt>
              <dd className="font-medium text-ink">{selected.driver.name}</dd>
              <dt className="text-ink-3">Fleet #</dt>
              <dd className="text-ink">{selected.vehicle.fleetNumber ?? "—"}</dd>
              <dt className="text-ink-3">Trailer</dt>
              <dd className="font-mono text-ink">{selected.trailerVehicle?.registrationNumber ?? "—"}</dd>
              <dt className="text-ink-3">Site</dt>
              <dd className="text-ink">{selected.site.name}</dd>
              <dt className="text-ink-3">Type</dt>
              <dd className="text-ink">{humanizeStatus(selected.movementType)}</dd>
              <dt className="text-ink-3">Destination</dt>
              <dd className="text-ink">{selected.destination ?? "—"}</dd>
              <dt className="text-ink-3">Delivery/collection ref</dt>
              <dd className="font-mono text-ink">{selected.deliveryOrCollectionReference ?? "—"}</dd>
              <dt className="text-ink-3">Purchase order ref</dt>
              <dd className="font-mono text-ink">{selected.purchaseOrderReference ?? "—"}</dd>
              <dt className="text-ink-3">Approved cargo</dt>
              <dd className="text-ink">{selected.approvedCargoSummary ?? "—"}</dd>
              <dt className="text-ink-3">Seal/container ref</dt>
              <dd className="font-mono text-ink">{selected.sealOrContainerReference ?? "—"}</dd>
            </dl>

            {selected.status !== "APPROVED" && selected.status !== "IN_PROGRESS" && (
              <p className="mt-4 rounded-control bg-warn-tint px-3 py-2 text-[13px] text-warn-dark">
                This movement is not yet approved — do not clear this vehicle on the strength of this
                record alone.
              </p>
            )}

            {(selected.status === "APPROVED" || selected.status === "IN_PROGRESS") && (
              <div className="mt-6 space-y-3 border-t border-line-soft pt-4">
                <h3 className="text-[13px] font-semibold text-ink">{selected.status === "IN_PROGRESS" ? "Start return check-in" : "Start gate check-in"}</h3>
                <div className="flex gap-2">
                  <select
                    aria-label="Gate"
                    value={gateId}
                    onChange={(e) => setGateId(e.target.value)}
                    className={SELECT_CLASS}
                  >
                    {gates.map((g) => (
                      <option key={g.id} value={g.id}>{g.name}</option>
                    ))}
                  </select>
                  <select
                    aria-label="Direction"
                    value={direction}
                    onChange={(e) => setDirection(e.target.value as "ENTRY" | "EXIT")}
                    className={SELECT_CLASS.replace("flex-1", "")}
                  >
                    <option value="EXIT">Exit — leaving site</option>
                    <option value="ENTRY">Entry — arriving / returning</option>
                  </select>
                </div>
                <Button
                  type="button"
                  size="gate"
                  onClick={handleStartGateEvent}
                  disabled={starting || !gateId}
                  loading={starting}
                  loadingText="Starting…"
                >
                  Start gate check-in
                </Button>
              </div>
            )}
          </Card>
        )}
      </div>
    </main>
  );
}
