"use client";

import { useState } from "react";
import Link from "next/link";
import { humanizeStatus } from "@/lib/format/status-labels";

const TYPES = ["departments", "sites", "gates", "vehicles", "drivers", "tracker_vehicle_mappings", "tracker_driver_mappings", "governance_settings"] as const;
type ImportType = (typeof TYPES)[number];

interface RowIssue { field: string; code: string; message: string }
interface RowPreview { row: number; status: "CREATE" | "SKIP_DUPLICATE" | "ERROR"; summary: string; issues: RowIssue[] }
interface PreviewResult { type: ImportType; rows: number; headers: string[]; fileWarnings: RowIssue[]; createCount: number; duplicateCount: number; errorCount: number; previews: RowPreview[] }
interface CommitResult { type: ImportType; createdCount: number; skippedCount: number; errorCount: number; errors: Array<{ row: number; message: string }> }

const STATUS_STYLE: Record<RowPreview["status"], string> = {
  CREATE: "bg-emerald-100 text-emerald-900",
  SKIP_DUPLICATE: "bg-slate-100 text-slate-700",
  ERROR: "bg-red-100 text-red-900",
};

export default function TenantImportPage() {
  const [type, setType] = useState<ImportType>("sites");
  const [csv, setCsv] = useState("");
  const [fileName, setFileName] = useState("");
  const [preview, setPreview] = useState<PreviewResult | null>(null);
  const [commitResult, setCommitResult] = useState<CommitResult | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function onFile(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;
    setFileName(file.name);
    setCsv(await file.text());
    setPreview(null);
    setCommitResult(null);
  }

  async function runPreview() {
    setBusy(true); setError(""); setCommitResult(null);
    try {
      const response = await fetch("/api/admin/import", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ type, csv, mode: "preview" }) });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error ?? "Preview failed.");
      setPreview(body.result);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Preview failed.");
    } finally { setBusy(false); }
  }

  async function runCommit() {
    setBusy(true); setError("");
    try {
      const response = await fetch("/api/admin/import", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ type, csv, mode: "commit" }) });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error ?? "Import failed.");
      setCommitResult(body.result);
      setPreview(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Import failed.");
    } finally { setBusy(false); }
  }

  return (
    <main className="min-h-screen bg-slate-50 px-4 py-6 text-slate-950 sm:px-6">
      <div className="mx-auto max-w-4xl space-y-4">
        <Link href="/dashboard" className="text-sm font-medium text-cyan-800 hover:underline">← Dashboard</Link>
        <header className="rounded-xl bg-slate-950 p-6 text-white">
          <p className="text-xs font-semibold uppercase tracking-[0.2em] text-cyan-300">Tenant configuration</p>
          <h1 className="mt-2 text-2xl font-semibold">Import fleet &amp; staff data</h1>
          <p className="mt-1 text-sm text-slate-300">Upload a CSV, review exactly what will happen to every row, then confirm. Every row is scoped to your organisation only — a tenant_slug or tenant_id column in the file is never used. Nothing is written until you confirm.</p>
        </header>

        {error && <div role="alert" className="rounded border border-red-300 bg-red-50 p-3 text-sm text-red-900">{error}</div>}

        <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <label className="block text-xs font-medium text-slate-600">Import type
            <select className="mt-1 w-full rounded border border-slate-300 p-2 text-sm" value={type} onChange={(event) => { setType(event.target.value as ImportType); setPreview(null); setCommitResult(null); }}>
              {TYPES.map((t) => <option key={t} value={t}>{t.replaceAll("_", " ")}</option>)}
            </select>
          </label>
          <label className="mt-3 block text-xs font-medium text-slate-600">CSV file
            <input type="file" accept=".csv,text/csv" className="mt-1 w-full text-sm" onChange={(event) => void onFile(event)} />
          </label>
          {fileName && <p className="mt-1 text-xs text-slate-500">Loaded {fileName} ({csv.length.toLocaleString()} bytes).</p>}
          <button disabled={busy || !csv} onClick={() => void runPreview()} className="mt-4 rounded bg-slate-900 px-4 py-2 text-sm font-semibold text-white disabled:opacity-40">Preview</button>
        </section>

        {preview && (
          <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
            <h2 className="font-semibold">Preview — {preview.rows} row(s)</h2>
            <div className="mt-3 flex gap-4 text-sm">
              <span className="rounded-full bg-emerald-100 px-3 py-1 font-semibold text-emerald-900">{preview.createCount} to create</span>
              <span className="rounded-full bg-slate-100 px-3 py-1 font-semibold text-slate-700">{preview.duplicateCount} duplicate (skipped)</span>
              <span className="rounded-full bg-red-100 px-3 py-1 font-semibold text-red-900">{preview.errorCount} error(s)</span>
            </div>
            {preview.fileWarnings.length > 0 && (
              <ul className="mt-3 space-y-1 text-xs text-amber-800">{preview.fileWarnings.map((w, i) => <li key={i}>⚠ {w.message}</li>)}</ul>
            )}
            <div className="mt-4 max-h-96 overflow-auto rounded border border-slate-200">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50"><tr><th className="p-2">Row</th><th className="p-2">Status</th><th className="p-2">Summary</th><th className="p-2">Issues</th></tr></thead>
                <tbody>{preview.previews.map((p) => (
                  <tr key={p.row} className="border-t border-slate-100">
                    <td className="p-2">{p.row}</td>
                    <td className="p-2"><span className={`rounded-full px-2 py-0.5 font-semibold ${STATUS_STYLE[p.status]}`}>{humanizeStatus(p.status)}</span></td>
                    <td className="p-2">{p.summary}</td>
                    <td className="p-2 text-red-800">{p.issues.map((issue) => issue.message).join("; ")}</td>
                  </tr>
                ))}</tbody>
              </table>
            </div>
            <button disabled={busy || preview.createCount === 0} onClick={() => void runCommit()} className="mt-4 rounded bg-emerald-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-40">Confirm import of {preview.createCount} row(s)</button>
          </section>
        )}

        {commitResult && (
          <section className="rounded-xl border border-emerald-200 bg-emerald-50 p-5 shadow-sm">
            <h2 className="font-semibold text-emerald-900">Import complete</h2>
            <p className="mt-2 text-sm text-emerald-900">{commitResult.createdCount} created · {commitResult.skippedCount} skipped as duplicates · {commitResult.errorCount} error(s).</p>
            {commitResult.errors.length > 0 && <ul className="mt-2 space-y-1 text-xs text-red-800">{commitResult.errors.map((e, i) => <li key={i}>Row {e.row}: {e.message}</li>)}</ul>}
          </section>
        )}
      </div>
    </main>
  );
}
