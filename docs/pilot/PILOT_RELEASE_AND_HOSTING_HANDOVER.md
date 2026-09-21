# Pilot release and hosting handover

**Written:** 2026-09-21 · **Final SHA this session:** `c6ecbf0`
**Nothing pushed. Nothing deployed. No hosted database touched.**

## Read this first

This session could not verify anything. The **Docker daemon was down** (so no Postgres, so no dev
server, so no Vitest and no Playwright) and the host had **0.52 GB of free RAM** throughout —
`tsc` alone needs more than 2 GB on this repository (measured: OOM at a 2 GB cap, clean pass at
6144 MB when memory was available).

So this handover reports the verification state as at **`7971dde` on 2026-09-19**, plus one
unverified fix and three documents added since. **Gate A and Gate B have never run. There is still
zero release proof for any SHA.**

Where this document says a subsystem "exists", it means the code exists and fails closed
correctly. It does **not** mean it has been exercised against a real provider.

---

## 1–9. Release and verification state

| # | Item | Result |
|---|---|---|
| 1 | **Final SHA** | `c6ecbf0` (this session). Last fully verified SHA: `7971dde` |
| 2 | **Gate A** | **NEVER RUN.** Zero passes |
| 3 | **Gate B** | **NEVER RUN.** Zero passes |
| 4 | **Vitest** | At `7971dde`: **1313 passed / 1 failed** (139 files, 1482 s). The failure was `security-operations-hardening.test.ts` — "Transaction API error: Unable to start a transaction in the given time"; passes 3/3 in isolation. **Not a pass.** Not re-run since |
| 5 | **Playwright** | At `7971dde`: **32 passed / 13 failed / 2 did not run**. See `BROWSER_TEST_FAILURE_CLASSIFICATION.md`. Not re-run since |
| 6 | **TypeScript** | **PASS, 0 errors** at `7971dde` (382 s, `--max-old-space-size=6144`). Not re-run after `2953490`/`c6ecbf0` (docs plus one JSX className change) |
| 7 | **Production build** | **PASS** at `7971dde` (749 s) |
| 8 | **Migrations** | **51 migrations, all applied** to local dev and test. `migrate status`: up to date. Clean replay on an empty database: **PASS** |
| 9 | **Backup / restore** | **PASS** — ephemeral restore verified 51 applied migrations |

Also green at `7971dde`: Prisma format/validate/generate, ESLint, pilot boundaries, pilot
invariants, import templates, UAT catalogue, secret scan (1073 files), dependency audit (two
vulnerabilities, both inside the reviewed `GHSA-3f6p-5ww8-9rcr` mysql2 exception), production
readiness fail-closed (exit 1, as the gate expects).

---

## 10–14. Persona readiness

| # | Persona | Readiness |
|---|---|---|
| 10 | **Driver** | Read-only "My Day" in the existing Staff app. Own vehicle, own movements, destination/customer refs/expected times/cargo, gate-check state, blocked reason in plain language, one escalation instruction. No actions on the screen. Role holds exactly `driverSelfService:VIEW`; a catalogue-wide sweep test proves it holds nothing else. **Tests pass (10).** Not exercised on a physical phone |
| 11 | **Security Guard** | Gate lookup, identity step, guided inspection with cadence, evidence capture, exceptions, explicit **Wrong Driver** action (CRITICAL, supervisor-required, escalated in one step), overdue badge. Supervisor-bypass hole closed and proven (`beginVehicleChecks` accepts `IDENTITY_VERIFIED` only). **34 gate tests pass.** The 390px overflow on `/gate` is **fixed but unverified** (`2953490`) |
| 12 | **Dispatch** | `/dispatch` home outside `/admin/*`, server-side `movement:VIEW`, all eight statuses filterable, derived OVERDUE view (not a ninth status), URL-addressable filters. Movement document attachment already existed. **Tests pass (15 + 8).** Light mobile dispatch deferred |
| 13 | **Office / Fleet Admin** | Vehicles, drivers, documents, inspection schedules, tyre layouts, use policies, imports, retention. Mature. Two `retention-management` Playwright failures **unclassified** |
| 14 | **Owner / Executive** | Dashboard plus Owner app. One fleet-status summary (out / on site / available / overdue plus compliance %) shared by web and mobile, with the definitions shown beside the figures. Can now open a defect and its evidence (`exception:VIEW`, `mediaAsset:VIEW`, read-only). **Tests pass (8 + 3).** No live map (no tracker) |

---

## 15–24. Capability status — what is real and what is not

