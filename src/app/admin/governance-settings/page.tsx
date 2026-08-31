"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";

type Setting = { key: string; label: string; description: string; unit: string; value: number; isDefault: boolean; configuredByUserId: string | null; effectiveFrom: string; reason: string | null };

async function requestJson(url: string, init?: RequestInit) {
  const response = await fetch(url, init);
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.error ?? "Request failed");
  return body;
}

export default function GovernanceSettingsPage() {
  const [settings, setSettings] = useState<Setting[]>([]);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  const load = useCallback(async () => {
    try {
      setSettings((await requestJson("/api/admin/governance-settings")).settings);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Failed to load governance settings.");
    }
  }, []);
  useEffect(() => { queueMicrotask(load); }, [load]);

  return (
    <main className="min-h-screen bg-slate-50 px-4 py-6 text-slate-950 sm:px-6">
      <div className="mx-auto max-w-4xl space-y-4">
        <Link href="/dashboard" className="text-sm font-medium text-cyan-800 hover:underline">← Dashboard</Link>
        <header className="rounded-xl bg-slate-950 p-6 text-white">
          <p className="text-xs font-semibold uppercase tracking-[0.2em] text-cyan-300">Tenant configuration</p>
          <h1 className="mt-2 text-2xl font-semibold">Operating governance thresholds</h1>
          <p className="mt-1 text-sm text-slate-300">Reconciliation, tracker-variance and expiry-warning thresholds used across this company&rsquo;s gate operations. Changes take effect only for records built after the change — nothing already recorded is reinterpreted.</p>
        </header>
        {error && <div role="alert" className="rounded border border-red-300 bg-red-50 p-3 text-sm text-red-900">{error}</div>}
        {message && <div role="status" className="rounded border border-emerald-300 bg-emerald-50 p-3 text-sm text-emerald-900">{message}</div>}
        <div className="grid gap-4 sm:grid-cols-2">
          {settings.map((setting) => (
            <SettingCard key={setting.key} setting={setting} onSaved={async (text) => { setMessage(text); await load(); }} onError={setError} />
          ))}
        </div>
        {settings.length === 0 && !error && <p role="status" className="rounded border border-slate-200 bg-white p-8 text-center text-slate-500">Loading safe defaults…</p>}
      </div>
    </main>
  );
}

function SettingCard({ setting, onSaved, onError }: { setting: Setting; onSaved: (message: string) => Promise<void>; onError: (message: string) => void }) {
  const [value, setValue] = useState(String(setting.value));
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);

  async function save() {
    setBusy(true);
    onError("");
    try {
      await requestJson("/api/admin/governance-settings", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ key: setting.key, value: Number(value), reason }),
      });
      setReason("");
      await onSaved(`${setting.label} updated to ${value}${setting.unit}.`);
    } catch (cause) {
      onError(cause instanceof Error ? cause.message : "Setting update failed.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
      <div className="flex items-start justify-between gap-3">
        <h2 className="font-semibold">{setting.label}</h2>
        <span className={`shrink-0 rounded-full px-2 py-0.5 text-xs font-semibold ${setting.isDefault ? "bg-slate-100 text-slate-600" : "bg-cyan-100 text-cyan-900"}`}>
          {setting.isDefault ? "Default" : "Configured"}
        </span>
      </div>
      <p className="mt-2 text-sm text-slate-600">{setting.description}</p>
      <div className="mt-4 flex items-end gap-2">
        <label className="flex-1 text-xs font-medium text-slate-600">
          Value ({setting.unit})
          <input aria-label={`${setting.label} value`} type="number" className="mt-1 w-full rounded border border-slate-300 p-2 text-sm" value={value} onChange={(event) => setValue(event.target.value)} />
        </label>
      </div>
      <label className="mt-2 block text-xs font-medium text-slate-600">
        Reason for change
        <input aria-label={`${setting.label} reason`} type="text" required minLength={5} className="mt-1 w-full rounded border border-slate-300 p-2 text-sm" value={reason} onChange={(event) => setReason(event.target.value)} placeholder="Why is this changing?" />
      </label>
      <button className="mt-3 rounded bg-slate-900 px-4 py-2 text-sm font-semibold text-white disabled:opacity-40" disabled={busy || reason.trim().length < 5} onClick={() => void save()}>
        Save
      </button>
      {!setting.isDefault && setting.reason && <p className="mt-2 text-xs text-slate-500">Last change: &ldquo;{setting.reason}&rdquo;</p>}
    </section>
  );
}
