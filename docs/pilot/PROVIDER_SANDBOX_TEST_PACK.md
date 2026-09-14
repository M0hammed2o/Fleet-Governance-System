# Provider Sandbox Test Pack — Tracker, OCR, Messaging, Face Verification

| | |
|---|---|
| Prepared | 2026-09-15, Fleet `9a9231e` |
| Audience | GenBridge engineer and the customer contact who obtain provider sandbox access before any live connection |
| Status | Preparation only. **No provider has been contacted, no credential exists, nothing was connected.** Provider capabilities below are what to ask for, not what a provider is known to support. |
| Related | `TRACKER_ACTIVATION_CHECKLIST.md` (full questionnaire), root `TRACKER_PROVIDER_REQUIREMENTS_AND_ONBOARDING.md`, root `OCR_PROVIDER_READINESS.md`, `WHATSAPP_NOTIFICATION_TEMPLATES.md` |

## 1. Rules before any provider work

1. **Never connect live customer tracker credentials** before this pack's checks pass and GenBridge reviews them.
2. Credentials go into the secret manager only; never email, chat, tickets or this repository.
3. Start with the provider's **sandbox**, or with customer data the customer has **authorised in writing as read-only** for this purpose.
4. Do not map real customer vehicles until the conformance suite and Part D of `TRACKER_ACTIVATION_CHECKLIST.md` pass.
5. Synthetic data stays labelled synthetic (the simulator's asset ids start `SYNTHETIC-`; production config rejects `mock`/`synthetic` tracker providers).

## 2. Tracker — per-provider credential checklist

Fleet's provider selector values and credential variable names (Verified in `src/lib/config/runtime-config-core.ts` and `.env.example`). Every real provider currently fails closed; a provider-specific adapter must be written against the provider's documentation before activation.

| Provider | `TELEMATICS_PROVIDER` value | Credential variable (presence only) | Adapter in code |
|---|---|---|---|
| Ctrack | `ctrack` | `TRACKER_CTRACK_API_KEY` | None (fails closed) |
| Netstar | `netstar` | `TRACKER_NETSTAR_API_KEY` | None (fails closed) |
| MiX / Powerfleet | `mix-powerfleet` | `TRACKER_MIX_POWERFLEET_API_KEY` | None (fails closed) |
| Cartrack | `cartrack` | `TRACKER_CARTRACK_API_KEY` | None (fails closed) |
| Tracker (the SA provider) | `tracker` | `TRACKER_TRACKER_API_KEY` | None (fails closed) |
| Other | `custom` | `TRACKER_CUSTOM_API_KEY` | None (fails closed) |

Ask **each** provider for the following. Record "not supported" where that is the answer; do not assume a field exists.

| # | Item | Why Fleet needs it | Ctrack | Netstar | MiX/Powerfleet | Cartrack | Other |
|---|---|---|---|---|---|---|---|
| T1 | Name of the API product and its documentation | Adapter design | | | | | |
| T2 | Sandbox or test tenant available? Test assets with realistic data? | Rule 3 | | | | | |
| T3 | Authentication type (API key, OAuth client credentials, username/password) and token lifetime | Secret handling, rotation | | | | | |
| T4 | Can access be scoped **read-only** to one customer account? | No write/command access | | | | | |
| T5 | Customer authorisation document the provider requires | Legal basis; blocks access otherwise | | | | | |
| T6 | Position fields: latitude/longitude, timestamp (with time zone), speed + unit, heading, ignition | Fleet map, stop/dwell, reconciliation | | | | | |
| T7 | Odometer: source (GPS-derived or CAN), unit, update frequency | Odometer reconciliation | | | | | |
| T8 | Fuel level or fuel used, if any | Fuel reconciliation (optional) | | | | | |
| T9 | Last-communication time per asset | "Tracking unavailable / stale" labelling | | | | | |
| T10 | Delivery: pull (polling) or push (webhook); rate limits; pagination; historical backfill window | Job cadence, backfill | | | | | |
| T11 | Late or corrected data: are records re-sent or amended? | Provenance and corrections | | | | | |
| T12 | Asset identifier and how it maps to registration number | Vehicle ↔ tracker mapping | | | | | |
| T13 | Outage and maintenance notification process | Degraded-mode handling | | | | | |
| T14 | Data retention and deletion at the provider; processing location | POPIA operator agreement | | | | | |
| T15 | Fixed egress IP allow-listing required? | Hosting decision (NAT IP on AWS) | | | | | |

**Pass condition for starting sandbox integration:** T1–T5 answered, T6 and T9 supported, sandbox or written read-only authorisation in hand. Then an adapter is built and must pass `npm run tracker:conformance` plus provider-specific tests before Part D of the activation checklist.

## 3. OCR — real-document test cases

Current state (Verified): classification and extraction use a **synthetic provider only**, which returns plausible fixed-pattern values, never read from the document. Every value needs human confirmation. **No accuracy has been measured on real documents.**

When a real OCR provider account and **customer-approved sample documents** exist, run these cases in a non-production environment. Store samples in the approved document store, never in this repository.

| Case | Document class | Fields Fleet extracts (Verified keys) | Samples | Pass criteria |
|---|---|---|---|---|
| OCR-01 | `DRIVER_LICENCE` (SA card licence) | `licenceNumber`, `licenceClass`, `expiryDate` | ≥ 20 cards, mixed lighting/angles, front side | Class correct ≥ 95 %; each field exact-match ≥ 90 %; an unreadable field returns empty, never a guess; confidence shown per field |
| OCR-02 | `PDP` (professional driving permit) | `pdpNumber`, `expiryDate` | ≥ 10 | As OCR-01 |
| OCR-03 | `DELIVERY_NOTE` | `deliveryNoteNumber`, `vehicleRegistration`, `purchaseOrderReference`, `projectJobReference`, `customer`, `date`, line items | ≥ 20 from the customer's real formats, including handwritten annotations | Header fields exact-match ≥ 85 %; line items present when printed; the movement match check flags a registration or PO mismatch |
| OCR-04 | `FUEL_RECEIPT` | `supplier`, `receiptReference`, `date`, `litres`, `amount`, `vehicleRegistration`, `odometer` | ≥ 20 till slips, including faded thermal paper | `litres` and `amount` exact-match ≥ 90 % with correct decimal handling; missing registration/odometer returns empty |
| OCR-05 | Wrong or unsupported document (e.g. a selfie, a blank page) | — | ≥ 5 | Classified `UNKNOWN` / unsupported; no fields invented |

For every case: record provider, model/version, per-field results, and time per document. Confirm that a human confirmation step is still required before any value updates a driver or vehicle record. Provider data-processing location and retention must be recorded before real documents are sent (POPIA).

## 4. WhatsApp and email

| Channel | Status (Verified) | What the pilot may claim |
|---|---|---|
| In-app notices | Work where verified in UAT | "Notices appear in the product" |
| WhatsApp | Template and preference logic exist; no approved Meta sender or BSP; the no-op provider records messages as **FAILED, not sent** (`083992c`) | "Not delivered during the pilot" |
| Email (billing, investigations, auditor invitations, retention, document expiry) | No transactional provider selected; no-op providers report not delivered | "Not delivered during the pilot" |

Sandbox prerequisites before any external send: Meta Business verification and approved templates (WhatsApp); a transactional email provider with a verified sending domain and a test inbox. Neither exists.

## 5. Face / liveness verification

| Item | Status |
|---|---|
| Provider and licensing | None approved; production biometric activation blocked by `npm run facial:readiness` |
| Pilot fallback | The gate officer **manually verifies the assigned driver** against the approved movement (identity step recorded with the manual method). Configure the tenant this way unless onboarding item 0.6 approves face verification. |
| Templates | No raw biometric templates are stored without an approved provider/design; the simulator is refused in production |
| UI labelling | If face verification appears in the gate flow, the pilot tenant must show it as unavailable/manual. **Not re-verified in the UI this wave**; include it in UAT SEC-02. |