| # | Capability | Status |
|---|---|---|
| 15 | **Facial recognition** | **Architecture exists, no production provider.** `FacialVerificationProvider.verifyDriver(driverId, capturedImageRef)` is already 1-to-1 against the expected driver — not a fleet-wide face search. `CloudLivenessProvider` has **NoOp and Mock only**. Enrolment fields, `DriverFacialTemplate`, template encryption, capture quality, liveness challenge, manual fallback, wrong-driver escalation and the no-self-approval rule all exist. **No AWS Rekognition implementation. Not production-capable** |
| 16 | **Real-device liveness** | **NEVER TESTED.** Requires a physical device and a real provider. External blocker |
| 17 | **OCR / document intelligence** | **Pipeline and contract exist.** `DocumentIntelligenceProvider` (classify/extract/health), normalised `ExtractionResult`/`ExtractedField`, `DocumentExtraction` with `NEEDS_REVIEW`/`EXTRACTED`, human-confirmation workflow, permission mapping, deterministic validation. **AI suggests → human confirms → commit** is already the shape |
| 18 | **OCR provider** | **Synthetic only.** `SyntheticDocumentIntelligenceProvider` returns deterministic fixed-pattern values **never read from the document**. The factory treats any value other than `synthetic` as unconfigured rather than silently falling back — it fails closed. **No real AI provider is wired.** Document Intelligence Test Lab: **not built** |
| 19 | **Map** | `/admin/fleet-map` exists, provider-neutral. **No live data** — with no tracker adapter it shows unavailability rather than a synthetic position |
| 20 | **Geofencing** | `geofence-engine.ts` exists: circle and polygon containment, haversine distance, permitted-hours/wall-clock evaluation, policy-violation typing, stop and dwell detection. `/admin/geofences` exists. Not exercised against real telemetry |
| 21 | **Live tracker** | **NONE.** `DisabledTelematicsProvider` fails closed on every call. Production config refuses `mock`/`synthetic` telematics. **No fabricated positions anywhere** |
| 22 | **Cartrack** | **NOT INTEGRATED, and not confirmed as the customer's provider.** `cartrack` is a selectable id with `TRACKER_CARTRACK_API_KEY`, resolving to the fail-closed provider. No adapter. No endpoint, auth scheme, field name or rate limit has been seen or invented. See `docs/integrations/CARTRACK_ONBOARDING.md` |
| 23 | **PayFast** | Adapter implemented sandbox-first; **never contacted, in sandbox or production.** Signing rules derived from PayFast's own open-source SDK because the documentation site was unreadable. 35 tests pass. Four of five `payment_status` values unconfirmed — anything unrecognised maps to `PENDING`, so an unknown status can never mark an invoice paid. See `docs/pilot/PAYFAST_INTEGRATION_STATUS.md` |
| 24 | **Password-reset email** | Lifecycle complete and tested (21 tests): single-use SHA-256-hashed tokens, 30-minute TTL, anti-enumeration, all sessions revoked on completion. **No delivery provider configured**, so reset generates links nobody receives. The no-op reports non-delivery honestly (`auth.password_reset_delivery_failed` plus audit) and never tells a user to check their inbox. Interim path: administrator reset with an out-of-band temporary password |

---

## 25–27. Hosting and inputs

**25. Hosting readiness.** Code-ready, **not deployed**. Target unchanged: Render Docker web
service, Supabase PostgreSQL, Cloudflare R2, Cloudflare DNS/TLS. AWS remains the long-term path,
deliberately not started. `docs/pilot/PILOT_DEPLOYMENT_RUNBOOK.md` covers env rules, migrations
(including the three added 2026-09-17, all additive), storage, health, smoke test, rollback,
scheduler, bootstrap and the blocked-items register.

**26. Secrets and accounts required** (names only — no value belongs in this repository):

`APP_ENV`, `APP_URL`/`APP_BASE_URL`, `DATABASE_URL`, `DIRECT_DATABASE_URL`, `DATABASE_SSL_MODE`,
`SESSION_SECRET`, `MEDIA_URL_SIGNING_SECRET`, `BIOMETRIC_TEMPLATE_ENCRYPTION_KEY`,
`JOB_SCHEDULER_TOKEN`, `STORAGE_PROVIDER=r2`, `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`,
`R2_SECRET_ACCESS_KEY`, `R2_BUCKET_NAME`, `MAPBOX_TOKEN`, `PAYMENT_PROVIDER=payfast`,
`PAYFAST_MERCHANT_ID`, `PAYFAST_MERCHANT_KEY`, `PAYFAST_PASSPHRASE`, `PAYFAST_MODE`,
`BILLING_EMAIL_PROVIDER`, `PASSWORD_RESET_DELIVERY`, `TELEMATICS_PROVIDER`,
`TRACKER_CARTRACK_API_KEY` (or the provider actually used), `DOCUMENT_INTELLIGENCE_PROVIDER`,
`MOBILE_TRUSTED_ORIGINS`, `GIT_COMMIT`, `DEMO_SELF_SERVICE_ENABLED=false`. Facial verification
will additionally need an AWS region plus credentials once a provider is chosen.

