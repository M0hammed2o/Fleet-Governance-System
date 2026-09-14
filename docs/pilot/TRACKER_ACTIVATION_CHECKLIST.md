# Tracker Activation Checklist — Ctrack / Netstar / MiX / Other Providers

| | |
|---|---|
| Prepared | 2026-09-14, against commit `6ae53c5` |
| Status | **No real tracker adapter exists.** `TELEMATICS_PROVIDER` currently supports only `disabled`, `mock` and `synthetic`; production readiness rejects all three. This checklist defines what must be obtained before an adapter can be built and activated for Pilot Customer #1. |
| Verification | Engine facts come from repository inspection (`src/lib/telematics/provider-registry.ts`, root `TRACKER_PROVIDER_REQUIREMENTS_AND_ONBOARDING.md`, `pilot/import-templates/tracker_mappings.csv`). **No provider-specific API fact is asserted here.** Every provider capability stays `UNKNOWN` until the provider's official current documentation is received. |
| Related | Root `TRACKER_PROVIDER_REQUIREMENTS_AND_ONBOARDING.md` (the neutral contract, 18-point questionnaire and conformance rule). This document is its practical, per-pilot activation checklist. |

## Why each item matters

GenBridge features that consume tracker data, and what they need:

| Feature | Tracker data needed |
|---|---|
| Fleet Map (last position, speed, ignition, last update, stop duration, tracker health) | Current position, speed, ignition, last-communication time |
| Stop / dwell alerts (`STOPPED_BEYOND_DWELL_LIMIT`, `STOPPED_DURING_ACTIVE_DELIVERY`, `ENGINE_OFF_DURING_ACTIVE_DISPATCH`) | Continuous speed + ignition readings at a known sampling interval. A single zero-speed sample never triggers an alert. |
| Unauthorised movement / geofence evaluation | Position history + customer geofences |
| Return reconciliation (tracker vs gate time/odometer) | Position/arrival time + odometer |
| Driving Risk: speeding, excessive idling, after-hours driving | Speed samples, ignition, timestamps |
| Harsh braking / acceleration / cornering | **Not consumed in V1.** Only relevant if the provider emits trusted events and a later phase adds them. |
| Tracker unavailable / stale | Last-communication time per asset |

---

## Part A — Obtain from the tracker provider (Ctrack, Netstar, MiX or other)

Record every answer with the source document name, version and date. Store attachments in the approved private procurement location, not this repository.

### A1. Commercial and legal

| # | Item | Status | Source/evidence |
|---|---|---|---|
| A1.1 | Name of the API product and whether API access is included in the customer's current contract or is a separately licensed/priced add-on | | |
| A1.2 | Cost model for API access (per vehicle, per call, flat fee, set-up fee) and who pays (customer or GenBridge) | | |
| A1.3 | Third-party integration terms: is GenBridge permitted to receive and store the customer's tracker data? | | |
| A1.4 | Data-processing position: provider as responsible party or operator; subprocessor list; **hosting country** (POPIA cross-border) | | |
| A1.5 | Provider's required customer authorisation form/letter for third-party API access | | |
| A1.6 | Minimum term, notice period and offboarding/termination process for API access | | |
| A1.7 | Named technical contact, support channel, support hours and escalation path | | |

### A2. Access and security

| # | Item | Status | Source/evidence |
|---|---|---|---|
| A2.1 | Authentication method (e.g. OAuth client credentials, API key, username/password token) and token lifetime | | |
| A2.2 | Credential scope: limited to this customer's assets only? Read-only? | | |
| A2.3 | Credential rotation and revocation procedure, and how quickly revocation takes effect | | |
| A2.4 | IP allow-listing requirement (GenBridge must then supply fixed egress IPs, see Part C) | | |
| A2.5 | Sandbox/test environment availability, with synthetic assets | | |
| A2.6 | Rate limits (per second / minute / day), throttling response and `Retry-After` behaviour | | |

### A3. Data: exactly which fields, with units and meaning

| # | Field | Required for GenBridge | Obtain: availability, type, unit, precision, null rules |
|---|---|---|---|
| A3.1 | Asset/unit identifier, stable across device swaps? | **Required** | |
| A3.2 | Vehicle registration / fleet number as held by provider | **Required** (for mapping) | |
| A3.3 | Latitude / longitude, coordinate system, accuracy/HDOP | **Required** | |
| A3.4 | Event timestamp (device time vs server time), time zone, precision | **Required** | |
| A3.5 | Last communication timestamp / online status definition | **Required** | |
| A3.6 | Speed (unit: km/h?), and whether GPS or CAN-bus derived | **Required** for stop/dwell and speeding | |
| A3.7 | Ignition on/off (explicit event or derived state) | **Required** for stop/idling/engine-off rules | |
| A3.8 | Heading | Required where available | |
| A3.9 | Odometer: GPS-calculated or ECU/CAN; resets/rollbacks | **Required** for reconciliation | |
| A3.10 | **Position sampling interval**: moving, stationary and ignition-off | **Required.** Stop/dwell accuracy depends on it; recommend ≤60 s while moving. | |
| A3.11 | Trips and stops as provider events (optional) | Optional | |
| A3.12 | Idling events (optional) | Optional | |
| A3.13 | Geofence entry/exit events (optional) | Optional | |
| A3.14 | Harsh braking / acceleration / cornering events and their trigger definitions (optional; not consumed in V1) | Optional | |
| A3.15 | Driver identification (tag/card) (optional) | Optional | |
| A3.16 | Fuel level / fuel consumption (optional) | Optional | |
| A3.17 | Tamper / power-disconnect / GPS-jamming events (optional) | Optional | |

