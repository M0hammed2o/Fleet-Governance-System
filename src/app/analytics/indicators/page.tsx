"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";

interface IndicatorRow {
  id: string;
  ruleCode: string;
  subjectType: string;
  subjectLabel: string;
  severity: "LOW" | "MEDIUM" | "HIGH" | "CRITICAL";
  title: string;
  status: "OPEN" | "REVIEWED" | "DISMISSED" | "ESCALATED";
  occurrenceCount: number;
  dataQuality: string;
  lastDetectedAt: string;
}

function title(value: string) {
  return value.replaceAll("_", " ").replace(/([a-z])([A-Z])/g, "$1 $2").replace(/(^|\s)\S/g, (part) => part.toUpperCase());
}

function severityStyle(severity: string) {
  return severity === "CRITICAL" ? "bg-red-100 text-red-900" : severity === "HIGH" ? "bg-orange-100 text-orange-900" : severity === "MEDIUM" ? "bg-amber-100 text-amber-900" : "bg-slate-100 text-slate-800";
}

const STATUS_FILTERS = ["", "OPEN", "REVIEWED", "DISMISSED", "ESCALATED"] as const;
const SEVERITY_FILTERS = ["", "CRITICAL", "HIGH", "MEDIUM", "LOW"] as const;

export default function IndicatorsPage() {
  const [items, setItems] = useState<IndicatorRow[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [status, setStatus] = useState<(typeof STATUS_FILTERS)[number]>("");
  const [severity, setSeverity] = useState<(typeof SEVERITY_FILTERS)[number]>("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const url = new URL("/api/analytics/indicators", window.location.origin);
      if (status) url.searchParams.set("status", status);
      if (severity) url.searchParams.set("severity", severity);
      url.searchParams.set("page", String(page));
      const res = await fetch(url.toString());
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Failed to load indicators");
      setItems(data.items);
      setTotal(data.total);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load");
    } finally {
      setLoading(false);
    }
  }, [status, severity, page]);

  useEffect(() => {
    queueMicrotask(load);
  }, [load]);

  const pageSize = 25;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));

  return (
    <main className="min-h-screen bg-slate-50 p-8">
      <div className="mx-auto max-w-5xl space-y-6">
        <div>
          <h1 className="text-lg font-semibold text-slate-900">Indicators</h1>
          <p className="mt-1 text-sm text-slate-600">Governance-rule findings across the fleet, most severe and most recent first.</p>
        </div>

        <section className="rounded-lg border border-slate-200 bg-white p-6 shadow-sm">
          <div className="mb-4 flex flex-wrap items-center gap-3">
            <select value={status} onChange={(e) => { setPage(1); setStatus(e.target.value as typeof status); }} className="rounded-md border border-slate-300 px-2 py-1.5 text-sm">
              {STATUS_FILTERS.map((s) => <option key={s} value={s}>{s ? title(s) : "All statuses"}</option>)}
            </select>
            <select value={severity} onChange={(e) => { setPage(1); setSeverity(e.target.value as typeof severity); }} className="rounded-md border border-slate-300 px-2 py-1.5 text-sm">
              {SEVERITY_FILTERS.map((s) => <option key={s} value={s}>{s ? title(s) : "All severities"}</option>)}
            </select>
            <span className="ml-auto text-sm text-slate-500">{total} total</span>
          </div>

          {error && <p role="alert" className="mb-3 rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
          {loading && <p className="text-sm text-slate-500">Loading…</p>}
          {!loading && (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[640px] text-left text-sm">
                <thead>
                  <tr className="border-b border-slate-200 text-xs text-slate-500">
                    <th className="pb-2">Indicator</th>
                    <th className="pb-2">Subject</th>
                    <th className="pb-2">Severity</th>
                    <th className="pb-2">Status</th>
                    <th className="pb-2">Occurrences</th>
                    <th className="pb-2">Last detected</th>
                  </tr>
                </thead>
                <tbody>
                  {items.map((item) => (
                    <tr key={item.id} className="border-b border-slate-100">
                      <td className="py-2">
                        <Link href={`/analytics/indicators/${item.id}`} className="font-medium text-cyan-800 hover:underline">{item.title}</Link>
                      </td>
                      <td className="py-2">{title(item.subjectType)} · {item.subjectLabel}</td>
                      <td className="py-2"><span className={`rounded-full px-2 py-1 text-xs font-semibold ${severityStyle(item.severity)}`}>{title(item.severity)}</span></td>
                      <td className="py-2">{title(item.status)}</td>
                      <td className="py-2">{item.occurrenceCount}</td>
                      <td className="py-2 text-xs text-slate-500">{new Date(item.lastDetectedAt).toLocaleString()}</td>
                    </tr>
                  ))}
                  {items.length === 0 && (
                    <tr>
                      <td colSpan={6} className="py-4 text-center text-slate-400">No indicators match this filter.</td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          )}

          {totalPages > 1 && (
            <div className="mt-4 flex items-center justify-between text-sm">
              <button disabled={page <= 1} onClick={() => setPage((p) => Math.max(1, p - 1))} className="rounded-md border border-slate-200 px-2 py-1 disabled:opacity-40">Previous</button>
              <span className="text-slate-500">Page {page} of {totalPages}</span>
              <button disabled={page >= totalPages} onClick={() => setPage((p) => Math.min(totalPages, p + 1))} className="rounded-md border border-slate-200 px-2 py-1 disabled:opacity-40">Next</button>
            </div>
          )}
        </section>
      </div>
    </main>
  );
}