Full matrix with sensitivity and ownership: `CONFIGURATION_AND_SECRETS_INVENTORY.md`.

**27. Customer data required:** sites; gates and their directions; vehicles (registration, fleet
number, VIN where available); drivers (name, employee number, licence/PDP where governed); users
with roles; operating hours; tracker asset identifiers mapped to registrations; which vehicles are
in pilot scope; inspection expectations; escalation contacts; billing profile and VAT status;
driver facial-enrolment consent if facial verification is in pilot scope.

---

## 28–30. Blockers, limits, backlog

**28. External blockers** (each needs someone outside this repository):

1. **Host resources.** The binding blocker for verification. Needs Docker running and about 5 GB free.
2. **Playwright: 13 failures** at `7971dde`; 9 unclassified because re-runs destroyed the evidence.
3. **Tracker provider not confirmed**, then API access, credentials and asset mapping.
4. **No AWS/Rekognition credentials** — facial verification cannot become production-capable.
5. **No AI/OCR provider credential** — extraction stays synthetic.
6. **PayFast sandbox credentials and a publicly reachable `notify_url`.**
7. **No transactional email provider** — password-reset delivery and invoice email are inert.
8. **Business approvals** the fail-closed production check already demands: POPIA/Information
   Officer, hosting and release ownership, pilot scope and support ownership.

**29. Pilot limitations to state to the customer, in writing:**

- No live vehicle tracking, no live map, no geofence alerts until a tracker adapter exists.
- Document extraction is **synthetic** — it does not read the document. Every field must be
  entered or confirmed by a person.
- Facial verification is **not production-capable**; identity checks run through the manual
  fallback path.
- Card payment is not verified end to end; invoices are real, collection is manual for now.
- Self-service password reset delivers nothing until an email provider is configured.
- Transfer is not metered, so transfer overage is **not billed** (by design).
- Commercials: R3,999/month base, 5 users included, R199 per active vehicle, R99 per additional
  billable user, 25 GB included evidence storage, 100 GB fair-use transfer. Tracker hardware,
  subscription and API/data-access charges are the customer's own cost, paid directly to their
  provider — never re-billed through GenBridge. Existing tenants keep their historical pricing
  rows; the 2026-09-17 migration changed column defaults only.

**30. Post-pilot backlog:** maintenance/service module, fuel module, tyre rotation history, report
builder, scheduled report email, full mobile fleet map, automatic transfer-overage billing once
metering exists, AWS migration, additional tracker adapters, driver-performed inspections (only if
the governance trade-off is accepted), Document Intelligence Test Lab, light mobile dispatch.

---

# WHAT MOHAMMED MUST DO WHEN HE RETURNS

1. **Free the machine, then verify.** Start Docker, confirm `gate-fleet-governance-postgres`
   healthy, get to about 5 GB free RAM. Nothing below is meaningful until this is done.
2. **Preserve Playwright evidence first:** copy `test-results` to a timestamped folder, then run
   the full suite and keep the artefacts.
3. **Confirm `2953490` cleared the `/gate` 390px overflow** (and probably `pilot-readiness.spec.ts:100`).
4. **Classify the 9 unknown Playwright failures** from fresh artefacts.
5. **Fix the navigation hydration race** — prefer native `<details>`/`<summary>` so the nav works
   before hydration. Do not raise timeouts and do not weaken the RBAC assertions.
6. **Re-run full Vitest** and confirm the transaction-timeout flake does not recur on a machine
   that is not paging.
7. **Then Gate A**, and only if it passes untouched, **Gate B on the same SHA**.
8. **Confirm Pilot Customer #1's tracker provider** — likely Cartrack, but verify. Then work
   `docs/integrations/CARTRACK_ONBOARDING.md` sections 2 and 3 with the customer.
9. **Obtain tracker API access, credentials and the asset-to-registration mapping.**
10. **Obtain pilot driver/vehicle/site/user data** (item 27).
11. **Decide facial verification for the pilot:** approve a provider and region, obtain
    credentials, agree the driver consent/notice process, then run physical-device liveness tests.
12. **Decide the OCR provider**, obtain credentials, and test 30–50 representative real documents.
13. **Configure PayFast sandbox** credentials and a public `notify_url`; run one sandbox
    transaction end to end.
14. **Choose the transactional email provider** for password reset and invoices.
15. **Approve the Render/Supabase/R2 production environment**, then deployment.
16. **Run customer UAT**, train Security/Dispatch/Admin/Owner, then one controlled real departure
    and return before the pilot opens.
