"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";

interface Summary {
  tenant: { name: string; timezone: string };
  period: { startDate: string; endDate: string };
  dataQuality: { status: string; statement: string };
  fleet: { fleetSize: number; driverCount: number; trackedVehicleCount: number; trackerCoveragePercent: number | null };
  movements: { total: number; approved: number; denied: number; completed: number; lateDepartures: number; lateReturns: number; unauthorisedMovementDetections: number };
  compliance: { totalDocuments: number; expiredDocuments: number; expiringWithinWarningWindow: number; documentExpiryWarningDays: number; gateOverridesAndDeniedMovements: number; checklistFailures: Array<{ category: string; count: number }> };
  trackerAndDiscrepancies: { dataQuality: string; activeCount: number; staleOrUnavailableCount: number; limitation: string; discrepanciesByCategory: Array<{ category: string; count: number }> };
  exceptions: { open: number; criticalAndHigh: number; reconciliationDiscrepancies: number };
  investigations: { overdueTasks: number; confidentialityStatement: string };
  highRisk: { vehiclesWithRepeatedExceptions: number; driversWithRepeatedReviewIndicators: number; sitesOrGatesWithUnusualActivity: number };
}

function todayIso() { return new Date().toISOString().slice(0, 10); }
function monthAgoIso() { return new Date(Date.now() - 30 * 86_400_000).toISOString().slice(0, 10); }

