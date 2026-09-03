"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { extractionStatusLabel, documentClassLabel } from "@/lib/documents/status-labels";

type Option = { id: string; name?: string; registrationNumber?: string };
type ExtractedField = { key: string; label: string; value: string; confidence: number | null };
type LineItem = { description: string; quantity: string; unit: string };
type MovementMatchCheck = { matches: boolean; reasons: string[] };
type ExtractionStatus = "QUEUED" | "PROCESSING" | "EXTRACTED" | "NEEDS_REVIEW" | "CONFIRMED" | "FAILED" | "UNSUPPORTED";
type Extraction = {
  id: string;
  status: ExtractionStatus;
  documentClass: string | null;
  classificationConfidence: number | null;
  extractedFields: ExtractedField[] | null;
  lineItems: LineItem[] | null;
  movementMatchCheck: MovementMatchCheck | null;
  providerId: string;
  failureReason: string | null;
  createdAt: string;
  mediaAsset: { id: string; fileName: string; contentType: string; ownerType: string; ownerId: string; createdAt: string };
};
type ExpiringDocument = { id: string; documentType: string; expiryDate: string; driver: { name: string } | null; vehicle: { registrationNumber: string } | null };
type MovementCandidate = { id: string; referenceCode: string; vehicleRegistration: string; driverName: string; expectedDepartureAt: string | null; score: number; reasons: string[] };

const DOCUMENT_TYPES = ["DRIVER_LICENCE", "PDP", "VEHICLE_LICENCE", "ROADWORTHY_CERTIFICATE", "INSURANCE", "SERVICE_INVOICE", "FUEL_RECEIPT", "OTHER"] as const;

const FILTER_TABS = [
  { key: "ALL", label: "All documents" },
  { key: "DRIVER", label: "Drivers" },
  { key: "VEHICLE", label: "Vehicles" },
  { key: "DELIVERY_NOTE", label: "Delivery notes" },
  { key: "SERVICE_INVOICE", label: "Service" },
  { key: "FUEL_RECEIPT", label: "Fuel" },
] as const;

async function requestJson(url: string, init?: RequestInit) {
  const response = await fetch(url, init);
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.error ?? "Request failed");
  return body;
}

