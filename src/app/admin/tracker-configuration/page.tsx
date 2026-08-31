"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";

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
  NOT_CONFIGURED: "bg-slate-100 text-slate-700",
  AWAITING_CREDENTIALS: "bg-amber-100 text-amber-900",
  MAPPING_REQUIRED: "bg-amber-100 text-amber-900",
  CONNECTED: "bg-emerald-100 text-emerald-900",
  DEGRADED: "bg-amber-100 text-amber-900",
  UNAVAILABLE: "bg-red-100 text-red-900",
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
    <main className="min-h-screen bg-slate-50 px-4 py-6 text-slate-950 sm:px-6">
      <div className="mx-auto max-w-3xl space-y-4">
        <Link href="/dashboard" className="text-sm font-medium text-cyan-800 hover:underline">← Dashboard</Link>
        <header className="rounded-xl bg-slate-950 p-6 text-white">
          <p className="text-xs font-semibold uppercase tracking-[0.2em] text-cyan-300">Tenant configuration</p>
          <h1 className="mt-2 text-2xl font-semibold">Tracker provider</h1>
          <p className="mt-1 text-sm text-slate-300">Selecting a real provider here records intent only — it never implies a live connection. A real provider only reaches &ldquo;Connected&rdquo; once Genbridge has built and activated its adapter against verified vendor documentation.</p>
        </header>
        {error && <div role="alert" className="rounded border border-red-300 bg-red-50 p-3 text-sm text-red-900">{error}</div>}
        {message && <div role="status" className="rounded border border-emerald-300 bg-emerald-50 p-3 text-sm text-emerald-900">{message}</div>}

        {configuration && (
          <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="font-semibold">{configuration.providerLabel}</h2>
                <p className="mt-1 text-xs text-slate-500">Health check: {healthy == null ? "—" : healthy ? "responding" : "not responding"}</p>
              </div>
              <span className={`rounded-full px-3 py-1 text-xs font-semibold ${STATE_STYLE[configuration.connectionState]}`}>{STATE_LABEL[configuration.connectionState]}</span>
            </div>
            <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-2 text-sm sm:grid-cols-3">
              <dt className="text-slate-500">Tracked vehicles</dt><dd>{configuration.trackedVehicleCount}</dd>
              <dt className="text-slate-500">Mapped ({configuration.providerLabel})</dt><dd>{configuration.mappedVehicleCount}</dd>
              <dt className="text-slate-500">Unmapped</dt><dd>{configuration.unmappedVehicleCount}</dd>
              <dt className="text-slate-500">Credentials configured</dt><dd>{configuration.credentialsConfigured ? "Yes — server environment" : "No"}</dd>
              <dt className="text-slate-500">Last successful sync</dt><dd>{configuration.lastSuccessfulSyncAt ? new Date(configuration.lastSuccessfulSyncAt).toLocaleString() : "Never"}</dd>
              <dt className="text-slate-500">Last error</dt><dd>{configuration.lastErrorAt ? new Date(configuration.lastErrorAt).toLocaleString() : "None recorded"}</dd>
            </dl>
            <p className="mt-2 text-xs text-slate-500">Credential readiness is determined by the server environment only — it can never be set from this page.</p>
            {configuration.lastErrorMessage && <p className="mt-2 rounded bg-red-50 p-2 text-xs text-red-800">{configuration.lastErrorMessage}</p>}
            {configuration.unmappedVehicleCount > 0 && (
              <Link href="/admin/vehicles" className="mt-3 inline-block text-sm font-medium text-cyan-800 hover:underline">Map {configuration.unmappedVehicleCount} unmapped vehicle{configuration.unmappedVehicleCount === 1 ? "" : "s"} →</Link>
            )}
          </section>
        )}

        <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <h2 className="font-semibold">Change provider</h2>
          <label className="mt-3 block text-xs font-medium text-slate-600">
            Provider
            <select aria-label="Tracker provider" className="mt-1 w-full rounded border border-slate-300 p-2 text-sm" value={selected} onChange={(event) => setSelected(event.target.value)}>
              {providers.map((p) => <option key={p.provider} value={p.provider}>{p.label}</option>)}
            </select>
          </label>
          {selected !== "disabled" && selected !== "synthetic" && selected !== "mock" && (
            <p className="mt-3 text-xs text-slate-600">Credential readiness for this provider is checked automatically from the server environment when you save — there is nothing to enter here.</p>
          )}
          <button className="mt-4 rounded bg-slate-900 px-4 py-2 text-sm font-semibold text-white disabled:opacity-40" disabled={busy || !selected} onClick={() => void save()}>
            Save provider selection
          </button>
        </section>
      </div>
    </main>
  );
}
