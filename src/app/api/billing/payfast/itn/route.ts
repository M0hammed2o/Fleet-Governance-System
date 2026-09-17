import { NextResponse } from "next/server";
import { processPaymentProviderEvent } from "@/lib/repositories/payment-repository";
import { getDefaultPaymentProvider, InvalidWebhookSignatureError } from "@/lib/billing/payment-provider";
import {
  PayFastPaymentProvider,
  PayFastServerConfirmationError,
} from "@/lib/billing/payfast/payfast-provider";
import { normaliseClientIp } from "@/lib/auth/login-rate-limit";
import { logger } from "@/lib/observability/logger";

/**
 * PayFast's Instant Transaction Notification endpoint.
 *
 * PayFast documents four checks, and this route performs all four before a single field of the
 * payload is believed:
 *
 *   1. the notification came from a PayFast host      (verifyItnSource)
 *   2. PayFast itself confirms it sent it             (confirmWithPayFast — a server-to-server
 *                                                      post-back, so a forged notification from
 *                                                      a PayFast-resolving address still fails)
 *   3. the signature matches                          (inside processPaymentProviderEvent)
 *   4. the amount matches the invoice                 (inside processPaymentProviderEvent)
 *
 * No session check, because a webhook has no session. That is exactly why the four checks above
 * are not optional, and why a failure at any of them records an audit entry and changes nothing.
 *
 * Status codes are chosen for PayFast's retry behaviour: 200 means "we have this, stop
 * retrying" — including for a notification we rejected, because retrying a forged or mismatched
 * notification will never succeed. 500 is reserved for our own failures, where a retry helps.
 */
export async function POST(request: Request) {
  const provider = getDefaultPaymentProvider();
  if (!(provider instanceof PayFastPaymentProvider)) {
    // Nothing is configured to accept PayFast notifications. Say so plainly rather than
    // silently accepting a payload nobody will process.
    logger.warn("payment.payfast_itn_provider_not_configured", { configured: provider.name });
    return NextResponse.json({ error: "PayFast is not the configured payment provider." }, { status: 503 });
  }

  const rawBody = await request.text();
  const sourceIp = normaliseClientIp(request.headers.get("x-forwarded-for")) ?? "";

  if (!(await provider.verifyItnSource(sourceIp))) {
    logger.warn("payment.payfast_itn_rejected_source", { outcome: "REJECTED_SOURCE" });
    return NextResponse.json({ result: "REJECTED_SOURCE" }, { status: 200 });
  }

  try {
    await provider.confirmWithPayFast(rawBody);
  } catch (error) {
    if (error instanceof PayFastServerConfirmationError) {
      logger.warn("payment.payfast_itn_unconfirmed", { reason: error.message });
      return NextResponse.json({ result: "REJECTED_UNCONFIRMED" }, { status: 200 });
    }
    throw error;
  }

  const headers: Record<string, string | undefined> = {};
  request.headers.forEach((value, key) => {
    headers[key] = value;
  });

  try {
    const result = await processPaymentProviderEvent(rawBody, headers, provider);
    return NextResponse.json({ result: result.outcome }, { status: 200 });
  } catch (error) {
    if (error instanceof InvalidWebhookSignatureError) {
      logger.warn("payment.payfast_itn_rejected_signature", {});
      return NextResponse.json({ result: "REJECTED_SIGNATURE" }, { status: 200 });
    }
    // Our own failure: let PayFast retry.
    logger.error("payment.payfast_itn_processing_failed", {
      message: error instanceof Error ? error.message : "unknown",
    });
    return NextResponse.json({ result: "ERROR" }, { status: 500 });
  }
}
