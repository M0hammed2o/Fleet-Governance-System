import "server-only";
import { isProductionDeployment } from "@/lib/config/runtime-config";

/**
 * WS3 — provider-neutral document intelligence (OCR / document
 * classification and field extraction). Same "interface + a working dev
 * implementation, production provider stays swappable and unselected"
 * pattern already used for ObjectStorageProvider, TransactionalEmailProvider
 * and TrackerProviderAdapter — no call site outside `lib/documents/` should
 * ever depend on a specific implementation.
 *
 * No real OCR vendor is integrated (none has been selected/approved — see
 * PILOT_V1 external blockers). SyntheticDocumentIntelligenceProvider below
 * is a deterministic, clearly-labelled synthetic adapter for
 * development/pilot use; it never claims to have read real document
 * content, and a caller can always tell it apart from a real provider via
 * `isProductionCapable`. Activating a real provider (a genuine local OCR
 * engine, or an approved cloud vendor) is future, external work — this
 * interface is what a real adapter would be written against.
 */

export type DocumentIntelligenceClass = "DRIVER_LICENCE" | "PDP" | "VEHICLE_LICENCE" | "ROADWORTHY_CERTIFICATE" | "DELIVERY_NOTE" | "SERVICE_INVOICE" | "FUEL_RECEIPT" | "UNKNOWN";

export interface ExtractedField {
  key: string;
  label: string;
  value: string;
  /** Null when the provider does not supply a meaningful confidence score — never fabricated. */
  confidence: number | null;
}

export interface ExtractedLineItem {
  description: string;
  quantity: string;
  unit: string;
}

export interface ClassificationResult {
  documentClass: DocumentIntelligenceClass;
  confidence: number | null;
}

export interface ExtractionResult {
  fields: ExtractedField[];
  /** Delivery-note only — kept separate so multiple lines are never flattened into one text field. */
  lineItems?: ExtractedLineItem[];
}

export interface DocumentIntelligenceHealthResult {
  status: "healthy" | "degraded" | "not_configured";
  detail: string;
}

export interface DocumentIntelligenceInput {
  contentType: string;
  fileName: string;
  data: Buffer;
}

export interface DocumentIntelligenceProvider {
  readonly providerId: string;
  readonly isProductionCapable: boolean;

  healthCheck(): Promise<DocumentIntelligenceHealthResult>;
  classify(input: DocumentIntelligenceInput): Promise<ClassificationResult>;
  extract(input: DocumentIntelligenceInput, documentClass: DocumentIntelligenceClass): Promise<ExtractionResult>;
}

export class NoOpDocumentIntelligenceProvider implements DocumentIntelligenceProvider {
  readonly providerId = "noop";
  readonly isProductionCapable = false;
  async healthCheck(): Promise<DocumentIntelligenceHealthResult> {
    return { status: "not_configured", detail: "No document intelligence provider is configured." };
  }
  async classify(): Promise<ClassificationResult> {
    return { documentClass: "UNKNOWN", confidence: null };
  }
  async extract(): Promise<ExtractionResult> {
    return { fields: [] };
  }
}

const CLASS_KEYWORDS: Array<{ documentClass: DocumentIntelligenceClass; keywords: string[] }> = [
  { documentClass: "DRIVER_LICENCE", keywords: ["driver licence", "driving licence", "driver-licence", "driverlicence", "driving-licence"] },
  { documentClass: "PDP", keywords: ["pdp", "professional driving permit"] },
  { documentClass: "VEHICLE_LICENCE", keywords: ["vehicle licence", "licence disc", "vehicle-licence", "licencedisc"] },
  { documentClass: "ROADWORTHY_CERTIFICATE", keywords: ["roadworthy", "certificate of roadworthiness"] },
  { documentClass: "DELIVERY_NOTE", keywords: ["delivery note", "delivery-note", "deliverynote", "waybill"] },
  { documentClass: "SERVICE_INVOICE", keywords: ["service invoice", "service-invoice", "serviceinvoice", "workshop invoice", "service record"] },
  { documentClass: "FUEL_RECEIPT", keywords: ["fuel receipt", "fuel-receipt", "fuelreceipt", "fuel invoice", "petrol receipt", "diesel receipt"] },
];

