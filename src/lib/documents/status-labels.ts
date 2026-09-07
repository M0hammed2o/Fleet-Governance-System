/**
 * WS1I/WS6 — the one, shared, plain-English mapping from internal
 * DocumentExtractionStatus/DocumentIntelligenceClass enum values to
 * customer-facing text. Every page that shows a document/extraction
 * status imports this instead of inventing its own wording, so the same
 * state never reads two different ways in two different places.
 */

export type DocumentExtractionStatusValue = "QUEUED" | "PROCESSING" | "EXTRACTED" | "NEEDS_REVIEW" | "CONFIRMED" | "FAILED" | "UNSUPPORTED";

export const EXTRACTION_STATUS_LABEL: Record<DocumentExtractionStatusValue, { label: string; className: string }> = {
  QUEUED: { label: "Waiting to process", className: "border-neutral-line bg-neutral-tint text-neutral-dark" },
  PROCESSING: { label: "Processing", className: "border-pending-line bg-pending-tint text-pending-dark" },
  EXTRACTED: { label: "Needs review", className: "border-warn-line bg-warn-tint text-warn-dark" },
  NEEDS_REVIEW: { label: "Needs review", className: "border-warn-line bg-warn-tint text-warn-dark" },
  CONFIRMED: { label: "Confirmed", className: "border-ok-line bg-ok-tint text-ok-dark" },
  FAILED: { label: "Could not read", className: "border-crit-line bg-crit-tint text-crit-dark" },
  UNSUPPORTED: { label: "Unsupported document type", className: "border-neutral-line bg-neutral-tint text-neutral-dark" },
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
  if (!status) return { label: "No document review needed", className: "border-neutral-line bg-neutral-tint text-neutral-dark" };
  return EXTRACTION_STATUS_LABEL[status as DocumentExtractionStatusValue] ?? { label: status, className: "border-neutral-line bg-neutral-tint text-neutral-dark" };
}
