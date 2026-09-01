"use client";

import { useCallback, useEffect, useState } from "react";

type Option = { id: string; name?: string; registrationNumber?: string };
type ExtractedField = { key: string; label: string; value: string; confidence: number | null };
type Extraction = {
  id: string;
  status: "QUEUED" | "PROCESSING" | "EXTRACTED" | "NEEDS_REVIEW" | "CONFIRMED" | "FAILED" | "UNSUPPORTED";
  documentClass: string | null;
  classificationConfidence: number | null;
  extractedFields: ExtractedField[] | null;
  failureReason: string | null;
  createdAt: string;
  mediaAsset: { fileName: string; contentType: string; ownerType: string; ownerId: string; createdAt: string };
};

const DOCUMENT_TYPES = ["DRIVER_LICENCE", "PDP", "VEHICLE_LICENCE", "ROADWORTHY_CERTIFICATE", "INSURANCE", "OTHER"] as const;

const STATUS_LABEL: Record<Extraction["status"], { label: string; className: string }> = {
  QUEUED: { label: "Queued", className: "border-slate-200 bg-slate-50 text-slate-700" },
  PROCESSING: { label: "Processing", className: "border-cyan-200 bg-cyan-50 text-cyan-900" },
  EXTRACTED: { label: "Needs review", className: "border-amber-200 bg-amber-50 text-amber-950" },
  NEEDS_REVIEW: { label: "Needs review", className: "border-amber-200 bg-amber-50 text-amber-950" },
  CONFIRMED: { label: "Confirmed", className: "border-emerald-200 bg-emerald-50 text-emerald-900" },
  FAILED: { label: "Processing failed", className: "border-red-200 bg-red-50 text-red-900" },
  UNSUPPORTED: { label: "Not automatically readable", className: "border-slate-200 bg-slate-50 text-slate-600" },
};

const CLASS_LABEL: Record<string, string> = {
  DRIVER_LICENCE: "Driver licence",
  PDP: "Professional driving permit",
  VEHICLE_LICENCE: "Vehicle licence",
  ROADWORTHY_CERTIFICATE: "Roadworthy certificate",
  DELIVERY_NOTE: "Delivery note",
  UNKNOWN: "Unrecognised document",
};

async function requestJson(url: string, init?: RequestInit) {
  const response = await fetch(url, init);
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.error ?? "Request failed");
  return body;
}