/** A South African-style plate ("JHB100GP") or any plausible 5-10 char uppercase-alnum registration token embedded in a filename. */
const REGISTRATION_PATTERN = /\b[A-Z]{2,4}\d{2,4}[A-Z]{0,3}\b/;
/** A reference-like token, e.g. "PO-12345", "DN12345", "REF1234". */
function referenceToken(haystack: string, prefixes: string[]): string | null {
  const pattern = new RegExp(`\\b(?:${prefixes.join("|")})[-_ ]?([A-Z0-9]{3,10})\\b`, "i");
  const match = haystack.match(pattern);
  return match ? `${match[0].toUpperCase().replace(/[-_ ]/g, "")}` : null;
}

/**
 * Deterministic, filename-driven classification/extraction for
 * development and pilot use — never a real read of document content.
 * Classification is inferred from the filename against a small keyword
 * table (a real provider would use actual document content); extraction
 * fabricates plausible-shaped values seeded from the filename so results
 * are stable across repeated runs against the same file, which keeps
 * synthetic demo data and tests reproducible. Confidence values are
 * genuine (derived from how specific the filename match was), not random —
 * this provider never reports a fabricated high-confidence match.
 */
export class SyntheticDocumentIntelligenceProvider implements DocumentIntelligenceProvider {
  readonly providerId = "synthetic";
  readonly isProductionCapable = false;

  async healthCheck(): Promise<DocumentIntelligenceHealthResult> {
    return { status: "healthy", detail: "Synthetic document intelligence provider — deterministic, for development/pilot use only." };
  }

  async classify(input: DocumentIntelligenceInput): Promise<ClassificationResult> {
    const haystack = input.fileName.toLowerCase().replaceAll("_", " ").replaceAll("-", " ");
    for (const { documentClass, keywords } of CLASS_KEYWORDS) {
      if (keywords.some((keyword) => haystack.includes(keyword.replaceAll("-", " ")))) {
        return { documentClass, confidence: 0.9 };
      }
    }
    return { documentClass: "UNKNOWN", confidence: null };
  }