export default function PilotGovernanceSummaryPage() {
  const [startDate, setStartDate] = useState(monthAgoIso());
  const [endDate, setEndDate] = useState(todayIso());
  const [summary, setSummary] = useState<Summary | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  const load = useCallback(async () => {
    setError("");
    try {
      const response = await fetch(`/api/admin/pilot-governance-summary?startDate=${startDate}&endDate=${endDate}`);
      const body = await response.json();
      if (!response.ok) throw new Error(body.error ?? "Failed to load the summary.");
      setSummary(body.summary);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Failed to load the summary.");
    }
  }, [startDate, endDate]);
  useEffect(() => { queueMicrotask(load); }, [load]);

  async function downloadCsv() {
    window.open(`/api/admin/pilot-governance-summary/csv?startDate=${startDate}&endDate=${endDate}`, "_blank");
  }

  async function generatePdf() {
    setBusy(true); setMessage(""); setError("");
    try {
      const response = await fetch("/api/admin/pilot-governance-summary", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ startDate, endDate }) });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error ?? "Failed to generate the PDF report.");
      const downloadResponse = await fetch(`/api/admin/pilot-governance-summary/report/${body.report.id}/download`);
      const downloadBody = await downloadResponse.json();
      if (!downloadResponse.ok) throw new Error(downloadBody.error ?? "Failed to obtain the download link.");
      window.open(downloadBody.url, "_blank");
      setMessage("PDF generated.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Failed to generate the PDF report.");
    } finally { setBusy(false); }
  }

  return (
    <main className="min-h-screen bg-slate-50 px-4 py-6 text-slate-950 sm:px-6">
      <div className="mx-auto max-w-5xl space-y-4">
        <Link href="/dashboard" className="text-sm font-medium text-cyan-800 hover:underline">← Dashboard</Link>
        <header className="rounded-xl bg-slate-950 p-6 text-white">
          <p className="text-xs font-semibold uppercase tracking-[0.2em] text-cyan-300">Governance reporting</p>
          <h1 className="mt-2 text-2xl font-semibold">Pilot Governance Summary</h1>
          <p className="mt-1 text-sm text-slate-300">A customer-facing summary built only from real stored and calculated data for the selected period. Risk indicators are prompts for authorised review, not findings.</p>
        </header>

        <section className="flex flex-wrap items-end gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
          <label className="text-xs font-medium text-slate-600">Start date<input type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} className="mt-1 block rounded border border-slate-300 p-2 text-sm" /></label>
          <label className="text-xs font-medium text-slate-600">End date<input type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)} className="mt-1 block rounded border border-slate-300 p-2 text-sm" /></label>
          <button onClick={() => void load()} className="rounded bg-slate-900 px-4 py-2 text-sm font-semibold text-white">Refresh</button>
          <button onClick={() => void downloadCsv()} className="rounded border border-slate-300 px-4 py-2 text-sm font-semibold">Download CSV</button>
          <button disabled={busy} onClick={() => void generatePdf()} className="rounded border border-slate-300 px-4 py-2 text-sm font-semibold disabled:opacity-40">{busy ? "Generating…" : "Generate PDF"}</button>
        </section>

        {error && <div role="alert" className="rounded border border-red-300 bg-red-50 p-3 text-sm text-red-900">{error}</div>}
        {message && <div role="status" className="rounded border border-emerald-300 bg-emerald-50 p-3 text-sm text-emerald-900">{message}</div>}

        {summary && (
          <>
            <section className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-950">
              <strong>Data quality: {summary.dataQuality.status}.</strong> {summary.dataQuality.statement}
            </section>

            <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <article className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm"><p className="text-xs font-semibold uppercase text-slate-500">Fleet size</p><p className="mt-1 text-2xl font-semibold">{summary.fleet.fleetSize}</p><p className="text-xs text-slate-500">{summary.fleet.trackerCoveragePercent ?? "—"}% tracker coverage</p></article>
              <article className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm"><p className="text-xs font-semibold uppercase text-slate-500">Driver count</p><p className="mt-1 text-2xl font-semibold">{summary.fleet.driverCount}</p></article>
              <article className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm"><p className="text-xs font-semibold uppercase text-slate-500">Movements</p><p className="mt-1 text-2xl font-semibold">{summary.movements.total}</p><p className="text-xs text-slate-500">{summary.movements.approved} approved · {summary.movements.denied} denied · {summary.movements.completed} completed</p></article>
              <article className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm"><p className="text-xs font-semibold uppercase text-slate-500">Late returns</p><p className="mt-1 text-2xl font-semibold">{summary.movements.lateReturns}</p><p className="text-xs text-slate-500">{summary.movements.lateDepartures} late departures</p></article>
              <article className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm"><p className="text-xs font-semibold uppercase text-slate-500">Unauthorised movements</p><p className="mt-1 text-2xl font-semibold">{summary.movements.unauthorisedMovementDetections}</p></article>
              <article className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm"><p className="text-xs font-semibold uppercase text-slate-500">Document compliance</p><p className="mt-1 text-2xl font-semibold">{summary.compliance.totalDocuments - summary.compliance.expiredDocuments}/{summary.compliance.totalDocuments}</p><p className="text-xs text-slate-500">{summary.compliance.expiredDocuments} expired · {summary.compliance.expiringWithinWarningWindow} expiring within {summary.compliance.documentExpiryWarningDays}d</p></article>
              <article className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm"><p className="text-xs font-semibold uppercase text-slate-500">Open exceptions</p><p className="mt-1 text-2xl font-semibold">{summary.exceptions.open}</p><p className="text-xs text-slate-500">{summary.exceptions.criticalAndHigh} critical/high</p></article>
              <article className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm"><p className="text-xs font-semibold uppercase text-slate-500">Tracker discrepancies</p><p className="mt-1 text-2xl font-semibold">{summary.trackerAndDiscrepancies.staleOrUnavailableCount}</p><p className="text-xs text-slate-500">stale/unavailable of tracked fleet</p></article>
            </section>

            <section className="grid gap-6 lg:grid-cols-2">
              <article className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
                <h2 className="font-semibold">High-risk subjects</h2>
                <p className="mt-1 text-xs text-slate-500">Explainable indicators, not findings of misconduct.</p>
                <ul className="mt-3 space-y-1 text-sm">
                  <li>{summary.highRisk.vehiclesWithRepeatedExceptions} vehicle(s) with repeated exceptions</li>
                  <li>{summary.highRisk.driversWithRepeatedReviewIndicators} driver(s) with repeated review indicators</li>
                  <li>{summary.highRisk.sitesOrGatesWithUnusualActivity} site(s)/gate(s) with unusual activity</li>
                  <li>{summary.investigations.overdueTasks} overdue investigation task(s)</li>
                </ul>
              </article>
              <article className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
                <h2 className="font-semibold">Checklist &amp; discrepancy categories</h2>
                <ul className="mt-3 space-y-1 text-sm">
                  {summary.compliance.checklistFailures.map((item) => <li key={item.category}>{item.category.replaceAll("_", " ")}: {item.count} failure(s)</li>)}
                  {summary.trackerAndDiscrepancies.discrepanciesByCategory.map((item) => <li key={item.category}>{item.category.replaceAll("_", " ")}: {item.count}</li>)}
                  {summary.compliance.checklistFailures.length === 0 && summary.trackerAndDiscrepancies.discrepanciesByCategory.length === 0 && <li className="text-slate-500">None recorded this period.</li>}
                </ul>
              </article>
            </section>
          </>
        )}
      </div>
    </main>
  );
}