### A4. Delivery mechanism

| # | Item | Status | Source/evidence |
|---|---|---|---|
| A4.1 | Polling API, push/webhook, or both | | |
| A4.2 | Polling: incremental query/checkpoint support, max page size, max history window per request | | |
| A4.3 | Webhook: payload schema, signature algorithm, secret rotation, retry schedule, replay protection, event IDs | | |
| A4.4 | Late/corrected events: how they are delivered and identified | | |
| A4.5 | History available: how far back, and backfill limits | | |
| A4.6 | Planned maintenance notices, status page, outage/error codes | | |

### A5. Retention and deletion

| # | Item | Status | Source/evidence |
|---|---|---|---|
| A5.1 | How long the provider retains live, history and log data | | |
| A5.2 | Deletion/export process when the customer or GenBridge ends access | | |
| A5.3 | Legal-hold support | | |

---

## Part B — Obtain from Pilot Customer #1

| # | Item | Status | Evidence |
|---|---|---|---|
| B1 | Provider name(s). Note if the fleet uses more than one provider: each needs its own adapter and mapping. | | |
| B2 | Customer's account/contract number with the provider, and the account holder's name | | |
| B3 | **Signed authorisation** instructing the provider to give GenBridge API access to the customer's fleet data (on provider's form if required) | | |
| B4 | Confirmation of who pays any API licence fee | | |
| B5 | Vehicle ↔ tracker mapping list in `tracker_mappings.csv` format: `tenant_slug, registration_number, provider, provider_asset_reference` | | |
| B6 | List of vehicles **without** a working tracker, and planned installation dates | | |
| B7 | Approved locations: depots, customer delivery points, fuel stops, rest stops (for geofences and "stopped outside approved location") | | |
| B8 | Operating hours per site (`operating_hours.csv`), used for after-hours rules | | |
| B9 | Speed policy (company maximum per vehicle type) | | |
| B10 | Stop policy: acceptable stop duration, and whether stops during active delivery are normal | | |
| B11 | Who should see tracker alerts in-app, and whether any go to WhatsApp | | |
| B12 | **Driver/employee notice** that vehicles are tracked and that tracking data is used for governance review (customer HR/legal) | | |
| B13 | Driver identification tags in use, if any, and the tag ↔ driver list | | |
| B14 | Customer contact for tracker hardware faults (installer / provider account manager) | | |

---

## Part C — GenBridge engineering work required before activation

These are **not done** today. Each must be completed and evidenced.

| # | Item | Notes |
|---|---|---|
| C1 | Build a provider adapter implementing the neutral telematics contract: capability discovery, bounded HTTP client, normalisation to km/h / degrees / km / UTC, provenance, pagination checkpoints, signature and replay handling where webhooks are used, safe disablement | Based only on Part A official documents |
| C2 | Register the adapter under a new `TELEMATICS_PROVIDER` value | Current values: `disabled`, `mock`, `synthetic` only |
| C3 | Pass `npm run tracker:conformance` with the adapter's fixture, plus provider-specific tests (units, timestamps, pagination, rate limits, corrections, outages) | The simulator passing proves nothing about a vendor |
| C4 | Credentials stored in the approved secret manager, never in Git, chat or logs; record the credential version in the tracker connection record | |
| C5 | Fixed egress IPs, if the provider requires allow-listing | Hosting-dependent (see `PILOT_DEPLOYMENT_RUNBOOK.md`) |
| C6 | Schedule `reconciliation.backfillTrackerData` every 15–30 minutes | See root `JOB_MANIFEST.md` |
| C7 | Import and verify mappings (`npm run pilot:import:dry` first). Test reassignment, duplicate and unmapped-asset quarantine. | |
| C8 | Security review: SSRF/egress, signature, replay, timestamp/unit poisoning, rate limits, log redaction | |
| C9 | Set `TRACKER_REQUIRED=true` only once C1–C8 are evidenced | Production readiness check |

## Part D — Activation acceptance (run in staging with the provider sandbox or the customer's authorised read-only data)

| # | Test | Expected | Pass/Fail | Evidence |
|---|---|---|---|---|
| D1 | Fleet Map shows every mapped vehicle with a last-update time no older than the provider's sampling interval + 5 min | Positions current | | |
| D2 | Vehicle known to be parked > dwell threshold | One stop alert, not repeated each sample | | |
| D3 | Vehicle with tracker switched off/disconnected | Shows tracking unavailable, never a false position | | |
| D4 | Vehicle moving without an approved movement | Policy violation raised with provenance | | |
| D5 | Return reconciliation for a completed movement | Tracker time/odometer compared with gate values within tolerances | | |
| D6 | Unmapped provider asset | Quarantined, not attached to a random vehicle | | |
| D7 | Credential revoked at provider | Reads stop, failure logged without credential values | | |
| D8 | Cross-tenant check: second test tenant | Cannot see Customer #1 tracker data | | |

**Rollback:** set `TELEMATICS_PROVIDER=disabled`. Tracker features fall back to "unavailable" labelling; gate operations continue unaffected, and stored history and evidence are preserved.