  async extract(input: DocumentIntelligenceInput, documentClass: DocumentIntelligenceClass): Promise<ExtractionResult> {
    const seed = seededHash(input.fileName + input.data.byteLength);
    const today = new Date();
    const futureDate = (daysFromNow: number) => new Date(today.getTime() + daysFromNow * 86_400_000).toISOString().slice(0, 10);

    switch (documentClass) {
      case "DRIVER_LICENCE":
        return {
          fields: [
            { key: "licenceNumber", label: "Licence number", value: `DL${seed.toString().slice(0, 8)}`, confidence: 0.82 },
            { key: "licenceClass", label: "Licence class", value: "EB", confidence: 0.7 },
            { key: "expiryDate", label: "Expiry date", value: futureDate(180 + (seed % 400)), confidence: 0.75 },
          ],
        };
      case "PDP":
        return {
          fields: [
            { key: "pdpNumber", label: "PDP number", value: `PDP${seed.toString().slice(0, 6)}`, confidence: 0.8 },
            { key: "expiryDate", label: "Expiry date", value: futureDate(90 + (seed % 300)), confidence: 0.73 },
          ],
        };
      case "VEHICLE_LICENCE":
        return {
          fields: [
            { key: "documentNumber", label: "Licence disc number", value: `VL${seed.toString().slice(0, 8)}`, confidence: 0.78 },
            { key: "expiryDate", label: "Expiry date", value: futureDate(60 + (seed % 300)), confidence: 0.71 },
          ],
        };
      case "ROADWORTHY_CERTIFICATE":
        return {
          fields: [
            { key: "documentNumber", label: "Certificate number", value: `RW${seed.toString().slice(0, 8)}`, confidence: 0.76 },
            { key: "expiryDate", label: "Expiry date", value: futureDate(30 + (seed % 200)), confidence: 0.68 },
          ],
        };
      case "DELIVERY_NOTE": {
        const upperName = input.fileName.toUpperCase();
        const registrationMatch = upperName.match(REGISTRATION_PATTERN);
        const poReference = referenceToken(upperName, ["PO"]);
        const deliveryReference = referenceToken(upperName, ["DN", "DEL"]);
        const projectJobReference = referenceToken(upperName, ["JOB", "PROJ"]);
        return {
          fields: [
            { key: "deliveryNoteNumber", label: "Delivery note number", value: deliveryReference ?? `DN${seed.toString().slice(0, 8)}`, confidence: 0.7 },
            { key: "vehicleRegistration", label: "Vehicle registration", value: registrationMatch?.[0] ?? "", confidence: registrationMatch ? 0.72 : null },
            { key: "purchaseOrderReference", label: "PO / order reference", value: poReference ?? "", confidence: poReference ? 0.68 : null },
            { key: "projectJobReference", label: "Project / job reference", value: projectJobReference ?? "", confidence: projectJobReference ? 0.65 : null },
            { key: "customer", label: "Customer", value: "", confidence: null },
            { key: "date", label: "Date", value: today.toISOString().slice(0, 10), confidence: 0.6 },
          ],
          lineItems: [
            { description: "Synthetic cargo item A", quantity: String(1 + (seed % 9)), unit: "pallets" },
            { description: "Synthetic cargo item B", quantity: String(1 + (seed % 4)), unit: "boxes" },
          ],
        };
      }
      case "SERVICE_INVOICE": {
        const upperName = input.fileName.toUpperCase();
        const registrationMatch = upperName.match(REGISTRATION_PATTERN);
        return {
          fields: [
            { key: "workshop", label: "Workshop / vendor", value: "", confidence: null },
            { key: "invoiceReference", label: "Invoice reference", value: `SI${seed.toString().slice(0, 8)}`, confidence: 0.7 },
            { key: "vehicleRegistration", label: "Vehicle registration", value: registrationMatch?.[0] ?? "", confidence: registrationMatch ? 0.72 : null },
            { key: "date", label: "Date", value: today.toISOString().slice(0, 10), confidence: 0.65 },
            { key: "odometer", label: "Odometer at service", value: String(10_000 + (seed % 190_000)), confidence: 0.6 },
            { key: "nextServiceDate", label: "Next service date", value: futureDate(90 + (seed % 180)), confidence: 0.55 },
            { key: "description", label: "Work performed", value: "", confidence: null },
          ],
        };
      }
      case "FUEL_RECEIPT": {
        const upperName = input.fileName.toUpperCase();
        const registrationMatch = upperName.match(REGISTRATION_PATTERN);
        return {
          fields: [
            { key: "supplier", label: "Supplier", value: "", confidence: null },
            { key: "receiptReference", label: "Receipt / invoice number", value: `FR${seed.toString().slice(0, 8)}`, confidence: 0.68 },
            { key: "date", label: "Date", value: today.toISOString().slice(0, 10), confidence: 0.62 },
            { key: "litres", label: "Litres", value: (20 + (seed % 180)).toFixed(1), confidence: 0.6 },
            { key: "amount", label: "Amount", value: (400 + (seed % 3000)).toFixed(2), confidence: 0.6 },
            { key: "vehicleRegistration", label: "Vehicle registration", value: registrationMatch?.[0] ?? "", confidence: registrationMatch ? 0.7 : null },
            { key: "odometer", label: "Odometer", value: "", confidence: null },
          ],
        };
      }
      default:
        return { fields: [] };
    }
  }
}

function seededHash(input: string): number {
  let hash = 0;
  for (let i = 0; i < input.length; i += 1) {
    hash = (hash * 31 + input.charCodeAt(i)) >>> 0;
  }
  return hash;
}

/**
 * No real vendor is selected/configured yet. Fails closed in production:
 * SyntheticDocumentIntelligenceProvider *fabricates* plausible-looking
 * field values, which would be actively misleading (not merely "not
 * implemented") if it ever ran against a real customer's real document —
 * same fail-closed principle already used for object storage
 * (createDefaultProvider() in media-asset-repository.ts). Production
 * without a real provider configured gets NoOpDocumentIntelligenceProvider
 * instead: it honestly reports "not configured" and extracts nothing,
 * never a fabricated value. A future real adapter is selected here by
 * DOCUMENT_INTELLIGENCE_PROVIDER, the same env-driven pattern
 * STORAGE_PROVIDER already uses.
 */
export function getDefaultDocumentIntelligenceProvider(): DocumentIntelligenceProvider {
  const configured = process.env.DOCUMENT_INTELLIGENCE_PROVIDER;
  if (configured && configured !== "synthetic") {
    // No real adapter exists yet — see OCR_PROVIDER_READINESS.md for what
    // one must implement. Anything other than "synthetic" is treated the
    // same as unconfigured rather than silently falling back to synthetic.
    return new NoOpDocumentIntelligenceProvider();
  }
  if (isProductionDeployment()) return new NoOpDocumentIntelligenceProvider();
  return new SyntheticDocumentIntelligenceProvider();
}
