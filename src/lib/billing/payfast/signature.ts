import crypto from "node:crypto";

/**
 * PayFast signature construction, isolated deliberately.
 *
 * ## Provenance and confidence — read this before changing anything here
 *
 * Checked on 2026-09-17. PayFast's developer documentation site
 * (developers.payfast.co.za) is a client-rendered single-page app that serves no readable
 * content to a fetcher, and developers.payfast.io currently presents a certificate that does
 * not cover its own hostname. **The documentation text could not be read.** The rules below
 * were therefore derived from PayFast's own open-source implementations, which two independent
 * PayFast-maintained codebases agree on:
 *
 *   - Payfast/payfast-php-sdk — lib/Auth.php, lib/PaymentIntegrations/Notification.php
 *   - Payfast/gravityforms-aggregation — vendor/payfast/payfast-common PaymentRequest.php
 *
 * That is strong evidence but it is source code, not a specification. **No signature produced
 * by this module has been checked against a live PayFast sandbox transaction.** Until it has,
 * treat every function here as unverified against the provider — see
 * docs/pilot/PAYFAST_INTEGRATION_STATUS.md.
 *
 * Everything in this file is pure: no network, no database, no environment. That is the point —
 * the part most likely to be wrong is also the part easiest to test and to replace.
 *
 * ## The three rules, which are NOT the same
 *
 * | Signature | Field order | Passphrase |
 * |---|---|---|
 * | Payment form | the order the fields are submitted in | appended LAST |
 * | ITN (incoming) | the order the fields were received in | appended LAST |
 * | API (ad-hoc charge) | sorted alphabetically by key | sorted INTO position, not appended |
 *
 * Getting the order or the passphrase placement wrong produces a valid-looking MD5 that the
 * provider rejects, so the three are separate functions rather than one with flags.
 */

/**
 * PHP's urlencode(), which is RFC 1738 — spaces become "+" and percent escapes are uppercase.
 * encodeURIComponent() differs on both counts (%20, and it leaves !'()* unescaped), so it
 * cannot be used here.
 */
export function payfastUrlEncode(value: string): string {
  return encodeURIComponent(value)
    .replace(/%20/g, "+")
    .replace(/[!'()*]/g, (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`)
    .replace(/%[0-9a-f]{2}/g, (match) => match.toUpperCase());
}

function md5Hex(input: string): string {
  return crypto.createHash("md5").update(input).digest("hex");
}

export type PayFastField = readonly [key: string, value: string];

/**
 * The parameter string both the form and the ITN rules are built from: `key=value` pairs joined
 * with "&", values url-encoded, in the caller's order.
 */
function parameterString(fields: readonly PayFastField[]): string {
  return fields.map(([key, value]) => `${key}=${payfastUrlEncode(value)}`).join("&");
}

/**
 * Signature for the redirect/checkout form.
 *
 * Fields are signed in the order given — NOT sorted. Empty values are dropped, matching the
 * SDK's `if (!empty($value))`; the caller must therefore build the same list it posts, in the
 * same order, or the provider will reject the signature.
 *
 * Values are trimmed before encoding (the SDK does `urlencode(trim($value))`), and the
 * passphrase is appended last as its own `passphrase=` pair.
 */
export function payfastFormSignature(
  fields: readonly PayFastField[],
  passphrase: string | null,
): string {
  const present = fields
    .map(([key, value]) => [key, value.trim()] as PayFastField)
    .filter(([, value]) => value !== "");
  const base = parameterString(present);
  const withPassphrase = passphrase
    ? `${base}&passphrase=${payfastUrlEncode(passphrase.trim())}`
    : base;
  return md5Hex(withPassphrase);
}

/**
 * Signature for an incoming ITN.
 *
 * Two differences from the form rule, both from PayFast's own ITN handler:
 *   - values are NOT trimmed (the ITN handler url-encodes the received value as-is);
 *   - the `signature` field itself is excluded, and PayFast sends it last.
 *
 * Fields must be supplied in the order they appeared in the POST body. Re-ordering them —
 * for instance by putting them through a plain object or a sort — will produce a different,
 * wrong, digest.
 */
export function payfastItnSignature(
  fieldsInReceivedOrder: readonly PayFastField[],
  passphrase: string | null,
): string {
  const signable = fieldsInReceivedOrder.filter(([key]) => key !== "signature");
  const base = parameterString(signable);
  const withPassphrase = passphrase ? `${base}&passphrase=${payfastUrlEncode(passphrase)}` : base;
  return md5Hex(withPassphrase);
}

/**
 * Signature for the PayFast API (the ad-hoc charge against a stored token).
 *
 * Alphabetical, and the passphrase is one of the sorted entries rather than an appended tail —
 * the opposite of the other two rules. The signed set is the request headers plus the query
 * parameters plus the body, minus `signature` itself.
 */
export function payfastApiSignature(
  fields: Record<string, string>,
  passphrase: string | null,
): string {
  const entries = Object.entries(fields).filter(([key]) => key !== "signature");
  if (passphrase) entries.push(["passphrase", passphrase]);
  entries.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return md5Hex(parameterString(entries));
}

/** Timing-safe comparison of two hex digests of the same length. */
export function signaturesMatch(expected: string, received: string): boolean {
  const a = Buffer.from(expected.toLowerCase(), "utf8");
  const b = Buffer.from(received.trim().toLowerCase(), "utf8");
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

/**
 * Parses an ITN body while preserving field order, which the ITN signature rule depends on.
 * URLSearchParams keeps insertion order, so this is faithful to the wire format.
 */
export function parseItnBody(rawBody: string): PayFastField[] {
  const params = new URLSearchParams(rawBody);
  const fields: PayFastField[] = [];
  params.forEach((value, key) => {
    fields.push([key, value]);
  });
  return fields;
}

/** Field lookup for an ITN parsed by parseItnBody. First occurrence wins. */
export function itnField(fields: readonly PayFastField[], key: string): string | null {
  for (const [candidate, value] of fields) if (candidate === key) return value;
  return null;
}

/**
 * PayFast quotes amounts in major units with two decimals ("1234.00"). Parsed by string, never
 * by multiplying a float: 9271.00 * 100 is not reliably 927100 in binary floating point, and
 * this figure is money.
 */
export function randsToMinorUnits(amount: string): number | null {
  const match = /^(-?)(\d+)(?:\.(\d{1,2}))?$/.exec(amount.trim());
  if (!match) return null;
  const [, sign, whole, fraction = ""] = match;
  const cents = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
  return sign === "-" ? -cents : cents;
}
