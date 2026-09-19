import dns from "node:dns/promises";
import {
  InvalidWebhookSignatureError,
  PaymentProviderUnavailableError,
  type BillingCustomerResult,
  type CheckoutSession,
  type CreateCheckoutSessionInput,
  type PaymentProvider,
  type PaymentProviderPaymentStatus,
  type PaymentStatusResult,
  type ProviderSubscriptionResult,
  type WebhookEvent,
} from "@/lib/billing/payment-provider";
import {
  itnField,
  parseItnBody,
  payfastApiSignature,
  payfastFormSignature,
  payfastItnSignature,
  randsToMinorUnits,
  signaturesMatch,
  type PayFastField,
} from "./signature";

/**
 * PayFast adapter, behind the existing PaymentProvider interface — no subscription, invoice or
 * payment logic changes to accommodate it.
 *
 * ## Status: sandbox-first, and NOT verified against PayFast
 *
 * No request in this file has ever been sent to PayFast, in sandbox or in production. The
 * signing rules come from PayFast's own open-source code, not from documentation that could be
 * read (see signature.ts). Live sandbox verification is an EXTERNAL BLOCKER: it needs sandbox
 * credentials and a publicly reachable notify_url. Until that is done, treat this adapter as
 * implemented-but-unproven — docs/pilot/PAYFAST_INTEGRATION_STATUS.md tracks exactly what is
 * outstanding.
 *
 * ## How the money actually flows (variable monthly billing)
 *
 * The amount changes every month with active vehicles and billable users, so a fixed PayFast
 * subscription would be wrong. Instead:
 *
 *   1. usage is calculated and frozen into an immutable invoice (existing code);
 *   2. the customer is charged the invoice's exact total — first through a checkout, then, for
 *      subsequent months, through an ad-hoc charge against the stored token;
 *   3. PayFast confirms by ITN;
 *   4. the ITN is verified (signature, source, amount, reference) and applied idempotently by
 *      the existing processPaymentProviderEvent pipeline.
 *
 * The adapter never decides an amount. It is handed one.
 *
 * ## What this adapter will not do
 *
 *   - It never reports a payment successful without a verified ITN from PayFast.
 *   - It stores no card data. A token is a provider reference, not a card.
 *   - It refuses to run at all without credentials, rather than degrading into a fake success.
 */

export interface PayFastConfig {
  merchantId: string;
  merchantKey: string;
  passphrase: string | null;
  /** Sandbox unless explicitly live. Live requires PAYFAST_MODE=live AND real credentials. */
  mode: "sandbox" | "live";
  /** Absolute, publicly reachable base URL of this app, for return/cancel/notify URLs. */
  appOrigin: string;
}

const SANDBOX_HOST = "https://sandbox.payfast.co.za";
const LIVE_HOST = "https://www.payfast.co.za";
const API_HOST = "https://api.payfast.co.za";

/**
 * The hosts PayFast sends ITNs from, per its own ITN handler. Resolved at request time rather
 * than hard-coded as addresses, because the addresses change.
 */
const ITN_SOURCE_HOSTS = [
  "www.payfast.co.za",
  "sandbox.payfast.co.za",
  "w1w.payfast.co.za",
  "w2w.payfast.co.za",
] as const;

/**
 * Anything that is not an explicit success is treated as a non-success. Only COMPLETE is
 * confirmed from PayFast's own test fixtures; CANCELLED is probable; the full enum could not be
 * confirmed. Defaulting unknown values to PENDING (never to SUCCESSFUL) means an unrecognised
 * status can never mark an invoice paid.
 */
export function mapPayFastStatus(paymentStatus: string | null): PaymentProviderPaymentStatus {
  switch ((paymentStatus ?? "").toUpperCase()) {
    case "COMPLETE":
      return "SUCCESSFUL";
    case "FAILED":
    case "CANCELLED":
      return "FAILED";
    default:
      return "PENDING";
  }
}

export class PayFastConfigurationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PayFastConfigurationError";
  }
}

export class PayFastServerConfirmationError extends Error {
  constructor(detail: string) {
    super(`PayFast did not confirm this notification as valid: ${detail}`);
    this.name = "PayFastServerConfirmationError";
  }
}