export default function DocumentsPage() {
  const [extractions, setExtractions] = useState<Extraction[]>([]);
  const [expiring, setExpiring] = useState<ExpiringDocument[]>([]);
  const [drivers, setDrivers] = useState<Option[]>([]);
  const [vehicles, setVehicles] = useState<Option[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [uploadKind, setUploadKind] = useState<"DRIVER" | "VEHICLE" | "DELIVERY_NOTE">("DRIVER");
  const [reviewOpenId, setReviewOpenId] = useState<string | null>(null);
  const [tab, setTab] = useState<"REVIEW" | "EXPIRING" | "ALL">("REVIEW");
  const [classFilter, setClassFilter] = useState<(typeof FILTER_TABS)[number]["key"]>("ALL");
  const [movementQuery, setMovementQuery] = useState("");
  const [movementCandidates, setMovementCandidates] = useState<MovementCandidate[]>([]);
  const [selectedMovement, setSelectedMovement] = useState<MovementCandidate | null>(null);
  const [ownerSearch, setOwnerSearch] = useState("");
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => { queueMicrotask(() => setNow(Date.now())); }, []);

  // Guards against an out-of-order response overwriting fresher state — two
  // overlapping load() calls (e.g. React StrictMode's dev-only double-invoke
  // of this mount effect, or a quick re-trigger via onReviewed/onChanged
  // while a prior call is still in flight) can resolve in either order;
  // without this, a slower *earlier* call finishing last would silently
  // revert the list to what it looked like before a just-confirmed upload.
  const latestLoadId = useRef(0);

  const load = useCallback(async () => {
    const loadId = ++latestLoadId.current;
    setLoading(true);
    setError(null);
    try {
      // A visitor arriving here from a movement's "Review" link (e.g.
      // Dispatch and Logistics Officer) may hold movement:VIEW without
      // complianceDocument:VIEW — a real, permission-correct combination.
      // /api/compliance-documents/expiring-soon is compliance-only and
      // legitimately 403s for them; that must never take down the rest of
      // this shared page (their movement-document extractions included), so
      // it degrades to an empty list on failure exactly like drivers/
      // vehicles already do, instead of throwing inside the same Promise.all.
      const [extractionsRes, expiringRes, driversRes, vehiclesRes] = await Promise.all([
        requestJson("/api/documents/extractions"),
        fetch("/api/compliance-documents/expiring-soon").then((r) => (r.ok ? r.json() : { documents: [] })),
        fetch("/api/drivers?pageSize=100").then((r) => (r.ok ? r.json() : { items: [] })),
        fetch("/api/vehicles?pageSize=100").then((r) => (r.ok ? r.json() : { items: [] })),
      ]);
      if (loadId !== latestLoadId.current) return;
      setExtractions(extractionsRes.extractions);
      setExpiring(expiringRes.documents ?? []);
      setDrivers(driversRes.items ?? []);
      setVehicles(vehiclesRes.items ?? []);
    } catch (cause) {
      if (loadId !== latestLoadId.current) return;
      setError(cause instanceof Error ? cause.message : "Documents could not be loaded.");
    } finally {
      if (loadId === latestLoadId.current) setLoading(false);
    }
  }, []);

  useEffect(() => { queueMicrotask(load); }, [load]);

  useEffect(() => {
    if (uploadKind !== "DELIVERY_NOTE" || movementQuery.trim().length < 2) return;
    const handle = setTimeout(() => {
      fetch(`/api/movements/candidates?q=${encodeURIComponent(movementQuery)}`)
        .then((r) => (r.ok ? r.json() : { candidates: [] }))
        .then((data) => setMovementCandidates(data.candidates ?? []))
        .catch(() => setMovementCandidates([]));
    }, 300);
    return () => clearTimeout(handle);
  }, [uploadKind, movementQuery]);

  // The initial load() only fetches the first 100 drivers/vehicles (by
  // name) to populate this dropdown cheaply on page load — a tenant with
  // more than that can have a driver/vehicle whose name sorts past that
  // page and never appear. Typing a search re-fetches a matching page from
  // the same search-capable endpoint the list pages already use, so any
  // driver/vehicle can be found regardless of total fleet size.
  useEffect(() => {
    if (uploadKind === "DELIVERY_NOTE" || ownerSearch.trim().length < 2) return;
    const handle = setTimeout(() => {
      const endpoint = uploadKind === "DRIVER" ? "/api/drivers" : "/api/vehicles";
      fetch(`${endpoint}?search=${encodeURIComponent(ownerSearch)}&pageSize=50`)
        .then((r) => (r.ok ? r.json() : { items: [] }))
        .then((data) => (uploadKind === "DRIVER" ? setDrivers(data.items ?? []) : setVehicles(data.items ?? [])))
        .catch(() => {});
    }, 300);
    return () => clearTimeout(handle);
  }, [uploadKind, ownerSearch]);

  async function handleUpload(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setUploading(true);
    setError(null);
    setMessage(null);
    const form = event.currentTarget;
    const formData = new FormData(form);
    const file = formData.get("file");
    try {
      if (!(file instanceof File) || file.size === 0) throw new Error("Choose a file to upload.");

      let mediaAssetId: string;

      if (uploadKind === "DELIVERY_NOTE") {
        if (!selectedMovement) throw new Error("Search for and select the movement this delivery note belongs to.");
        const uploadForm = new FormData();
        uploadForm.set("file", file);
        uploadForm.set("ownerType", "MOVEMENT_DOCUMENT");
        uploadForm.set("ownerId", selectedMovement.id);
        uploadForm.set("idempotencyKey", crypto.randomUUID());
        uploadForm.set("category", "DELIVERY_DOCUMENT");
        const uploadRes = await fetch("/api/media/upload", { method: "POST", body: uploadForm });
        const uploaded = await uploadRes.json();
        if (!uploadRes.ok) throw new Error(uploaded.error ?? "Upload failed");
        mediaAssetId = uploaded.mediaAsset.id;
      } else {
        const ownerId = String(formData.get("ownerId") ?? "");
        const documentType = String(formData.get("documentType") ?? "OTHER");
        if (!ownerId) throw new Error(`Select a ${uploadKind === "DRIVER" ? "driver" : "vehicle"} first.`);

        const document = await requestJson("/api/compliance-documents", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ ownerType: uploadKind, driverId: uploadKind === "DRIVER" ? ownerId : undefined, vehicleId: uploadKind === "VEHICLE" ? ownerId : undefined, documentType }),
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
        mediaAssetId = uploaded.mediaAsset.id;
      }

      await requestJson("/api/documents/extractions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mediaAssetId }),
      });

      form.reset();
      setSelectedMovement(null);
      setMovementQuery("");
      setMessage("Document uploaded. It can be read automatically — check Needs review for anything that needs your attention.");
      setTab("REVIEW");
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The document could not be uploaded.");
    } finally {
      setUploading(false);
    }
  }

  const needsReview = extractions.filter((e) => e.status === "NEEDS_REVIEW" || e.status === "EXTRACTED");
  const filteredAll = useMemo(() => {
    if (classFilter === "ALL") return extractions;
    if (classFilter === "DRIVER") return extractions.filter((e) => e.mediaAsset.ownerType === "COMPLIANCE_DOCUMENT" && ["DRIVER_LICENCE", "PDP"].includes(e.documentClass ?? ""));
    if (classFilter === "VEHICLE") return extractions.filter((e) => e.mediaAsset.ownerType === "COMPLIANCE_DOCUMENT" && ["VEHICLE_LICENCE", "ROADWORTHY_CERTIFICATE"].includes(e.documentClass ?? ""));
    return extractions.filter((e) => e.documentClass === classFilter);
  }, [extractions, classFilter]);

  const field = "mt-1 w-full rounded-xl border border-slate-300 px-3 py-2.5 text-sm outline-none focus:border-cyan-700 focus:ring-2 focus:ring-cyan-100";
  const tabButton = (active: boolean) => `rounded-xl px-4 py-2 text-sm font-semibold ${active ? "bg-slate-950 text-white" : "border border-slate-200 bg-white text-slate-700 hover:bg-slate-50"}`;

  return (
    <main className="min-h-screen bg-slate-50 px-4 py-6 text-slate-950 sm:px-6">
      <div className="mx-auto max-w-6xl space-y-6">
        <div>
          <h1 className="text-2xl font-semibold text-slate-950">Documents</h1>
          <p className="mt-1 text-sm text-slate-600">Upload fleet documents here. Supported documents can be read automatically and sent to you for review — nothing on a driver, vehicle or movement record changes until you confirm it.</p>
        </div>

        {error && <p role="alert" aria-live="assertive" className="rounded-xl bg-red-50 p-3 text-sm text-red-800">{error}</p>}
        {message && <p role="status" aria-live="polite" className="rounded-xl bg-emerald-50 p-3 text-sm text-emerald-800">{message}</p>}

        <section className="rounded-3xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
          <h2 className="text-lg font-semibold text-slate-950">Upload a document</h2>
          <div className="mt-3 flex flex-wrap gap-2" role="tablist" aria-label="What are you uploading">
            <button type="button" onClick={() => setUploadKind("DRIVER")} className={tabButton(uploadKind === "DRIVER")}>A driver document</button>
            <button type="button" onClick={() => setUploadKind("VEHICLE")} className={tabButton(uploadKind === "VEHICLE")}>A vehicle document</button>
            <button type="button" onClick={() => setUploadKind("DELIVERY_NOTE")} className={tabButton(uploadKind === "DELIVERY_NOTE")}>A delivery note</button>
          </div>

          <form onSubmit={handleUpload} className="mt-4 grid gap-4 sm:grid-cols-2">
            {uploadKind !== "DELIVERY_NOTE" ? (
              <>
                <label className="text-sm font-medium">{uploadKind === "DRIVER" ? "Driver" : "Vehicle"}
                  <input
                    value={ownerSearch}
                    onChange={(e) => setOwnerSearch(e.target.value)}
                    placeholder={`Search by name to narrow the list below…`}
                    className={`${field} mb-1`}
                  />
                  <select name="ownerId" required className={field}>
                    <option value="">Select {uploadKind === "DRIVER" ? "a driver" : "a vehicle"}</option>
                    {(uploadKind === "DRIVER" ? drivers : vehicles).map((item) => (
                      <option key={item.id} value={item.id}>{item.name ?? item.registrationNumber}</option>
                    ))}
                  </select>
                </label>
                <label className="text-sm font-medium">Document type
                  <select name="documentType" className={field}>
                    {DOCUMENT_TYPES.map((type) => <option key={type} value={type}>{documentClassLabel(type) === "Not yet classified" ? type.replaceAll("_", " ") : documentClassLabel(type)}</option>)}
                  </select>
                </label>
              </>
            ) : (
              <div className="sm:col-span-2">
                <label className="text-sm font-medium">Which movement is this delivery note for?
                  <input
                    value={selectedMovement ? `${selectedMovement.referenceCode} — ${selectedMovement.vehicleRegistration} — ${selectedMovement.driverName}` : movementQuery}
                    onChange={(e) => { setSelectedMovement(null); setMovementQuery(e.target.value); setMovementCandidates([]); }}
                    placeholder="Search by reference, vehicle registration, driver or PO number"
                    className={field}
                  />
                </label>
                {!selectedMovement && movementCandidates.length > 0 && (
                  <ul className="mt-2 max-h-56 overflow-y-auto rounded-xl border border-slate-200 bg-white shadow-sm">
                    {movementCandidates.map((candidate) => (
                      <li key={candidate.id}>
                        <button type="button" onClick={() => { setSelectedMovement(candidate); setMovementCandidates([]); }} className="flex w-full flex-col items-start gap-0.5 px-3 py-2 text-left text-sm hover:bg-slate-50">
                          <span className="font-medium text-slate-900">{candidate.referenceCode} · {candidate.vehicleRegistration} · {candidate.driverName}</span>
                          {candidate.reasons.length > 0 && <span className="text-xs text-slate-500">{candidate.reasons.join(" · ")}</span>}
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
                {!selectedMovement && movementQuery.trim().length >= 2 && movementCandidates.length === 0 && (
                  <p className="mt-2 text-xs text-slate-500">No matching movements found. Check the reference or vehicle registration.</p>
                )}
              </div>
            )}
            <label className="text-sm font-medium">File
              <input name="file" type="file" required accept="image/*,application/pdf" className={field} />
            </label>
            <button disabled={uploading} className="self-end rounded-xl bg-slate-950 px-4 py-3 text-sm font-semibold text-white sm:col-span-2 disabled:opacity-40">
              {uploading ? "Uploading…" : "Upload document"}
            </button>
          </form>
        </section>

        <div className="flex flex-wrap gap-2" role="tablist" aria-label="Document views">
          <button type="button" onClick={() => setTab("REVIEW")} className={tabButton(tab === "REVIEW")}>Needs review{needsReview.length > 0 ? ` (${needsReview.length})` : ""}</button>
          <button type="button" onClick={() => setTab("EXPIRING")} className={tabButton(tab === "EXPIRING")}>Expiring soon{expiring.length > 0 ? ` (${expiring.length})` : ""}</button>
          <button type="button" onClick={() => setTab("ALL")} className={tabButton(tab === "ALL")}>All documents</button>
        </div>

        {tab === "REVIEW" && (
          <section className="rounded-3xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
            <h2 className="text-lg font-semibold text-slate-950">Needs review</h2>
            <p className="mt-1 text-sm text-slate-600">Automatically read values are shown here for your confirmation before anything changes.</p>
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
        )}

        {tab === "EXPIRING" && (
          <section className="rounded-3xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
            <h2 className="text-lg font-semibold text-slate-950">Expiring soon</h2>
            <p className="mt-1 text-sm text-slate-600">Documents already expired or due to expire within your company&apos;s configured warning window.</p>
            {expiring.length === 0 ? (
              <p className="mt-4 rounded-xl bg-slate-50 p-4 text-sm text-slate-600">Nothing is expiring soon.</p>
            ) : (
              <ul className="mt-4 divide-y divide-slate-100">
                {expiring.map((doc) => {
                  const expired = now !== null && new Date(doc.expiryDate).getTime() < now;
                  return (
                    <li key={doc.id} className="flex items-center justify-between gap-3 py-3 text-sm">
                      <div>
                        <p className="font-medium text-slate-900">{documentClassLabel(doc.documentType)}</p>
                        <p className="text-xs text-slate-500">{doc.driver?.name ?? doc.vehicle?.registrationNumber ?? "—"}</p>
                      </div>
                      <span className={`rounded-full border px-2.5 py-0.5 text-xs font-semibold ${expired ? "border-red-200 bg-red-50 text-red-900" : "border-amber-200 bg-amber-50 text-amber-950"}`}>
                        {expired ? "Expired " : "Expires "}{new Date(doc.expiryDate).toLocaleDateString()}
                      </span>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        )}

        {tab === "ALL" && (
          <section className="rounded-3xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="text-lg font-semibold text-slate-950">All documents</h2>
              <div className="flex flex-wrap gap-2">
                {FILTER_TABS.map((t) => (
                  <button key={t.key} type="button" onClick={() => setClassFilter(t.key)} className={`rounded-lg px-3 py-1 text-xs font-semibold ${classFilter === t.key ? "bg-slate-950 text-white" : "border border-slate-200 text-slate-600 hover:bg-slate-50"}`}>{t.label}</button>
                ))}
              </div>
            </div>
            {filteredAll.length === 0 && !loading ? (
              <p className="mt-4 rounded-xl bg-slate-50 p-4 text-sm text-slate-600">No documents have been uploaded yet. Add your first document above.</p>
            ) : (
              <div className="mt-4 overflow-x-auto">
                <table className="w-full min-w-[640px] text-left text-sm">
                  <thead><tr className="border-b border-slate-200 text-xs uppercase tracking-wide text-slate-500"><th className="pb-3">File</th><th className="pb-3">Type</th><th className="pb-3">Status</th><th className="pb-3">Uploaded</th></tr></thead>
                  <tbody>
                    {filteredAll.map((extraction) => {
                      const status = extractionStatusLabel(extraction.status);
                      return (
                        <tr key={extraction.id} className="border-b border-slate-100">
                          <td className="py-3">{extraction.mediaAsset.fileName}</td>
                          <td className="py-3 text-slate-600">{documentClassLabel(extraction.documentClass)}</td>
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
        )}
      </div>
    </main>
  );
}

function ReviewRow({ extraction, open, onToggle, onReviewed }: { extraction: Extraction; open: boolean; onToggle: () => void; onReviewed: () => void }) {
  const [decisions, setDecisions] = useState<Record<string, { decision: "CONFIRM" | "CORRECT" | "IGNORE"; value?: string }>>({});
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reviewedSummary, setReviewedSummary] = useState<Record<string, unknown> | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const fields = extraction.extractedFields ?? [];
  const lineItems = extraction.lineItems ?? [];
  const matchCheck = extraction.movementMatchCheck;

  useEffect(() => {
    if (!open || previewUrl || !extraction.mediaAsset.id) return;
    fetch(`/api/media/${extraction.mediaAsset.id}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => { if (data?.url) setPreviewUrl(data.url); })
      .catch(() => undefined);
  }, [open, previewUrl, extraction.mediaAsset.id]);

  function setDecision(key: string, decision: "CONFIRM" | "CORRECT" | "IGNORE", value?: string) {
    setDecisions((prev) => ({ ...prev, [key]: { decision, value } }));
  }

  async function submitReview() {
    setSubmitting(true);
    setError(null);
    try {
      const payload = Object.fromEntries(fields.map((f) => [f.key, decisions[f.key] ?? { decision: "CONFIRM" as const }]));
      const result = await requestJson(`/api/documents/extractions/${extraction.id}/review`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ decisions: payload }),
      });
      setReviewedSummary(result.authoritativeChanges ?? {});
      setTimeout(onReviewed, 1200);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The review could not be saved.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <li className="rounded-2xl border border-amber-200 bg-amber-50/40 p-4">
      <button type="button" onClick={onToggle} className="flex w-full items-center justify-between gap-3 text-left">
        <span className="min-w-0"><span className="font-semibold text-slate-950">{extraction.mediaAsset.fileName}</span><span className="ml-2 text-sm text-slate-600">{documentClassLabel(extraction.documentClass)}</span></span>
        <span aria-hidden="true" className="shrink-0 text-slate-500">{open ? "▲" : "▼"}</span>
      </button>
      {open && (
        <div className="mt-4 space-y-4 border-t border-amber-200 pt-4">
          {extraction.providerId === "synthetic" && (
            <p className="rounded-lg bg-slate-100 px-3 py-1.5 text-xs font-semibold uppercase tracking-wide text-slate-600">Synthetic extraction — for testing/demo only, not real OCR</p>
          )}
          {error && <p role="alert" className="rounded-lg bg-red-50 p-2 text-sm text-red-800">{error}</p>}

          {reviewedSummary ? (
            <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4">
              <p className="font-semibold text-emerald-900">Document reviewed</p>
              <p className="mt-1 text-sm text-emerald-900">
                {Object.keys(reviewedSummary).length > 0
                  ? `Updated: ${Object.entries(reviewedSummary).filter(([, v]) => v).map(([k]) => k).join(", ")}.`
                  : "This document is stored and confirmed. No fleet record needed updating."}
              </p>
            </div>
          ) : (
            <div className="grid gap-4 lg:grid-cols-2">
              <div className="min-w-0">
                <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-slate-500">Original document</p>
                {previewUrl ? (
                  extraction.mediaAsset.contentType === "application/pdf" ? (
                    <iframe src={previewUrl} title="Document preview" className="h-72 w-full rounded-xl border border-slate-200" />
                  ) : (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={previewUrl} alt="Document preview" className="max-h-72 w-full rounded-xl border border-slate-200 object-contain" />
                  )
                ) : (
                  <div className="flex h-40 items-center justify-center rounded-xl border border-slate-200 bg-white text-sm text-slate-400">Loading preview…</div>
                )}
              </div>

              <div className="min-w-0 space-y-3">
                <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Information we found</p>
                {matchCheck && !matchCheck.matches && (
                  <div className="rounded-xl border border-amber-300 bg-amber-100 p-3 text-sm text-amber-950">
                    <p className="font-semibold">This document may not match the selected movement</p>
                    <ul className="mt-1 list-disc pl-4">{matchCheck.reasons.map((r) => <li key={r}>{r}</li>)}</ul>
                  </div>
                )}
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

                {lineItems.length > 0 && (
                  <div className="rounded-xl border border-slate-200 bg-white p-3">
                    <p className="mb-2 text-sm font-medium text-slate-800">Line items</p>
                    <div className="overflow-x-auto">
                      <table className="w-full min-w-[320px] text-left text-xs">
                        <thead><tr className="text-slate-500"><th className="pb-1">Description</th><th className="pb-1">Qty</th><th className="pb-1">Unit</th></tr></thead>
                        <tbody>{lineItems.map((li, i) => <tr key={i} className="border-t border-slate-100"><td className="py-1">{li.description}</td><td className="py-1">{li.quantity}</td><td className="py-1">{li.unit}</td></tr>)}</tbody>
                      </table>
                    </div>
                  </div>
                )}

                <p className="text-xs text-slate-500">Nothing changes your fleet records until you confirm it.</p>
                <button type="button" disabled={submitting || fields.length === 0} onClick={submitReview} className="rounded-xl bg-emerald-700 px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-40">
                  {submitting ? "Saving…" : "Confirm review"}
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </li>
  );
}
