# Cartrack onboarding — readiness worksheet

**Status: NOT INTEGRATED. Nothing about Cartrack's API has been verified.**

**Date:** 2026-09-21

Cartrack is the *likely* provider for Pilot Customer #1. That has **not been reconfirmed**, and
this document does not assume it. Nothing here describes a Cartrack endpoint, field name, auth
scheme, webhook shape or rate limit, because no Cartrack documentation or credential has been
seen. Any file in this repository that appears to describe Cartrack's API is wrong and should be
deleted.

---

## 1. What exists in the code today

| Piece | State |
|---|---|
| Provider-neutral contract (`src/lib/telematics/provider.ts`) | **Exists.** `TelematicsProvider` = `testConnection()`, `listVehicles()`, `getSnapshot()` |
| Fail-closed default (`DisabledTelematicsProvider`) | **Exists.** Every call throws `TelematicsProviderUnavailableError` or reports "No production tracker provider is configured." |
| `cartrack` as a selectable `TELEMATICS_PROVIDER` value | **Exists** |
| `TRACKER_CARTRACK_API_KEY` env name | **Exists** (presence-checked only; never parsed) |
| Cartrack adapter | **Does not exist.** Selecting `cartrack` today yields the fail-closed provider |
| Provider registry, credential handling, conformance suite, normalisation, provenance, stop/dwell detection, geofence engine, synthetic simulator | **Exist** and are provider-neutral |
| Production guard | `runtime-config-core.ts` refuses `mock`/`synthetic` telematics when `APP_ENV=production` |

So the work remaining is **one adapter plus its mapping**, not an architecture. That adapter
cannot be written from guesswork: it needs §3 answered.

---

## 2. Before anything technical — confirm the provider

- [ ] **Confirm in writing that Pilot Customer #1 actually uses Cartrack** (not Ctrack — different
      company, frequently confused; also not Netstar, Tracker, or MiX/Powerfleet).
- [ ] If they use something else, stop and use `docs/pilot/PROVIDER_SANDBOX_TEST_PACK.md` §2
      (T1–T15) against that provider instead. The architecture is unchanged.
- [ ] Confirm whether the customer, not GenBridge, holds the Cartrack contract. **GenBridge does
      not resell tracker hardware, subscriptions, or API/data-access fees** — the customer pays
      Cartrack directly. Confirm the customer accepts any API-access charge Cartrack levies.

---

## 3. What to obtain from the customer and from Cartrack

The full technical questionnaire is **T1–T15 in `docs/pilot/PROVIDER_SANDBOX_TEST_PACK.md` §2** —
take that into the call and fill the Cartrack column. It already covers auth type, read-only
scoping, position fields, odometer, last-communication time, pull vs push, rate limits,
pagination, backfill window, corrections, asset↔registration mapping, outage process, retention,
and egress IP allow-listing.

This section lists only what T1–T15 does **not** already ask.

### From the customer

- [ ] **Cartrack account / tenant identifier** for their fleet.
- [ ] **Written authorisation** for GenBridge to receive their telemetry (Cartrack will likely
      require this from the account holder, not from us).
- [ ] **API access enabled on their account** — often a paid add-on that is off by default.
- [ ] **Credentials issued to GenBridge**, scoped read-only if Cartrack supports it.
- [ ] **Asset list**: every vehicle to be governed, with the Cartrack asset identifier *and* the
      registration number, so the mapping can be loaded rather than guessed.
- [ ] **Which vehicles are in pilot scope** (may be a subset of their fleet — the R199/active
      vehicle fee follows what GenBridge governs).
- [ ] **Timezone** the account reports in, and whether timestamps are UTC or local.
- [ ] **Data-processing agreement / POPIA operator terms** between customer, Cartrack and
      GenBridge.

### From Cartrack (or from the customer's Cartrack account manager)

- [ ] **API documentation** — the actual document, not a marketing page.
- [ ] **Sandbox or test account**, if offered, with realistic test assets.
- [ ] **Capability answers**, recorded as yes/no/unsupported. Do **not** assume any of these:
      - [ ] current position (lat/lon + timestamp)
      - [ ] speed, and its unit
      - [ ] heading
      - [ ] **ignition state** — many accounts do not expose this
      - [ ] **odometer**, and whether GPS-derived or CAN-bus
      - [ ] **trip / position history**, and how far back
      - [ ] **provider-side geofences and geofence events** (GenBridge has its own geofence
            engine, so provider geofences are optional — but if both exist, decide which is
            authoritative before go-live)
      - [ ] last-communication / heartbeat time per asset
      - [ ] webhook or push events, and their delivery guarantees
- [ ] **Rate limits and polling guidance** — polling cadence must respect this.
- [ ] **IP allow-listing requirement.** If required, this constrains hosting: Render's egress IP
      is not static by default. Raise it before the hosting decision is final.

---

## 4. How the adapter gets written once §3 is answered

1. Fill the Cartrack column of T1–T15 and the capability list above.
2. Declare capabilities honestly. A field Cartrack does not supply must stay absent — the
   normalisation layer already distinguishes "not supplied" from "zero", and the UI already
   renders "Tracker data unavailable" rather than inventing a position.
3. Implement `TelematicsProvider` for Cartrack. No business logic changes: governance,
   reconciliation and geofencing consume the normalised model, not the provider.
4. Run the existing conformance suite (`src/lib/telematics/conformance-suite.ts`) against the
   sandbox.
5. Load the asset↔registration mapping from the customer's list.
6. Only then describe Cartrack as integrated — after real data has moved through the pipeline.

---

## 5. What must never happen

- Do not write a Cartrack adapter against a guessed API shape.
- Do not synthesise positions, ignition, odometer or geofence events for a vehicle Cartrack did
  not report. A stale or missing signal must surface as stale or missing.
- Do not let `APP_ENV=production` run with a mock or synthetic tracker provider (already
  enforced in `runtime-config-core.ts` — keep it that way).
- Do not bill the customer for tracker fees through GenBridge, and do not add a telematics
  pass-through line to a GenBridge invoice.
- Do not claim ignition-based or odometer-based governance in a proposal until §3 confirms
  Cartrack supplies those fields for *this* customer's account.
