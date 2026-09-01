"use client";

import { use, useCallback, useEffect, useState } from "react";
import Link from "next/link";

type StageStatus = "NOT_STARTED" | "IN_PROGRESS" | "READY" | "BLOCKED";

interface Readiness {
  tenant: { id: string; name: string; slug: string; status: string; subscriptionStatus: string; timezone: string };
  onboarding: { completed: boolean; currentStep: number; completedSections: string[] };
  fleet: { siteCount: number; gateCount: number; vehicleCount: number; driverCount: number; activeUserCount: number };
  tracker: { provider: string; providerLabel: string; connectionState: string; credentialsConfigured: boolean; mappedVehicleCount: number; unmappedVehicleCount: number; healthy: boolean };
  compliance: { totalDocuments: number; expiredDocuments: number };
  governance: { configuredCount: number; totalSettings: number };
  uat: { status: StageStatus; notes: string | null };
  androidDevice: { status: StageStatus; notes: string | null };
  lastReadinessUpdateAt: string | null;
  blockers: string[];
}

const STAGE_OPTIONS: StageStatus[] = ["NOT_STARTED", "IN_PROGRESS", "READY", "BLOCKED"];
const STAGE_STYLE: Record<StageStatus, string> = {
  NOT_STARTED: "bg-slate-100 text-slate-700",
  IN_PROGRESS: "bg-amber-100 text-amber-900",
  READY: "bg-emerald-100 text-emerald-900",
  BLOCKED: "bg-red-100 text-red-900",
};

