"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { Button, Card, Select } from "@/components/ui";

type Configuration = {
  provider: string;
  providerLabel: string;
  connectionState: "NOT_CONFIGURED" | "AWAITING_CREDENTIALS" | "MAPPING_REQUIRED" | "CONNECTED" | "DEGRADED" | "UNAVAILABLE";
  credentialsConfigured: boolean;
  lastSuccessfulSyncAt: string | null;
  lastErrorAt: string | null;
  lastErrorMessage: string | null;
  trackedVehicleCount: number;
  mappedVehicleCount: number;
  unmappedVehicleCount: number;
};

const STATE_STYLE: Record<Configuration["connectionState"], string> = {
  NOT_CONFIGURED: "bg-neutral-tint text-neutral-dark",
  AWAITING_CREDENTIALS: "bg-warn-tint text-warn-dark",
  MAPPING_REQUIRED: "bg-warn-tint text-warn-dark",
  CONNECTED: "bg-ok-tint text-ok-dark",
  DEGRADED: "bg-warn-tint text-warn-dark",
  UNAVAILABLE: "bg-crit-tint text-crit-dark",
};

const STATE_LABEL: Record<Configuration["connectionState"], string> = {
  NOT_CONFIGURED: "Not configured",
  AWAITING_CREDENTIALS: "Awaiting credentials",
  MAPPING_REQUIRED: "Mapping required",
  CONNECTED: "Connected",
  DEGRADED: "Degraded",
  UNAVAILABLE: "Unavailable",
};

async function requestJson(url: string, init?: RequestInit) {
  const response = await fetch(url, init);
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.error ?? "Request failed");
  return body;
}

export default function TrackerConfigurationPage() {
  const [configuration, setConfiguration] = useState<Configuration | null>(null);
  const [providers, setProviders] = useState<Array<{ provider: string; label: string }>>([]);
  const [healthy, setHealthy] = useState<boolean | null>(null);
  const [selected, setSelected] = useState("");
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const body = await requestJson("/api/admin/tracker-configuration");
      setConfiguration(body.configuration);
      setProviders(body.availableProviders);
      setHealthy(body.health.healthy);
      setSelected(body.configuration.provider);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Failed to load tracker configuration.");
    }
  }, []);
  useEffect(() => { queueMicrotask(load); }, [load]);

  async function save() {
    setBusy(true);
    setError("");
    try {
      await requestJson("/api/admin/tracker-configuration", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ provider: selected }),
      });
      setMessage("Tracker provider selection saved. Credential readiness is checked automatically by the server.");
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not save tracker provider selection.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="min-h-screen bg-canvas px-4 py-6 text-ink sm:px-6">
      <div className="mx-auto max-w-3xl space-y-4">
        <Link href="/dashboard" className="text-[13px] font-semibold text-accent hover:underline">← Dashboard</Link>
        <header className="rounded-panel bg-chrome-900 p-lg text-white">
          <p className="text-[10.5px] font-semibold uppercase tracking-wider text-ink-inv-3">Tenant configuration</p>
          <h1 className="mt-2 text-[24px] font-semibold">Tracker provider</h1>
          <p className="mt-1 text-[13px] text-ink-inv-2">Selecting a real provider here records intent only — it never implies a live connection. A real provider only reaches &ldquo;Connected&rdquo; once Genbridge has built and activated its adapter against verified vendor documentation.</p>
        </header>
        {error && <div role="alert" className="rounded-panel border-l-[3px] border-l-crit-strong bg-crit-tint p-md"><p className="text-[13px] font-semibold text-crit-dark">{error}</p></div>}
        {message && <div role="status" className="rounded-control border border-ok-line bg-ok-tint p-md text-[13px] text-ok-dark">{message}</div>}

        {configuration && (
          <Card>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-[15px] font-semibold text-ink">{configuration.providerLabel}</h2>
                <p className="mt-1 text-[11.5px] text-ink-3">Health check: {healthy == null ? "—" : healthy ? "responding" : "not responding"}</p>
              </div>
              <span className={`rounded-badge px-[7px] py-[3px] text-[11px] font-semibold ${STATE_STYLE[configuration.connectionState]}`}>{STATE_LABEL[configuration.connectionState]}</span>
            </div>
            <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-2 text-[13px] sm:grid-cols-3">
              <dt className="text-ink-3">Tracked vehicles</dt><dd className="text-ink">{configuration.trackedVehicleCount}</dd>
              <dt className="text-ink-3">Mapped ({configuration.providerLabel})</dt><dd className="text-ink">{configuration.mappedVehicleCount}</dd>
              <dt className="text-ink-3">Unmapped</dt><dd className="text-ink">{configuration.unmappedVehicleCount}</dd>
              <dt className="text-ink-3">Credentials configured</dt><dd className="text-ink">{configuration.credentialsConfigured ? "Yes — server environment" : "No"}</dd>
              <dt className="text-ink-3">Last successful sync</dt><dd className="text-ink">{configuration.lastSuccessfulSyncAt ? new Date(configuration.lastSuccessfulSyncAt).toLocaleString() : "Never"}</dd>
              <dt className="text-ink-3">Last error</dt><dd className="text-ink">{configuration.lastErrorAt ? new Date(configuration.lastErrorAt).toLocaleString() : "None recorded"}</dd>
            </dl>
            <p className="mt-2 text-[11.5px] text-ink-3">Credential readiness is determined by the server environment only — it can never be set from this page.</p>
            {configuration.lastErrorMessage && <p className="mt-2 rounded-control bg-crit-tint p-2 text-[11.5px] text-crit-dark">{configuration.lastErrorMessage}</p>}
            {configuration.unmappedVehicleCount > 0 && (
              <Link href="/admin/vehicles" className="mt-3 inline-block text-[13px] font-semibold text-accent hover:underline">Map {configuration.unmappedVehicleCount} unmapped vehicle{configuration.unmappedVehicleCount === 1 ? "" : "s"} →</Link>
            )}
          </Card>
        )}

        <Card>
          <h2 className="text-[15px] font-semibold text-ink">Change provider</h2>
          <label className="mt-3 block text-[11.5px] font-semibold text-ink-2">
            Provider
            <Select aria-label="Tracker provider" className="mt-1" value={selected} onChange={(event) => setSelected(event.target.value)}>
              {providers.map((p) => <option key={p.provider} value={p.provider}>{p.label}</option>)}
            </Select>
          </label>
          {selected !== "disabled" && selected !== "synthetic" && selected !== "mock" && (
            <p className="mt-3 text-[11.5px] text-ink-2">Credential readiness for this provider is checked automatically from the server environment when you save — there is nothing to enter here.</p>
          )}
          <Button className="mt-4" disabled={busy || !selected} loading={busy} onClick={() => void save()}>
            Save provider selection
          </Button>
        </Card>
      </div>
    </main>
  );
}