export class PayFastPaymentProvider implements PaymentProvider {
  readonly name = "payfast";
  /**
   * True only in live mode. In sandbox this is an integration you can exercise end to end, but
   * it cannot take real money, and nothing in the platform should believe it can.
   */
  readonly isProductionCapable: boolean;
  readonly capabilities = {
    checkout: true,
    // Variable monthly amounts are charged ad-hoc against a stored token rather than through a
    // fixed PayFast subscription — see the class comment.
    recurringSubscriptions: true,
    cancellation: true,
    reactivation: false,
    // Deliberately not implemented: a refund path that has never been exercised against the
    // provider is worse than an honest "not supported".
    refunds: false,
    reconciliation: true,
  };

  constructor(private readonly config: PayFastConfig) {
    if (!config.merchantId.trim() || !config.merchantKey.trim())
      throw new PayFastConfigurationError("PayFast requires a merchant id and merchant key.");
    if (config.mode === "live" && !config.passphrase)
      throw new PayFastConfigurationError("Live PayFast use requires a passphrase.");
    this.isProductionCapable = config.mode === "live";
  }

  private get processHost(): string {
    return this.config.mode === "live" ? LIVE_HOST : SANDBOX_HOST;
  }

  /** `?testing=true` is how the API distinguishes sandbox, not a different host. */
  private get apiTestingSuffix(): string {
    return this.config.mode === "live" ? "" : "?testing=true";
  }

  /**
   * Builds the signed field list for the redirect form.
   *
   * Order matters: this is the exact order signed AND the exact order that must be posted.
   * `m_payment_id` carries our own reference, which PayFast echoes back on the ITN — that is
   * how an incoming notification is matched to a PaymentAttempt.
   */
  buildCheckoutFields(input: CreateCheckoutSessionInput): { fields: PayFastField[]; url: string } {
    const origin = this.config.appOrigin.replace(/\/$/, "");
    const amount = (input.amountMinorUnits / 100).toFixed(2);
    const base: PayFastField[] = [
      ["merchant_id", this.config.merchantId],
      ["merchant_key", this.config.merchantKey],
      ["return_url", `${origin}/admin/billing?payment=return`],
      ["cancel_url", `${origin}/admin/billing?payment=cancelled`],
      ["notify_url", `${origin}/api/billing/payfast/itn`],
      ["m_payment_id", input.idempotencyKey],
      ["amount", amount],
      ["item_name", input.description.slice(0, 100)],
      // Our invoice id travels with the transaction so a human reconciling a PayFast statement
      // can find it. Never used as an authorisation input.
      ["custom_str1", input.invoiceId],
    ];
    const signature = payfastFormSignature(base, this.config.passphrase);
    return { fields: [...base, ["signature", signature]], url: `${this.processHost}/eng/process` };
  }

