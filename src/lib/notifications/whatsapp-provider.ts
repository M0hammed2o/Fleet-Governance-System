import { logger } from "@/lib/observability/logger";

/**
 * One outbound WhatsApp message. Never carries more than a category-scoped
 * summary — same "don't leak details a notice recipient shouldn't get
 * outside the product" discipline as RetentionNotificationBatch.
 */
export interface WhatsAppMessage {
  tenantId: string;
  phoneNumber: string;
  category: string;
  body: string;
}

export interface WhatsAppDeliveryResult {
  delivered: boolean;
  failureReason?: string;
}

/**
 * Provider-neutral boundary (Phase 8), same "interface + working dev
 * implementation, real vendor deferred" pattern as every other *Provider in
 * this codebase (RetentionNotificationProvider, DocumentExpiryNotificationProvider,
 * TelematicsProvider, ObjectStorageProvider). No WhatsApp Business API vendor
 * has been selected or contracted — see INTEGRATIONS.md — so a future
 * `MetaWhatsAppProvider` (or whichever BSP the business selects) implements
 * this same interface and is a drop-in swap for whichever of the two below
 * is configured today; nothing else in this codebase needs to change.
 */
export interface WhatsAppNotificationProvider {
  readonly channel: "DEV_CONSOLE" | "NOOP";
  send(message: WhatsAppMessage): Promise<WhatsAppDeliveryResult>;
}

/** Dev-visible delivery — logs the message instead of calling a real WhatsApp Business API (no vendor selected yet). Always "succeeds". */
export class DevConsoleWhatsAppProvider implements WhatsAppNotificationProvider {
  readonly channel = "DEV_CONSOLE" as const;

  async send(message: WhatsAppMessage): Promise<WhatsAppDeliveryResult> {
    logger.info("whatsapp.synthetic_notification", {
      summary: `[whatsapp] Tenant ${message.tenantId} -> ${message.phoneNumber} (${message.category}): ${message.body}`,
    });
    return { delivered: true };
  }
}

/** Silently discards — for environments (e.g. test runs) where even console output is unwanted noise. Always "succeeds". */
export class NoOpWhatsAppProvider implements WhatsAppNotificationProvider {
  readonly channel = "NOOP" as const;

  async send(message: WhatsAppMessage): Promise<WhatsAppDeliveryResult> {
    void message; // intentionally discarded — see this module's docstring.
    return { delivered: true };
  }
}