export default function DocumentsPage() {
  const [extractions, setExtractions] = useState<Extraction[]>([]);
  const [drivers, setDrivers] = useState<Option[]>([]);
  const [vehicles, setVehicles] = useState<Option[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [ownerKind, setOwnerKind] = useState<"DRIVER" | "VEHICLE">("DRIVER");
  const [reviewOpenId, setReviewOpenId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [extractionsRes, driversRes, vehiclesRes] = await Promise.all([
        requestJson("/api/documents/extractions"),
        fetch("/api/drivers?pageSize=100").then((r) => (r.ok ? r.json() : { items: [] })),
        fetch("/api/vehicles?pageSize=100").then((r) => (r.ok ? r.json() : { items: [] })),
      ]);
      setExtractions(extractionsRes.extractions);
      setDrivers(driversRes.items ?? []);
      setVehicles(vehiclesRes.items ?? []);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Documents could not be loaded.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { queueMicrotask(load); }, [load]);

  async function handleUpload(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setUploading(true);
    setError(null);
    setMessage(null);
    const form = event.currentTarget;
    const formData = new FormData(form);
    const ownerId = String(formData.get("ownerId") ?? "");
    const documentType = String(formData.get("documentType") ?? "OTHER");
    const file = formData.get("file");
    try {
      if (!ownerId) throw new Error(`Select a ${ownerKind === "DRIVER" ? "driver" : "vehicle"} first.`);
      if (!(file instanceof File) || file.size === 0) throw new Error("Choose a file to upload.");

      const document = await requestJson("/api/compliance-documents", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ownerType: ownerKind, driverId: ownerKind === "DRIVER" ? ownerId : undefined, vehicleId: ownerKind === "VEHICLE" ? ownerId : undefined, documentType }),
      });

      const uploadForm = new FormData();
      uploadForm.set("file", file);
      uploadForm.set("ownerType", "COMPLIANCE_DOCUMENT");
      uploadForm.set("ownerId", document.document.id);
      uploadForm.set("idempotencyKey", crypto.randomUUID());
      uploadForm.set("category", "OTHER_DOCUMENT");
      const uploadRes = await fetch("/api/media/upload", { method: "POST", body: uploadForm });
      const uploaded = await uploadRes.json();
      if (!uploadRes.ok) throw new Error(uploaded.error ?? "Upload failed");

      await requestJson(`/api/compliance-documents/${document.document.id}/attachment`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ attachmentMediaAssetId: uploaded.mediaAsset.id }),
      });

      await requestJson("/api/documents/extractions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mediaAssetId: uploaded.mediaAsset.id }),
      });

      form.reset();
      setMessage("Document uploaded. It can be read automatically — check below for anything that needs your review.");
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The document could not be uploaded.");
    } finally {
      setUploading(false);
    }
  }

  const needsReview = extractions.filter((e) => e.status === "NEEDS_REVIEW" || e.status === "EXTRACTED");
  const field = "mt-1 w-full rounded-xl border border-slate-300 px-3 py-2.5 text-sm outline-none focus:border-cyan-700 focus:ring-2 focus:ring-cyan-100";

  return (
    <main className="min-h-screen bg-slate-50 px-4 py-6 text-slate-950 sm:px-6">
      <div className="mx-auto max-w-5xl space-y-6">
        <div>
          <h1 className="text-2xl font-semibold text-slate-950">Documents</h1>
          <p className="mt-1 text-sm text-slate-600">Upload fleet documents here. Supported documents can be read automatically and sent to you for review before anything changes.</p>
        </div>

        {error && <p role="alert" aria-live="assertive" className="rounded-xl bg-red-50 p-3 text-sm text-red-800">{error}</p>}
        {message && <p role="status" aria-live="polite" className="rounded-xl bg-emerald-50 p-3 text-sm text-emerald-800">{message}</p>}

        <section className="rounded-3xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
          <h2 className="text-lg font-semibold text-slate-950">Upload a document</h2>
          <form onSubmit={handleUpload} className="mt-4 grid gap-4 sm:grid-cols-2">
            <label className="text-sm font-medium">Belongs to
              <select className={field} value={ownerKind} onChange={(e) => setOwnerKind(e.target.value as "DRIVER" | "VEHICLE")}>
                <option value="DRIVER">A driver</option>
                <option value="VEHICLE">A vehicle</option>
              </select>
            </label>
            <label className="text-sm font-medium">{ownerKind === "DRIVER" ? "Driver" : "Vehicle"}
              <select name="ownerId" required className={field}>
                <option value="">Select {ownerKind === "DRIVER" ? "a driver" : "a vehicle"}</option>
                {(ownerKind === "DRIVER" ? drivers : vehicles).map((item) => (
                  <option key={item.id} value={item.id}>{item.name ?? item.registrationNumber}</option>
                ))}
              </select>
            </label>
            <label className="text-sm font-medium">Document type
              <select name="documentType" className={field}>
                {DOCUMENT_TYPES.map((type) => <option key={type} value={type}>{CLASS_LABEL[type] ?? type.replaceAll("_", " ")}</option>)}
              </select>
            </label>
            <label className="text-sm font-medium">File
              <input name="file" type="file" required accept="image/*,application/pdf" className={field} />
            </label>
            <button disabled={uploading} className="self-end rounded-xl bg-slate-950 px-4 py-3 text-sm font-semibold text-white sm:col-span-2 disabled:opacity-40">
              {uploading ? "Uploading…" : "Upload document"}
            </button>
          </form>
        </section>

        <section className="rounded-3xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
          <h2 className="text-lg font-semibold text-slate-950">Needs review</h2>
          <p className="mt-1 text-sm text-slate-600">Automatically read values are shown here for your confirmation before anything on the driver or vehicle record changes.</p>
          {loading ? (
            <p role="status" className="mt-4 text-sm text-slate-500">Loading…</p>
          ) : needsReview.length === 0 ? (
            <p className="mt-4 rounded-xl bg-slate-50 p-4 text-sm text-slate-600">Nothing needs review right now.</p>
          ) : (
            <ul className="mt-4 space-y-3">
              {needsReview.map((extraction) => (
                <ReviewRow key={extraction.id} extraction={extraction} open={reviewOpenId === extraction.id} onToggle={() => setReviewOpenId(reviewOpenId === extraction.id ? null : extraction.id)} onReviewed={load} />
              ))}
            </ul>
          )}
        </section>

        <section className="rounded-3xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
          <h2 className="text-lg font-semibold text-slate-950">All documents</h2>
          {extractions.length === 0 && !loading ? (
            <p className="mt-4 rounded-xl bg-slate-50 p-4 text-sm text-slate-600">No documents have been uploaded yet. Add your first document above.</p>
          ) : (
            <div className="mt-4 overflow-x-auto">
              <table className="w-full min-w-[640px] text-left text-sm">
                <thead><tr className="border-b border-slate-200 text-xs uppercase tracking-wide text-slate-500"><th className="pb-3">File</th><th className="pb-3">Type</th><th className="pb-3">Status</th><th className="pb-3">Uploaded</th></tr></thead>
                <tbody>
                  {extractions.map((extraction) => {
                    const status = STATUS_LABEL[extraction.status];
                    return (
                      <tr key={extraction.id} className="border-b border-slate-100">
                        <td className="py-3">{extraction.mediaAsset.fileName}</td>
                        <td className="py-3 text-slate-600">{extraction.documentClass ? CLASS_LABEL[extraction.documentClass] ?? extraction.documentClass : "Not yet classified"}</td>
                        <td className="py-3"><span className={`inline-flex rounded-full border px-3 py-1 text-xs font-semibold ${status.className}`}>{status.label}</span></td>
                        <td className="py-3 text-xs text-slate-500">{new Date(extraction.createdAt).toLocaleString()}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </main>
  );
}

function ReviewRow({ extraction, open, onToggle, onReviewed }: { extraction: Extraction; open: boolean; onToggle: () => void; onReviewed: () => void }) {
  const [decisions, setDecisions] = useState<Record<string, { decision: "CONFIRM" | "CORRECT" | "IGNORE"; value?: string }>>({});
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fields = extraction.extractedFields ?? [];

  function setDecision(key: string, decision: "CONFIRM" | "CORRECT" | "IGNORE", value?: string) {
    setDecisions((prev) => ({ ...prev, [key]: { decision, value } }));
  }

  async function submitReview() {
    setSubmitting(true);
    setError(null);
    try {
      const payload = Object.fromEntries(fields.map((f) => [f.key, decisions[f.key] ?? { decision: "CONFIRM" as const }]));
      await requestJson(`/api/documents/extractions/${extraction.id}/review`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ decisions: payload }),
      });
      onReviewed();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The review could not be saved.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <li className="rounded-2xl border border-amber-200 bg-amber-50/40 p-4">
      <button type="button" onClick={onToggle} className="flex w-full items-center justify-between gap-3 text-left">
        <span className="min-w-0"><span className="font-semibold text-slate-950">{extraction.mediaAsset.fileName}</span><span className="ml-2 text-sm text-slate-600">{extraction.documentClass ? CLASS_LABEL[extraction.documentClass] : "Unrecognised document"}</span></span>
        <span aria-hidden="true" className="shrink-0 text-slate-500">{open ? "▲" : "▼"}</span>
      </button>
      {open && (
        <div className="mt-4 space-y-3 border-t border-amber-200 pt-4">
          {error && <p role="alert" className="rounded-lg bg-red-50 p-2 text-sm text-red-800">{error}</p>}
          {fields.length === 0 ? (
            <p className="text-sm text-slate-600">No fields could be read from this document. It is stored and available, but nothing was extracted automatically.</p>
          ) : (
            fields.map((f) => (
              <div key={f.key} className="rounded-xl border border-slate-200 bg-white p-3">
                <div className="flex items-center justify-between gap-3">
                  <span className="text-sm font-medium text-slate-800">{f.label}</span>
                  {f.confidence !== null && <span className={`text-xs ${f.confidence < 0.75 ? "text-amber-700" : "text-slate-500"}`}>{f.confidence < 0.75 ? "Uncertain — please check" : "Read confidence " + Math.round(f.confidence * 100) + "%"}</span>}
                </div>
                <p className="mt-1 text-sm text-slate-950">{f.value || <span className="text-slate-400">(not found)</span>}</p>
                <div className="mt-2 flex flex-wrap items-center gap-3 text-sm">
                  <label className="flex items-center gap-1"><input type="radio" name={`decision-${f.key}`} defaultChecked onChange={() => setDecision(f.key, "CONFIRM")} /> Confirm</label>
                  <label className="flex items-center gap-1"><input type="radio" name={`decision-${f.key}`} onChange={() => setDecision(f.key, "CORRECT", f.value)} /> Correct</label>
                  <label className="flex items-center gap-1"><input type="radio" name={`decision-${f.key}`} onChange={() => setDecision(f.key, "IGNORE")} /> Not present</label>
                  {decisions[f.key]?.decision === "CORRECT" && (
                    <input aria-label={`Corrected ${f.label}`} defaultValue={f.value} onChange={(e) => setDecision(f.key, "CORRECT", e.target.value)} className="min-w-0 flex-1 rounded-lg border border-slate-300 px-2 py-1 text-sm" />
                  )}
                </div>
              </div>
            ))
          )}
          <button type="button" disabled={submitting || fields.length === 0} onClick={submitReview} className="rounded-xl bg-emerald-700 px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-40">
            {submitting ? "Saving…" : "Confirm review"}
          </button>
        </div>
      )}
    </li>
  );
}