  /**
   * PayFast checkout is a browser form post, not a server-to-server call, so nothing is
   * contacted here: this returns the reference and the URL the customer must be sent to. The
   * status is PENDING because no payment has happened yet — a provider that returned anything
   * else at this point would be lying.
   */
  async createCheckoutSession(input: CreateCheckoutSessionInput): Promise<CheckoutSession> {
    const { fields, url } = this.buildCheckoutFields(input);
    const query = fields
      .map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(value)}`)
      .join("&");
    return {
      provider: this.name,
      providerReference: input.idempotencyKey,
      checkoutUrl: `${url}?${query}`,
      status: "PENDING",
    };
  }

  /**
   * PayFast has no public "fetch this payment" endpoint for a once-off transaction; the ITN is
   * the source of truth, and the platform already stores what it told us. Fabricating a status
   * here would be worse than refusing.
   */
  async getPaymentStatus(): Promise<PaymentStatusResult> {
    throw new PaymentProviderUnavailableError(
      "payfast (payment status is delivered by ITN, not polled)",
    );
  }

  /**
   * ITN authenticity, part one: the signature. Synchronous, because the interface is — the
   * source-IP and server-confirmation checks PayFast also requires are asynchronous and live in
   * verifyItnSource() / confirmWithPayFast(), which the ITN route calls first.
   */
  validateWebhookAuthenticity(rawBody: string): boolean {
    const fields = parseItnBody(rawBody);
    const received = itnField(fields, "signature");
    if (!received) return false;
    if (!signaturesMatch(payfastItnSignature(fields, this.config.passphrase), received))
      return false;
    // A notification for someone else's merchant account is not ours to act on.
    return itnField(fields, "merchant_id") === this.config.merchantId;
  }

  /**
   * ITN authenticity, part two: the notification really came from PayFast's infrastructure.
   * Resolves PayFast's published hostnames and requires the caller's address to be among them.
   */
  async verifyItnSource(sourceIp: string): Promise<boolean> {
    if (!sourceIp) return false;
    const resolved = await Promise.all(
      ITN_SOURCE_HOSTS.map((host) =>
        dns.lookup(host, { all: true }).catch(() => [] as { address: string }[]),
      ),
    );
    const permitted = new Set(resolved.flat().map((entry) => entry.address));
    return permitted.has(sourceIp);
  }

  /**
   * ITN authenticity, part three: ask PayFast whether it sent this. The body posted back is the
   * received parameters without the signature and without the passphrase.
   *
   * Throws rather than returning false, so a network failure can never be mistaken for a
   * confirmation. Fail closed: if we cannot confirm it, we do not act on it.
   */
  async confirmWithPayFast(rawBody: string, fetchImpl: typeof fetch = fetch): Promise<true> {
    const fields = parseItnBody(rawBody).filter(([key]) => key !== "signature");
    const body = fields
      .map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(value)}`)
      .join("&");
    let response: Response;
    try {
      response = await fetchImpl(`${this.processHost}/eng/query/validate`, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body,
        signal: AbortSignal.timeout(15_000),
      });
    } catch (error) {
      throw new PayFastServerConfirmationError(
        error instanceof Error ? error.message : "the confirmation request failed",
      );
    }
    if (!response.ok) throw new PayFastServerConfirmationError(`HTTP ${response.status}`);
    const text = (await response.text()).split("\n")[0]?.trim() ?? "";
    if (text.toUpperCase() !== "VALID")
      throw new PayFastServerConfirmationError(`response was "${text.slice(0, 40)}"`);
    return true;
  }

  parseWebhookEvent(rawBody: string): WebhookEvent {
    const fields = parseItnBody(rawBody);
    const pfPaymentId = itnField(fields, "pf_payment_id");
    const merchantPaymentId = itnField(fields, "m_payment_id");
    if (!pfPaymentId) throw new InvalidWebhookSignatureError(this.name);
    const gross = itnField(fields, "amount_gross");
    return {
      provider: this.name,
      // Unique per PayFast transaction, so a retried notification for the same payment is
      // recognised as the duplicate it is by the existing pipeline.
      externalEventId: pfPaymentId,
      eventType: `payfast.${(itnField(fields, "payment_status") ?? "unknown").toLowerCase()}`,
      providerReference: merchantPaymentId,
      status: mapPayFastStatus(itnField(fields, "payment_status")),
      amountMinorUnits: gross ? randsToMinorUnits(gross) : null,
      currency: "ZAR",
      raw: Object.fromEntries(fields),
    };
  }

  async refund(): Promise<null> {
    // Honest "not supported" — see capabilities.
    return null;
  }

  /**
   * PayFast has no customer object to create: the customer exists only as the payer of a
   * transaction, and recurring charges are made against a token rather than a customer id.
   * The tenant's own id is returned so callers have a stable reference, and nothing external
   * is contacted or implied.
   */
  async upsertCustomer(input: { idempotencyKey: string; tenantReference: string }): Promise<BillingCustomerResult> {
    return { providerCustomerReference: `payfast_tenant_${input.tenantReference}` };
  }

  /**
   * Not implemented, deliberately. A fixed PayFast subscription bills a fixed amount, which is
   * the wrong shape for usage-based monthly billing — the platform charges the exact invoice
   * total through chargeTokenizedAmount() instead.
   */
  async upsertSubscription(): Promise<ProviderSubscriptionResult> {
    throw new PaymentProviderUnavailableError(
      "payfast (fixed subscriptions are not used; amounts vary monthly)",
    );
  }

  async cancelSubscription(): Promise<ProviderSubscriptionResult> {
    throw new PaymentProviderUnavailableError(
      "payfast (cancel the stored token with cancelToken instead)",
    );
  }

  async reactivateSubscription(): Promise<ProviderSubscriptionResult> {
    throw new PaymentProviderUnavailableError("payfast (reactivation is not supported)");
  }

  async reconcilePayment(): Promise<PaymentStatusResult> {
    throw new PaymentProviderUnavailableError(
      "payfast (reconciliation is by ITN and the PayFast statement, not by API)",
    );
  }

  // --- Tokenized ad-hoc charging (the variable monthly charge) ---------------------------

  /**
   * Headers for an API call, including the signature. Exposed for tests: the signature must be
   * computed over exactly the headers that are sent, and a mismatch there is invisible until
   * the provider rejects it.
   */
  buildApiHeaders(extra: Record<string, string>, timestamp: string): Record<string, string> {
    const headers: Record<string, string> = {
      "merchant-id": this.config.merchantId,
      version: "v1",
      timestamp,
    };
    const signature = payfastApiSignature({ ...headers, ...extra }, this.config.passphrase);
    return { ...headers, signature };
  }

  /**
   * Charges an exact amount against a stored token — the monthly path once a customer has paid
   * once and PayFast has returned a token.
   *
   * Returns the provider's own response without interpreting it as success: PayFast confirms a
   * charge by ITN, and the ITN is what marks an invoice paid. A 200 here means "accepted for
   * processing", nothing more, and this method says so rather than returning a status the rest
   * of the platform would trust.
   */
  async chargeTokenizedAmount(input: {
    token: string;
    amountMinorUnits: number;
    itemName: string;
    timestamp?: string;
    fetchImpl?: typeof fetch;
  }): Promise<{ accepted: boolean; providerResponse: string }> {
    if (!this.config.passphrase)
      throw new PayFastConfigurationError("The PayFast API requires a passphrase.");
    const fetchImpl = input.fetchImpl ?? fetch;
    const timestamp = input.timestamp ?? new Date().toISOString().replace(/\.\d{3}Z$/, "+0000");
    // amount is in cents, and item_name is required — both enforced by PayFast's own SDK.
    const body: Record<string, string> = {
      amount: String(input.amountMinorUnits),
      item_name: input.itemName.slice(0, 100),
    };
    const headers = this.buildApiHeaders(body, timestamp);
    const response = await fetchImpl(
      `${API_HOST}/subscriptions/${encodeURIComponent(input.token)}/adhoc${this.apiTestingSuffix}`,
      {
        method: "POST",
        headers: { ...headers, "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams(body).toString(),
        signal: AbortSignal.timeout(30_000),
      },
    );
    const text = await response.text();
    return { accepted: response.ok, providerResponse: text.slice(0, 500) };
  }

  /** Cancels a stored token so no further charge can be made against it. */
  async cancelToken(token: string, fetchImpl: typeof fetch = fetch): Promise<boolean> {
    if (!this.config.passphrase)
      throw new PayFastConfigurationError("The PayFast API requires a passphrase.");
    const timestamp = new Date().toISOString().replace(/\.\d{3}Z$/, "+0000");
    const headers = this.buildApiHeaders({}, timestamp);
    const response = await fetchImpl(
      `${API_HOST}/subscriptions/${encodeURIComponent(token)}/cancel${this.apiTestingSuffix}`,
      { method: "PUT", headers, signal: AbortSignal.timeout(30_000) },
    );
    return response.ok;
  }
}

/**
 * Builds the provider from the environment, or returns null when it is not configured — the
 * caller then keeps the honest NoOp rather than a half-configured gateway.
 */
// Typed as a plain string record rather than NodeJS.ProcessEnv: ProcessEnv satisfies it, and a
// caller (a test, or a config loader) can pass an explicit subset without an unsafe cast.
export function createPayFastProviderFromEnv(
  env: Record<string, string | undefined> = process.env,
): PayFastPaymentProvider | null {
  const merchantId = env.PAYFAST_MERCHANT_ID?.trim();
  const merchantKey = env.PAYFAST_MERCHANT_KEY?.trim();
  if (!merchantId || !merchantKey) return null;
  const mode = env.PAYFAST_MODE === "live" ? "live" : "sandbox";
  // Live mode in a non-production app environment is refused: it would take real money from a
  // staging or development deployment.
  if (mode === "live" && env.APP_ENV !== "production") return null;
  return new PayFastPaymentProvider({
    merchantId,
    merchantKey,
    passphrase: env.PAYFAST_PASSPHRASE?.trim() || null,
    mode,
    appOrigin: env.APP_URL?.trim() || "",
  });
}
