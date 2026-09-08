import type { ComplianceDocumentType } from "@/generated/prisma/client";
import { logger } from "@/lib/observability/logger";

/**
 * One outbound document-expiry reminder — grouped by (tenant, documentType,
 * milestone), same "one message per group, not one per document" pattern as
 * RetentionNotificationBatch (see lib/retention/notification-provider.ts).
 */
export interface DocumentExpiryNotificationBatch {
  tenantId: string;
  documentType: ComplianceDocumentType;
  milestone: number;
  documentCount: number;
  earliestExpiryDate: Date;
  latestExpiryDate: Date;
}

export interface DocumentExpiryNotificationDeliveryResult {
  delivered: boolean;
  failureReason?: string;
}

/**
 * Provider-neutral boundary, same pattern as every other *Provider in this
 * codebase (RetentionNotificationProvider, ObjectStorageProvider,
 * FacialVerificationProvider, TelematicsProvider). WHATSAPP is a defined
 * channel value already — Phase 4's "WhatsApp when configured" — but no
 * WhatsApp provider exists yet (that's Phase 8's scope: template/opt-in
 * status and usage metering). A future WhatsAppDocumentExpiryNotificationProvider
 * implements this same interface and is a drop-in swap for whichever of the
 * two below is configured today; nothing else in this codebase needs to
 * change when it lands.
 */
export interface DocumentExpiryNotificationProvider {
  readonly channel: "DEV_CONSOLE" | "NOOP";
  send(batch: DocumentExpiryNotificationBatch): Promise<DocumentExpiryNotificationDeliveryResult>;
}

function formatBatchMessage(batch: DocumentExpiryNotificationBatch): string {
  const milestoneLabel = batch.milestone === 0 ? "EXPIRED" : `expiring in ${batch.milestone} day(s)`;
  return (
    `[document-expiry-notification] Tenant ${batch.tenantId}: ${batch.documentCount} ${batch.documentType} document(s) ` +
    `${milestoneLabel} (between ${batch.earliestExpiryDate.toISOString().slice(0, 10)} and ${batch.latestExpiryDate.toISOString().slice(0, 10)}).`
  );
}

/** Dev-visible delivery — logs the notification instead of sending a real WhatsApp/email message (no vendor selected yet). Always "succeeds". */
export class DevConsoleDocumentExpiryNotificationProvider implements DocumentExpiryNotificationProvider {
  readonly channel = "DEV_CONSOLE" as const;

  async send(batch: DocumentExpiryNotificationBatch): Promise<DocumentExpiryNotificationDeliveryResult> {
    logger.info("document_expiry.synthetic_notification", { summary: formatBatchMessage(batch) });
    return { delivered: true };
  }
}

/** Silently discards — for environments (e.g. some test runs) where even console output is unwanted noise. Always "succeeds". */
export class NoOpDocumentExpiryNotificationProvider implements DocumentExpiryNotificationProvider {
  readonly channel = "NOOP" as const;

  async send(batch: DocumentExpiryNotificationBatch): Promise<DocumentExpiryNotificationDeliveryResult> {
    void batch; // intentionally discarded — see this module's docstring.
    return { delivered: true };
  }
}