export default function PlatformTenantReadinessPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const [readiness, setReadiness] = useState<Readiness | null>(null);
  const [uatStatus, setUatStatus] = useState<StageStatus>("NOT_STARTED");
  const [uatNotes, setUatNotes] = useState("");
  const [androidStatus, setAndroidStatus] = useState<StageStatus>("NOT_STARTED");
  const [androidNotes, setAndroidNotes] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setError("");
    try {
      const response = await fetch(`/api/platform/tenants/${id}/pilot-readiness`);
      const body = await response.json();
      if (!response.ok) throw new Error(body.error ?? "Failed to load readiness.");
      setReadiness(body.readiness);
      setUatStatus(body.readiness.uat.status);
      setUatNotes(body.readiness.uat.notes ?? "");
      setAndroidStatus(body.readiness.androidDevice.status);
      setAndroidNotes(body.readiness.androidDevice.notes ?? "");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Failed to load readiness.");
    }
  }, [id]);
  useEffect(() => { queueMicrotask(load); }, [load]);

  async function save() {
    setBusy(true); setError("");
    try {
      const response = await fetch(`/api/platform/tenants/${id}/pilot-readiness`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ uatStatus, uatNotes: uatNotes || null, androidDeviceReadiness: androidStatus, androidDeviceNotes: androidNotes || null }),
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error ?? "Failed to save.");
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Failed to save.");
    } finally { setBusy(false); }
  }

  if (!readiness) return <main className="min-h-screen bg-slate-50 p-8"><p className="text-sm text-slate-500">{error || "Loading…"}</p></main>;

  return (
    <main className="min-h-screen bg-slate-50 px-4 py-6 text-slate-950 sm:px-6">
      <div className="mx-auto max-w-4xl space-y-4">
        <Link href="/platform/tenants" className="text-sm font-medium text-cyan-800 hover:underline">← Tenant organisations</Link>
        <header className="rounded-xl bg-slate-950 p-6 text-white">
          <p className="text-xs font-semibold uppercase tracking-[0.2em] text-cyan-300">Platform · Pilot readiness</p>
          <h1 className="mt-2 text-2xl font-semibold">{readiness.tenant.name}</h1>
          <p className="mt-1 text-sm text-slate-300">{readiness.tenant.slug} · {readiness.tenant.status} · {readiness.tenant.subscriptionStatus}</p>
          <p className="mt-2 text-xs text-slate-400">Aggregate status only — no individual driver, vehicle, or evidence records are shown here.</p>
        </header>

        {error && <div role="alert" className="rounded border border-red-300 bg-red-50 p-3 text-sm text-red-900">{error}</div>}

        <section className="rounded-xl border border-amber-200 bg-amber-50 p-4">
          <h2 className="text-sm font-semibold text-amber-950">Remaining blockers ({readiness.blockers.length})</h2>
          {readiness.blockers.length === 0
            ? <p className="mt-1 text-sm text-emerald-800">No known blockers — engineering-side readiness appears complete.</p>
            : <ul className="mt-2 list-inside list-disc space-y-1 text-sm text-amber-950">{readiness.blockers.map((b, i) => <li key={i}>{b}</li>)}</ul>}
        </section>

        <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <article className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm"><p className="text-xs font-semibold uppercase text-slate-500">Onboarding</p><p className="mt-1 text-lg font-semibold">{readiness.onboarding.completed ? "Complete" : `Step ${readiness.onboarding.currentStep}/8`}</p></article>
          <article className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm"><p className="text-xs font-semibold uppercase text-slate-500">Fleet</p><p className="mt-1 text-lg font-semibold">{readiness.fleet.vehicleCount} vehicles · {readiness.fleet.driverCount} drivers</p><p className="text-xs text-slate-500">{readiness.fleet.siteCount} sites · {readiness.fleet.gateCount} gates · {readiness.fleet.activeUserCount} active users</p></article>
          <article className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm"><p className="text-xs font-semibold uppercase text-slate-500">Tracker</p><p className="mt-1 text-lg font-semibold">{readiness.tracker.providerLabel}</p><p className="text-xs text-slate-500">{readiness.tracker.connectionState.replaceAll("_", " ")} · {readiness.tracker.mappedVehicleCount} mapped / {readiness.tracker.unmappedVehicleCount} unmapped</p></article>
          <article className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm"><p className="text-xs font-semibold uppercase text-slate-500">Compliance documents</p><p className="mt-1 text-lg font-semibold">{readiness.compliance.totalDocuments - readiness.compliance.expiredDocuments}/{readiness.compliance.totalDocuments}</p><p className="text-xs text-slate-500">{readiness.compliance.expiredDocuments} expired</p></article>
          <article className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm"><p className="text-xs font-semibold uppercase text-slate-500">Governance rules configured</p><p className="mt-1 text-lg font-semibold">{readiness.governance.configuredCount}/{readiness.governance.totalSettings}</p><p className="text-xs text-slate-500">Non-default thresholds</p></article>
        </section>

        <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <h2 className="font-semibold">Manually-recorded readiness</h2>
          <p className="mt-1 text-xs text-slate-500">These two fields have no other authoritative source — record them here after the human process completes. Last updated: {readiness.lastReadinessUpdateAt ? new Date(readiness.lastReadinessUpdateAt).toLocaleString() : "Never"}.</p>
          <p className="mt-1 text-xs font-medium text-amber-700">Do not enter individual customer personal data here (driver names, ID numbers, contact details) — record roles/coordinator titles and summary status only.</p>
          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            <div>
              <label className="text-xs font-medium text-slate-600">Human UAT status
                <select value={uatStatus} onChange={(e) => setUatStatus(e.target.value as StageStatus)} className="mt-1 block w-full rounded border border-slate-300 p-2 text-sm">
                  {STAGE_OPTIONS.map((s) => <option key={s} value={s}>{s.replaceAll("_", " ")}</option>)}
                </select>
              </label>
              <span className={`mt-2 inline-block rounded-full px-2 py-0.5 text-xs font-semibold ${STAGE_STYLE[readiness.uat.status]}`}>Current: {readiness.uat.status.replaceAll("_", " ")}</span>
              <textarea value={uatNotes} onChange={(e) => setUatNotes(e.target.value)} placeholder="UAT coordinator, case pass/fail summary, sign-off reference…" className="mt-2 block w-full rounded border border-slate-300 p-2 text-sm" rows={3} />
            </div>
            <div>
              <label className="text-xs font-medium text-slate-600">Android device readiness
                <select value={androidStatus} onChange={(e) => setAndroidStatus(e.target.value as StageStatus)} className="mt-1 block w-full rounded border border-slate-300 p-2 text-sm">
                  {STAGE_OPTIONS.map((s) => <option key={s} value={s}>{s.replaceAll("_", " ")}</option>)}
                </select>
              </label>
              <span className={`mt-2 inline-block rounded-full px-2 py-0.5 text-xs font-semibold ${STAGE_STYLE[readiness.androidDevice.status]}`}>Current: {readiness.androidDevice.status.replaceAll("_", " ")}</span>
              <textarea value={androidNotes} onChange={(e) => setAndroidNotes(e.target.value)} placeholder="Device model, Android version, install/launch/camera checks…" className="mt-2 block w-full rounded border border-slate-300 p-2 text-sm" rows={3} />
            </div>
          </div>
          <button disabled={busy} onClick={() => void save()} className="mt-4 rounded bg-slate-900 px-4 py-2 text-sm font-semibold text-white disabled:opacity-40">{busy ? "Saving…" : "Save readiness"}</button>
        </section>
      </div>
    </main>
  );
}
