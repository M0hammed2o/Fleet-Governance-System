import "server-only";
import { logger } from "@/lib/observability/logger";

/**
 * Where a password-reset link goes. Same provider-neutral shape as BillingEmailProvider and
 * TransactionalEmailProvider: a dev-console implementation that never sends a real email, and
 * an honest no-op for when no production vendor is configured.
 *
 * The rule this file exists to enforce: **a no-op must never report success**. If nobody
 * delivered the link, the platform says so — it does not tell a user to check an inbox that
 * will never receive anything. Callers still return the same generic response to the browser
 * (anti-enumeration), but the truth is recorded server-side and is visible in the logs.
 */

export interface PasswordResetDeliveryInput {
  recipientEmail: string;
  tenantSlug: string;
  /** Complete, ready-to-open link. Contains the raw token — never log this value. */
  resetUrl: string;
  expiresAt: Date;
}

export interface PasswordResetDeliveryResult {
  provider: string;
  delivered: boolean;
  /** Why not, when delivered is false. Safe to log and to audit — carries no token. */
  reason?: string;
}

export interface PasswordResetDeliveryProvider {
  readonly name: string;
  readonly isProductionCapable: boolean;
  send(input: PasswordResetDeliveryInput): Promise<PasswordResetDeliveryResult>;
}

/** Honest failure. Reports that nothing was sent, and never pretends otherwise. */
export class NoOpPasswordResetDelivery implements PasswordResetDeliveryProvider {
  readonly name: string;
  readonly isProductionCapable = false;
  constructor(name = "noop") {
    this.name = name;
  }
  async send(input: PasswordResetDeliveryInput): Promise<PasswordResetDeliveryResult> {
    logger.warn("auth.password_reset_not_delivered", {
      recipientDomain: input.recipientEmail.split("@")[1] ?? "invalid",
      tenantSlug: input.tenantSlug,
      reason: "NO_PROVIDER_CONFIGURED",
    });
    return {
      provider: this.name,
      delivered: false,
      reason: "No production password-reset delivery provider is configured.",
    };
  }
}

/**
 * Development and pilot-testing only. Prints the link to the server console so a developer can
 * complete the flow without an email vendor — and is refused outright in production, because
 * a reset link in a log file is a standing account takeover.
 */
export class DevConsolePasswordResetDelivery implements PasswordResetDeliveryProvider {
  readonly name = "dev-console";
  readonly isProductionCapable = false;
  async send(input: PasswordResetDeliveryInput): Promise<PasswordResetDeliveryResult> {
    if (process.env.APP_ENV === "production") {
      // Defence in depth: the factory already refuses to select this provider in production.
      return {
        provider: this.name,
        delivered: false,
        reason: "The development console provider is not permitted in production.",
      };
    }
    // The point of this provider is the developer's console.
    console.info(
      `[dev-console] Password reset for ${input.recipientEmail} (${input.tenantSlug}), valid until ${input.expiresAt.toISOString()}:\n${input.resetUrl}`,
    );
    return { provider: this.name, delivered: true };
  }
}

let cachedProvider: PasswordResetDeliveryProvider | null = null;

/**
 * `PASSWORD_RESET_DELIVERY=dev-console` outside production; anything else, including unset and
 * anything at all in production, is the honest NoOp.
 */
export function getPasswordResetDeliveryProvider(): PasswordResetDeliveryProvider {
  if (cachedProvider) return cachedProvider;
  const selected = process.env.PASSWORD_RESET_DELIVERY ?? "noop";
  cachedProvider =
    selected === "dev-console" && process.env.APP_ENV !== "production"
      ? new DevConsolePasswordResetDelivery()
      : new NoOpPasswordResetDelivery(selected === "dev-console" ? "noop" : selected);
  return cachedProvider;
}

/** Tests only — the factory caches, and each test needs its own provider selection. */
export function resetPasswordResetDeliveryProviderCache(): void {
  cachedProvider = null;
}
