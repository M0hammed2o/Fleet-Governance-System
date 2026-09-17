# PayFast integration — status, provenance and what is still blocked

**Date:** 2026-09-17
**Status:** Implemented, sandbox-first. **Not verified against PayFast, in sandbox or in production.**

This document exists so that nobody reads "PayFast adapter implemented" as "PayFast payments
work". They are different claims, and only the first is true today.

---

## 1. What was built

| Piece | File | State |
|---|---|---|
| Signature construction (form, ITN, API) | `src/lib/billing/payfast/signature.ts` | Implemented, pure, unit-tested against our own expectations |
| PayFast adapter behind the existing `PaymentProvider` interface | `src/lib/billing/payfast/payfast-provider.ts` | Implemented |
| ITN endpoint with all four PayFast-documented checks | `src/app/api/billing/payfast/itn/route.ts` | Implemented |
| Provider selection (`PAYMENT_PROVIDER=payfast`) | `src/lib/billing/payment-provider.ts` | Implemented; falls back to the honest NoOp when unconfigured |
| Arrears policy incl. safety-critical exemptions | `src/lib/billing/arrears-policy.ts` | Implemented, pure, unit-tested |

No invoice, subscription or payment logic changed to accommodate PayFast. The adapter plugs into
the pipeline that already existed (`processPaymentProviderEvent`), which already handles
duplicate events, amount mismatch, currency mismatch and idempotent state updates.

---

## 2. Provenance of the signing rules — read before changing them

PayFast's developer documentation could not be read on 2026-09-17:

- `developers.payfast.co.za` serves a client-rendered single-page app with no readable content.
- `developers.payfast.io` (which its own sitemap points to) presents a TLS certificate that does
  not cover that hostname.

The rules implemented were therefore derived from **PayFast's own open-source implementations**,
where two independently maintained codebases agree:

- `Payfast/payfast-php-sdk` — `lib/Auth.php`, `lib/PaymentIntegrations/Notification.php`
- `Payfast/gravityforms-aggregation` — `vendor/payfast/payfast-common/.../PaymentRequest.php`

That is strong evidence, but it is code, not a specification. **Treat every rule below as
unconfirmed until a sandbox transaction succeeds.**

### The three signature rules are not the same

| Signature | Field order | Passphrase | Values trimmed? |
|---|---|---|---|
| Payment form | order submitted | appended last | yes |
| ITN (incoming) | order received | appended last | no |
| API (ad-hoc charge) | sorted alphabetically | sorted into position | n/a |

Encoding is PHP `urlencode()` (RFC 1738) throughout: spaces become `+`, percent escapes are
uppercase. `encodeURIComponent()` differs on both counts and must not be used.

### Specifically NOT confirmed

1. The full `payment_status` enum. `COMPLETE` is confirmed from PayFast's own test fixture;
   `CANCELLED` is probable; `FAILED` and `PENDING` are unverified. **Mitigation:** anything that
   is not `COMPLETE` maps to a non-success, and anything unrecognised maps to `PENDING`, so an
   unknown status can never mark an invoice paid.
2. `subscription_type=2` (tokenization) semantics — no source reached documents the value.
3. That the ITN field carrying a token is named `token` (probable, from a summarised extract).
4. That `10000100` / `46f0cd694581a` are the official sandbox credentials (they are the official
   SDK's example values).
5. The exact timestamp format the API expects — PayFast's own two implementations disagree
   (`Y-m-d\TH:i:sO` vs. no offset). The adapter signs exactly the header it sends, so an
   incorrect format will fail cleanly rather than silently.

---

## 3. EXTERNAL BLOCKER — live sandbox verification

**Cannot be done from this session.** It needs:

1. **PayFast sandbox credentials** — merchant id, merchant key and passphrase, set as
   `PAYFAST_MERCHANT_ID`, `PAYFAST_MERCHANT_KEY`, `PAYFAST_PASSPHRASE` with `PAYFAST_MODE=sandbox`.
2. **A publicly reachable `notify_url`** — PayFast posts the ITN server-to-server, so `localhost`
   cannot receive it. A deployed pilot URL or a tunnel is required.
3. A test transaction driven through the sandbox checkout.

Until all three exist, the following are **unproven**:

- that PayFast accepts our form signature;
- that our ITN signature verification accepts a genuine PayFast notification;
- that the server-confirmation post-back returns `VALID` for a genuine notification;
- that the ad-hoc token charge is accepted.

Nothing in the platform depends on any of these being true: with `PAYMENT_PROVIDER` unset the
honest NoOp runs, and it refuses every operation rather than fabricating a success.

---

## 4. Money flow (why there is no fixed PayFast subscription)

The monthly amount varies with active vehicles and billable users, so a fixed-amount PayFast
subscription would be wrong. The flow is:

1. usage is calculated and frozen into an immutable invoice (existing code, unchanged);
2. the customer is charged that invoice's exact total — first through checkout, then in later
   months through an ad-hoc charge against the stored token;
3. PayFast confirms by ITN;
4. the ITN is verified and applied idempotently.

`upsertSubscription()` therefore throws rather than creating a fixed subscription, and says why.

A 200 from the ad-hoc charge endpoint means "accepted for processing", **not** "paid". Only a
verified ITN marks an invoice paid.

---

## 5. Safety-critical arrears policy

`src/lib/billing/arrears-policy.ts` — ACTIVE → PAYMENT_FAILED → GRACE → RESTRICTED.

Only RESTRICTED withdraws anything, and it withdraws commercial and administrative functions
only: creating and approving movements, inviting users, adding vehicles, exports and tenant
configuration.

**Never withdrawn, in any state:** gate entry, return inspection, recording inspection results,
raising and escalating exceptions (including the wrong-driver report), capturing evidence,
completing a gate event, and seeing which vehicles are out.

A vehicle is never stranded outside a site because an invoice is unpaid. The message shown to a
restricted customer says this explicitly, because the first question a yard asks is whether its
trucks can still come back in.

---

## 6. Card data

None is stored, ever. A PayFast token is a provider reference, not a card. The adapter has no
field for a PAN, and the checkout happens on PayFast's own hosted page.

---

## 7. Verification status of this work

| Check | Result |
|---|---|
| ESLint on all new files | **Passed** (executed 2026-09-17) |
| `prisma generate` accepts the schema | **Passed** (executed) |
| URL encoding and rand→cents parsing behaviour | **Passed** — executed as a standalone Node script (9/9 cases), including `Fleet+governance`, `%2F`, `%27%28%29%21%2A` and `9271.00 → 927100` |
| `tests/payfast-provider.test.ts` (36 cases) | **NOT RUN** — 0.6 GB free RAM on the build machine |
| `tests/arrears-policy.test.ts` (10 cases) | **NOT RUN** — same reason |
| Live PayFast sandbox transaction | **NOT DONE** — external blocker, see §3 |

The tests are written and committed. They have not been executed, and this document will be
wrong the moment somebody runs them and reports the result — update it then.
