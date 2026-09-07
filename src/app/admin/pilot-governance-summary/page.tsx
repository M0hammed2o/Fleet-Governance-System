"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Button, Card, Input } from "@/components/ui";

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

// KPI cards are native <article> elements (not the SignalTile primitive) —
// customer-onboarding-journey.spec.ts locates them via
// page.locator("article", { has: getByText("Movements", { exact: true }) }).
const TILE_CLASS = "rounded-panel border border-line bg-panel p-lg shadow-e1";
const TILE_LABEL_CLASS = "text-[10.5px] font-semibold uppercase tracking-wider text-ink-3";
const TILE_VALUE_CLASS = "mt-1 font-mono text-[33px] font-semibold leading-none text-ink";
const TILE_DETAIL_CLASS = "mt-2 text-[12px] text-ink-2";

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
    <main className="min-h-screen bg-canvas px-4 py-6 text-ink sm:px-6">
      <div className="mx-auto max-w-5xl space-y-4">
        <Link href="/dashboard" className="text-[13px] font-semibold text-accent hover:underline">← Dashboard</Link>
        <header className="rounded-panel bg-chrome-900 p-lg text-white">
          <p className="text-[10.5px] font-semibold uppercase tracking-wider text-ink-inv-3">Governance reporting</p>
          <h1 className="mt-2 text-[24px] font-semibold">Pilot Governance Summary</h1>
          <p className="mt-1 text-[13px] text-ink-inv-2">A customer-facing summary built only from real stored and calculated data for the selected period. Risk indicators are prompts for authorised review, not findings.</p>
        </header>

        <Card className="flex flex-wrap items-end gap-3">
          <label className="text-[11.5px] font-semibold text-ink-2">Start date<Input type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} className="mt-1 block" /></label>
          <label className="text-[11.5px] font-semibold text-ink-2">End date<Input type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)} className="mt-1 block" /></label>
          <Button onClick={() => void load()}>Refresh</Button>
          <Button variant="secondary" onClick={() => void downloadCsv()}>Download CSV</Button>
          <Button variant="secondary" disabled={busy} loading={busy} loadingText="Generating…" onClick={() => void generatePdf()}>Generate PDF</Button>
        </Card>

        {error && <div role="alert" className="rounded-panel border-l-[3px] border-l-crit-strong bg-crit-tint p-md"><p className="text-[13px] font-semibold text-crit-dark">{error}</p></div>}
        {message && <div role="status" className="rounded-control border border-ok-line bg-ok-tint p-md text-[13px] text-ok-dark">{message}</div>}

        {summary && (
          <>
            <section className="rounded-panel border border-warn-line bg-warn-tint p-md text-[13px] text-warn-dark">
              <strong>Data quality: {summary.dataQuality.status}.</strong> {summary.dataQuality.statement}
            </section>

            <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <article className={TILE_CLASS}><p className={TILE_LABEL_CLASS}>Fleet size</p><p className={TILE_VALUE_CLASS}>{summary.fleet.fleetSize}</p><p className={TILE_DETAIL_CLASS}>{summary.fleet.trackerCoveragePercent ?? "—"}% tracker coverage</p></article>
              <article className={TILE_CLASS}><p className={TILE_LABEL_CLASS}>Driver count</p><p className={TILE_VALUE_CLASS}>{summary.fleet.driverCount}</p></article>
              <article className={TILE_CLASS}><p className={TILE_LABEL_CLASS}>Movements</p><p className={TILE_VALUE_CLASS}>{summary.movements.total}</p><p className={TILE_DETAIL_CLASS}>{summary.movements.approved} approved · {summary.movements.denied} denied · {summary.movements.completed} completed</p></article>
              <article className={TILE_CLASS}><p className={TILE_LABEL_CLASS}>Late returns</p><p className={TILE_VALUE_CLASS}>{summary.movements.lateReturns}</p><p className={TILE_DETAIL_CLASS}>{summary.movements.lateDepartures} late departures</p></article>
              <article className={TILE_CLASS}><p className={TILE_LABEL_CLASS}>Unauthorised movements</p><p className={TILE_VALUE_CLASS}>{summary.movements.unauthorisedMovementDetections}</p></article>
              <article className={TILE_CLASS}><p className={TILE_LABEL_CLASS}>Document compliance</p><p className={TILE_VALUE_CLASS}>{summary.compliance.totalDocuments - summary.compliance.expiredDocuments}/{summary.compliance.totalDocuments}</p><p className={TILE_DETAIL_CLASS}>{summary.compliance.expiredDocuments} expired · {summary.compliance.expiringWithinWarningWindow} expiring within {summary.compliance.documentExpiryWarningDays}d</p></article>
              <article className={TILE_CLASS}><p className={TILE_LABEL_CLASS}>Open exceptions</p><p className={TILE_VALUE_CLASS}>{summary.exceptions.open}</p><p className={TILE_DETAIL_CLASS}>{summary.exceptions.criticalAndHigh} critical/high</p></article>
              <article className={TILE_CLASS}><p className={TILE_LABEL_CLASS}>Tracker discrepancies</p><p className={TILE_VALUE_CLASS}>{summary.trackerAndDiscrepancies.staleOrUnavailableCount}</p><p className={TILE_DETAIL_CLASS}>stale/unavailable of tracked fleet</p></article>
            </section>

            <section className="grid gap-6 lg:grid-cols-2">
              <Card>
                <h2 className="text-[15px] font-semibold text-ink">High-risk subjects</h2>
                <p className="mt-1 text-[11.5px] text-ink-3">Explainable indicators, not findings of misconduct.</p>
                <ul className="mt-3 space-y-1 text-[13px] text-ink-2">
                  <li>{summary.highRisk.vehiclesWithRepeatedExceptions} vehicle(s) with repeated exceptions</li>
                  <li>{summary.highRisk.driversWithRepeatedReviewIndicators} driver(s) with repeated review indicators</li>
                  <li>{summary.highRisk.sitesOrGatesWithUnusualActivity} site(s)/gate(s) with unusual activity</li>
                  <li>{summary.investigations.overdueTasks} overdue investigation task(s)</li>
                </ul>
              </Card>
              <Card>
                <h2 className="text-[15px] font-semibold text-ink">Checklist &amp; discrepancy categories</h2>
                <ul className="mt-3 space-y-1 text-[13px] text-ink-2">
                  {summary.compliance.checklistFailures.map((item) => <li key={item.category}>{item.category.replaceAll("_", " ")}: {item.count} failure(s)</li>)}
                  {summary.trackerAndDiscrepancies.discrepanciesByCategory.map((item) => <li key={item.category}>{item.category.replaceAll("_", " ")}: {item.count}</li>)}
                  {summary.compliance.checklistFailures.length === 0 && summary.trackerAndDiscrepancies.discrepanciesByCategory.length === 0 && <li className="text-ink-3">None recorded this period.</li>}
                </ul>
              </Card>
            </section>
          </>
        )}
      </div>
    </main>
  );
}
