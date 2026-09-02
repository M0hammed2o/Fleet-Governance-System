/**
 * WS1I/WS6 — the one, shared, plain-English mapping from internal
 * DocumentExtractionStatus/DocumentIntelligenceClass enum values to
 * customer-facing text. Every page that shows a document/extraction
 * status imports this instead of inventing its own wording, so the same
 * state never reads two different ways in two different places.
 */

export type DocumentExtractionStatusValue = "QUEUED" | "PROCESSING" | "EXTRACTED" | "NEEDS_REVIEW" | "CONFIRMED" | "FAILED" | "UNSUPPORTED";

export const EXTRACTION_STATUS_LABEL: Record<DocumentExtractionStatusValue, { label: string; className: string }> = {
  QUEUED: { label: "Waiting to process", className: "border-slate-200 bg-slate-50 text-slate-700" },
  PROCESSING: { label: "Processing", className: "border-cyan-200 bg-cyan-50 text-cyan-900" },
  EXTRACTED: { label: "Needs review", className: "border-amber-200 bg-amber-50 text-amber-950" },
  NEEDS_REVIEW: { label: "Needs review", className: "border-amber-200 bg-amber-50 text-amber-950" },
  CONFIRMED: { label: "Confirmed", className: "border-emerald-200 bg-emerald-50 text-emerald-900" },
  FAILED: { label: "Could not read", className: "border-red-200 bg-red-50 text-red-900" },
  UNSUPPORTED: { label: "Unsupported document type", className: "border-slate-200 bg-slate-50 text-slate-600" },
};

export const DOCUMENT_CLASS_LABEL: Record<string, string> = {
  DRIVER_LICENCE: "Driver licence",
  PDP: "Professional driving permit",
  VEHICLE_LICENCE: "Vehicle licence",
  ROADWORTHY_CERTIFICATE: "Roadworthy certificate",
  DELIVERY_NOTE: "Delivery note",
  SERVICE_INVOICE: "Service invoice",
  FUEL_RECEIPT: "Fuel receipt",
  UNKNOWN: "Unrecognised document",
};

export function documentClassLabel(documentClass: string | null): string {
  if (!documentClass) return "Not yet classified";
  return DOCUMENT_CLASS_LABEL[documentClass] ?? documentClass.replaceAll("_", " ");
}

export function extractionStatusLabel(status: string | null): { label: string; className: string } {
  if (!status) return { label: "No document review needed", className: "border-slate-200 bg-slate-50 text-slate-500" };
  return EXTRACTION_STATUS_LABEL[status as DocumentExtractionStatusValue] ?? { label: status, className: "border-slate-200 bg-slate-50 text-slate-600" };
}
