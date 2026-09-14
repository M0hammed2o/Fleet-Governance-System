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

/** Last 4 digits visible, rest masked — a dev log line is still a log line; recipient phone numbers are personal data regardless of environment. */
function maskPhoneNumber(phoneNumber: string): string {
  return phoneNumber.length <= 4 ? "****" : `${"*".repeat(phoneNumber.length - 4)}${phoneNumber.slice(-4)}`;
}

/** Dev-visible delivery — logs the message instead of calling a real WhatsApp Business API (no vendor selected yet). Always "succeeds". */
export class DevConsoleWhatsAppProvider implements WhatsAppNotificationProvider {
  readonly channel = "DEV_CONSOLE" as const;

  async send(message: WhatsAppMessage): Promise<WhatsAppDeliveryResult> {
    logger.info("whatsapp.synthetic_notification", {
      summary: `[whatsapp] Tenant ${message.tenantId} -> ${maskPhoneNumber(message.phoneNumber)} (${message.category}): ${message.body}`,
    });
    return { delivered: true };
  }
}

export const NO_WHATSAPP_PROVIDER_FAILURE_REASON = "No WhatsApp provider is configured, so nothing was sent.";

/**
 * The default wherever no real channel exists, including production. It sends nothing, so it
 * reports `delivered: false`: records stay FAILED (never SENT) and are not counted as billable WhatsApp usage.
 */
export class NoOpWhatsAppProvider implements WhatsAppNotificationProvider {
  readonly channel = "NOOP" as const;

  async send(message: WhatsAppMessage): Promise<WhatsAppDeliveryResult> {
    void message; // intentionally discarded — see this module's docstring.
    return { delivered: false, failureReason: NO_WHATSAPP_PROVIDER_FAILURE_REASON };
  }
}
