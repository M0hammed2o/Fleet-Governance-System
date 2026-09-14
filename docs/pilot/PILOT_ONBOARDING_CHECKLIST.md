# Pilot Onboarding Checklist — Pilot Customer #1

| | |
|---|---|
| Prepared | 2026-09-14, against commit `6ae53c5` |
| Status | Draft for use with Pilot Customer #1. Nothing in this checklist has been executed against a real tenant. |
| Verification | Built from repository inspection only (schema, import templates, repositories). No runtime check was run while this was written: the host was memory-constrained. |
| Related | `PILOT_CONFIGURATION_DEFAULTS.md`, `TRACKER_ACTIVATION_CHECKLIST.md`, `PILOT_UAT_PLAN.md`, `BACKUP_RETENTION_RUNBOOK.md`, root `PILOT_ONBOARDING_AND_UAT.md` (synthetic-data onboarding and go/no-go), `pilot/import-templates/*.csv` |

## How to use this checklist

Each row gets an **Owner** (named person, customer or GenBridge side), a **Status** (`Not started` / `Requested` / `Received` / `Loaded` / `Verified` / `Blocked`) and an **Evidence** reference (ticket, signed form, screenshot, import dry-run output). A row is only `Verified` when someone other than the person who loaded the data has checked it in the product.

Do not store customer personal data, credentials or signed documents in this repository. Record where the evidence lives (approved document store), not the evidence itself.

Bulk data is loaded from the CSV templates in `pilot/import-templates/`. Always run `npm run pilot:import:dry` and `npm run pilot:imports:validate` against the prepared files before any real import, and keep the dry-run output as evidence.

---

## 0. Pre-engagement (blocks everything below)

| # | Item | Needed from | Status | Evidence |
|---|---|---|---|---|
| 0.1 | Signed pilot agreement naming scope, duration, sites in scope and success criteria | Customer + GenBridge | | |
| 0.2 | Operator/processing agreement (POPIA) covering fleet, driver, tracker, image/video and document data | Customer + GenBridge legal | | |
| 0.3 | Customer's Information Officer (name, contact) and GenBridge's Information Officer confirmed | Customer + GenBridge | | |
| 0.4 | Customer's authorised representative for configuration decisions (who can approve thresholds, blocking rules, retention) | Customer | | |
| 0.5 | Employee/driver privacy notice confirmed. The customer must inform drivers and staff about gate inspections, photo/video evidence, vehicle tracking, and facial verification if used. | Customer (HR/legal) | | |
| 0.6 | Decision recorded on **facial verification**: used or not used. If used, biometric processing consent/lawful basis is documented; see root `FACIAL_VERIFICATION_SECURITY_AND_POPIA.md`. | Customer + GenBridge | | |
| 0.7 | Pilot commercial terms recorded (see `PILOT_CONFIGURATION_DEFAULTS.md` → Commercial configuration review) | GenBridge | | |

## 1. Tenant / company

The tenant is created once per customer. Fields below map to the `Tenant`, `TenantBillingProfile` and onboarding records.

| # | Item | Notes / system behaviour | Status | Evidence |
|---|---|---|---|---|
| 1.1 | Registered company name and trading name | | | |
| 1.2 | Workspace slug (short, lowercase, unique) | Used in login and URLs; cannot collide with another tenant | | |
| 1.3 | Company registration number, industry | Optional fields on `Tenant` | | |
| 1.4 | Time zone | Default `Africa/Johannesburg`. All timestamps are stored in UTC and rendered in this zone. Operating-hours rules and after-hours Driving Risk depend on it. | | |
| 1.5 | Currency | Default `ZAR` | | |
| 1.6 | Operational contact (name, email, phone) | | | |
| 1.7 | Billing profile: registered business name, billing email, accounts contact, VAT number (if any), postal address | Entered by the customer's Accountant/Finance role at Billing → Profile | | |
| 1.8 | Self-approval of movements | `allowSelfApproveMovement` defaults to **false** (a requester cannot approve their own movement). Keep false for the pilot unless the customer explicitly and in writing accepts the control weakness. | | |
| 1.9 | Negotiated pricing agreement, if the pilot price differs from platform defaults | Platform Administrator creates a `TenantPricingAgreement`. Omitted user-pricing fields inherit the platform defaults at creation time. | | |

## 2. Sites

Template: `pilot/import-templates/sites.csv` → `tenant_slug,site_code,name,address`
Operating hours: `pilot/import-templates/operating_hours.csv` → `tenant_slug,site_code,day_of_week,opens_at,closes_at`

| # | Item | Notes | Status | Evidence |
|---|---|---|---|---|
| 2.1 | List of every depot/yard/branch in pilot scope with a stable site code | Keep codes short and permanent. Renaming a code later breaks the mapping to historical imports. | | |
| 2.2 | Physical address per site | | | |
| 2.3 | Operating hours per site and day | Feeds "activity outside expected operating hours" review. Hours outside this window are flagged for review, not treated as misconduct. | | |
| 2.4 | Approved stopping locations / geofences (customer yards, fuel stops, customer delivery points) | Configured at Admin → Geofences. Needed before stop/dwell alerts are meaningful. | | |
| 2.5 | Site manager contact per site | For escalation (section 12) | | |

## 3. Gates

Template: `pilot/import-templates/gates.csv` → `tenant_slug,gate_code,site_code,name,direction`

| # | Item | Notes | Status | Evidence |
|---|---|---|---|---|
| 3.1 | Every controlled entry/exit point per site, with a stable gate code | | | |
| 3.2 | Direction each gate handles (entry, exit or both) | | | |
| 3.3 | Guard shift pattern per gate (hours staffed, number of guards per shift) | Determines Gate Security Officer user count and device count | | |
| 3.4 | Network coverage at each gate confirmed (mobile data or Wi-Fi signal where the guard stands) | **V1 gate flow is online-only.** A gate with no reliable connectivity cannot run the digital inspection. Record a fallback procedure. | | |
| 3.5 | Device per gate (Android phone/tablet): number, make/model, Android version, serial or asset tag, who enrols and holds it; charging point, weather protection, lighting for night photos | See root `PILOT_DEVICE_SETUP_GUIDE.md`. Physical-device camera, keystore and deep-link behaviour is **not yet verified on hardware**; include the device checks MOB-01–MOB-10 in UAT. | | |

## 4. Vehicles

Template: `pilot/import-templates/vehicles.csv` → `tenant_slug,fleet_number,registration_number,vin,category`

| # | Item | Notes | Status | Evidence |
|---|---|---|---|---|
| 4.1 | Vehicle register: fleet number, registration number, VIN, category | Registration number is the key used by tracker mapping and gate lookups. It must match the licence disc exactly. | | |
| 4.2 | Make, model, year, colour (optional, helps guards identify vehicles) | Edited in Admin → Vehicles after import | | |
| 4.3 | Trailers identified separately | A gate event can record a trailer vehicle alongside the prime mover | | |
| 4.4 | Tyre layout per vehicle type (axles/positions) | Admin → Tyre configs. Needed for full tyre checks. | | |
| 4.5 | Vehicles currently off the road | Set operational status `WORKSHOP_LOCKOUT` or `SECURITY_LOCKOUT`. These remain **billable**; only `DECOMMISSIONED` or archived vehicles are excluded from the active-vehicle count. | | |
| 4.6 | Current odometer reading per vehicle | Required for distance-based inspection cadence and odometer reconciliation | | |
| 4.7 | Confirmed billable active-vehicle count for month one | Invoice line = active vehicles × per-vehicle fee | | |

## 5. Drivers

Template: `pilot/import-templates/drivers.csv` → `tenant_slug,employee_number,name,email,licence_class`

| # | Item | Notes | Status | Evidence |
|---|---|---|---|---|
| 5.1 | Driver register: employee number, full name, email (if any), licence class | | | |
| 5.2 | Driver ↔ vehicle assignments (standing or per-trip) | Admin → Assignments | | |
| 5.3 | Driver licence and PrDP (professional driving permit) copies with expiry dates | Loaded in Document Centre (section 8) | | |
| 5.4 | Facial enrolment, only if 0.6 approved | Enrolment requires the driver present with a supported device. Templates are encrypted (`BIOMETRIC_TEMPLATE_ENCRYPTION_KEY`). No production facial-verification provider has been selected; confirm with GenBridge before promising this feature. | | |
| 5.5 | Driver tracker tag / driver ID references, if the tracker supports driver identification | Optional; see `TRACKER_ACTIVATION_CHECKLIST.md` | | |

## 6. Users and roles

Templates: `users.csv` → `tenant_slug,email,name`; `role_assignments.csv` → `tenant_slug,email,role_name`; `departments.csv` → `tenant_slug,department_code,name`

| # | Item | Notes | Status | Evidence |
|---|---|---|---|---|
| 6.1 | Named user list with work email per person. No shared accounts. | Every action is audited against a named user. Shared logins destroy the audit trail. | | |
| 6.2 | Role per user (see role catalogue below) | | | |
| 6.3 | Separation of duties confirmed | A movement requester must not be its approver. A gate officer who raises an exception must not approve its supervisor review. HIGH/CRITICAL exceptions always require supervisor review. | | |
| 6.4 | At least **two** people able to approve movements and supervisor reviews per shift | Otherwise self-approval rules will stall operations when one approver is absent | | |
| 6.5 | Departments (optional) | | | |
| 6.6 | Billable user count confirmed | Users with status `ACTIVE` count toward billing. Default commercial terms include 5 users; each additional active user is billed per month. Suspend leavers promptly: suspended and invited users are not billed. | | |
| 6.7 | Mobile access list (who uses the Owner app, who uses the guard app) | See `PILOT_UAT_PLAN.md` personas | | |

**Role catalogue** (names as provisioned by the platform; confirm the final list with the customer):

| Role | Typical person | Main use |
|---|---|---|
| Company Administrator | Owner / operations director | Configuration, users, rules, thresholds |
| Dispatch and Logistics Officer | Dispatcher / office | Plans and submits movements; cannot approve own requests |
| Security Supervisor / Approving Manager | Shift supervisor / fleet manager | Approves movements, supervisor reviews, manual fallbacks |
| Gate Security Officer | Guard | Gate inspection, identity check, evidence capture |
| Fleet and GPS Manager | Fleet controller | Vehicles, drivers, documents, assignments, tracker mapping |
| Accountant / Finance and Compliance Officer | Finance | Billing, invoices, compliance document review |
| Internal Investigator / Auditor | Risk / internal audit | Investigations, audit log, evidence |
| Executive Viewer | Owner / executive | Read-only dashboards and analytics |
| External Auditor | Outside auditor | Restricted portal, only with an active case grant |

## 7. Tracker access

Full detail: `TRACKER_ACTIVATION_CHECKLIST.md`. Template: `tracker_mappings.csv` → `tenant_slug,registration_number,provider,provider_asset_reference`

| # | Item | Notes | Status | Evidence |
|---|---|---|---|---|
| 7.1 | Tracker provider name(s) and contract/account number | | | |
| 7.2 | Signed customer authorisation for GenBridge to access the tracker data | Required before any provider will issue API access | | |
| 7.3 | Vehicle ↔ tracker unit mapping (registration → provider asset reference) | One active mapping per vehicle. Corrections preserve history. | | |
| 7.4 | Vehicles **without** a tracker | These show "tracking unavailable". Absence of tracking is never treated as wrongdoing. | | |
| 7.5 | Provider API credentials issued into GenBridge's secret manager, never by email or chat | **Blocked today:** no real tracker adapter exists in the codebase (only a synthetic simulator). | | |
| 7.6 | Credential scope: **read-only** (or provider **sandbox**) access only, no write or command scopes; start with sandbox or synthetic data | GenBridge never connects live customer tracker credentials before review. Provider-specific list: `TRACKER_ACTIVATION_CHECKLIST.md` Part A. | | |

## 8. Documents

Document types supported: `DRIVER_LICENCE`, `PDP`, `VEHICLE_LICENCE`, `ROADWORTHY_CERTIFICATE`, `INSURANCE`, `SERVICE_INVOICE`, `FUEL_RECEIPT`, `OTHER`.

| # | Item | Notes | Status | Evidence |
|---|---|---|---|---|
| 8.1 | Driver licences with expiry dates | | | |
| 8.2 | PrDPs with expiry dates, for drivers who need them | | | |
| 8.3 | Vehicle licence discs with expiry dates | | | |
| 8.4 | Roadworthy / certificate of fitness with expiry dates, where applicable | | | |
| 8.5 | Insurance certificate(s) with expiry dates | | | |
| 8.6 | Expiry rule per document type: `WARN`, `REQUIRE_SUPERVISOR_APPROVAL` or `BLOCK_CLEARANCE` | Configured at Admin → Document rules. An expired document with no rule never blocks by itself. Recommended values: `PILOT_CONFIGURATION_DEFAULTS.md` §4. | | |
| 8.7 | Reminder milestones | Default 30 / 14 / 7 / 1 days before expiry, plus expiry day | | |
| 8.8 | OCR review responsibility (who confirms extracted fields) | OCR in V1 uses a **synthetic** provider only. Extracted values must be human-confirmed; no production OCR vendor is contracted. | | |

## 9. Inspection schedules

Configured at Admin → Inspection templates. Full recommended item list: `PILOT_CONFIGURATION_DEFAULTS.md` §1–§3.

| # | Item | Notes | Status | Evidence |
|---|---|---|---|---|
| 9.1 | Departure checklist agreed (items, order) | Each item has: section, response type (`CHECK` / `READING` / `TEXT`), direction (`BOTH` / `DEPARTURE` / `RETURN`), cadence, evidence requirement, severity on fail, supervisor-approval-on-fail | | |
| 9.2 | Return checklist agreed | | | |
| 9.3 | Tyre visual check (every movement) and full tyre check (interval) agreed | Cadence types: `EVERY_MOVEMENT`, `TIME_INTERVAL`, `DISTANCE_INTERVAL`, `TIME_OR_DISTANCE_INTERVAL` | | |
| 9.4 | Which failures block departure vs warn vs escalate | Any `FAIL` raises an exception (default severity MEDIUM). HIGH/CRITICAL or "requires supervisor approval" forces supervisor review before clearance. | | |
| 9.5 | Per-vehicle-category templates, if categories differ (e.g. LDV vs truck-tractor) | A template with no category applies to all vehicles | | |
| 9.6 | Routine check measured under 5 minutes in UAT | `FIVE_MINUTE_INSPECTION_UAT.md` | | |

## 10. Notification recipients

| # | Item | Notes | Status | Evidence |
|---|---|---|---|---|
| 10.1 | In-app recipients | In-app notices follow **role permissions**, not a separate recipient list. Confirm the right people hold approval, exception, compliance and telematics view permissions. | | |
| 10.2 | WhatsApp business number (one per tenant) and written opt-in | Admin → WhatsApp preferences. V1 sends to **one tenant number**, not to individual users. | | |
| 10.3 | WhatsApp categories wanted | Recommended routing: `PILOT_CONFIGURATION_DEFAULTS.md` §8 | | |
| 10.4 | WhatsApp provider/BSP activation | **Blocked today:** no WhatsApp Business provider is connected. Messages are not delivered. Templates: `WHATSAPP_NOTIFICATION_TEMPLATES.md`. | | |
| 10.5 | Billing email recipients | Billing email delivery is no-op until an email provider is selected | | |

## 11. Backup destination

Full detail: `BACKUP_RETENTION_RUNBOOK.md`. Configured at Admin → Backup configuration.

| # | Item | Notes | Status | Evidence |
|---|---|---|---|---|
| 11.1 | Customer decision: independent copy by manual monthly export (`BACKUP_RETENTION_RUNBOOK.md` §3.2), or none for the pilot | A GenBridge-managed archive is **not** available in V1: "archive" only changes a status, objects are not tiered, and add-on pricing is unresolved (`PILOT_CONFIGURATION_DEFAULTS.md` §11, M5) | | |
| 11.2 | Destination type: `SFTP` or `S3_COMPATIBLE` | One destination per tenant | | |
| 11.3 | Host/endpoint and remote path | | | |
| 11.4 | Credential reference: a pointer to the secret held in GenBridge's secret manager, never the secret itself | The UI never displays a saved credential reference back | | |
| 11.5 | Customer contact who verifies restores | Restore verification is a manual attestation recorded in the product | | |
| 11.6 | Real transfer activation | **Blocked today:** no real SFTP/S3 transfer adapter exists. Do not tell the customer backups are being delivered. | | |

## 12. Support and escalation contacts

| # | Item | Notes | Status | Evidence |
|---|---|---|---|---|
| 12.1 | Customer day-to-day pilot lead | | | |
| 12.2 | Customer after-hours operations contact (for blocked vehicles / gate outage) | | | |
| 12.3 | Customer IT contact (devices, Wi-Fi, email allow-listing) | | | |
| 12.4 | Customer Information Officer / privacy contact | | | |
| 12.5 | GenBridge pilot support owner (`PILOT_SUPPORT_OWNER`) and hours of cover | See root `PILOT_SUPPORT_AND_ESCALATION_GUIDE.md` | | |
| 12.6 | Severity definitions and response times agreed | | | |
| 12.7 | **Gate outage fallback**: paper/manual procedure if the app or network is unavailable, and how entries are back-captured | Mandatory, because V1 is online-only | | |
| 12.8 | Named UAT testers per persona: Owner, Office/Dispatch (plus a second approver), Security (at least 3 gate officers for the five-minute measurement), Mobile | Needed before `PILOT_UAT_PLAN.md` starts; each tester holds only their own role | | |
| 12.9 | Final pilot sign-off owner (customer authorised representative) and GenBridge sign-off owner | Signs `PILOT_UAT_PLAN.md` §8 and `FIVE_MINUTE_INSPECTION_UAT.md` §9 | | |

## 13. Governance thresholds

Template: `analytics_thresholds.csv` → `tenant_slug,rule_code,minimum_occurrence_count,evaluation_period_days`. Governance settings: Admin → Governance settings.

| # | Item | Notes | Status | Evidence |
|---|---|---|---|---|
| 13.1 | Driving Risk and governance rule thresholds agreed | `PILOT_CONFIGURATION_DEFAULTS.md` §6 | | |
| 13.2 | Stop dwell, late return grace, odometer/fuel tolerances agreed | `PILOT_CONFIGURATION_DEFAULTS.md` §5 | | |
| 13.3 | Retention period per media category agreed and signed off by the customer's legal owner | Code default is 365 days; the V1 target is 18 months. See `BACKUP_RETENTION_RUNBOOK.md`. | | |
| 13.4 | Deletion approvers: two named administrators (the initiator of a deletion request can never approve it) | **Automated deletion is disabled during the pilot** (`PILOT_READINESS_MISMATCH_REGISTER.md` R-07); names are still recorded now. | | |

## 14. Go-live gate

| # | Item | Status | Evidence |
|---|---|---|---|
| 14.1 | Import dry run clean for every CSV | | |
| 14.2 | Spot check: 10 random vehicles, 10 drivers, all gates visible and correct in product | | |
| 14.3 | UAT executed and signed (`PILOT_UAT_PLAN.md`) | | |
| 14.4 | Five-minute routine inspection accepted (`FIVE_MINUTE_INSPECTION_UAT.md`) | | |
| 14.5 | Guards trained on devices and fallback procedure | | |
| 14.6 | Known limitations disclosed to the customer in writing (online-only, no live tracker adapter, no WhatsApp or email delivery, no real backup transfer, synthetic OCR, automated deletion disabled, export download API-only; full list in `PILOT_READINESS_MISMATCH_REGISTER.md` §3) | | |
| 14.7 | Deployment runbook complete and release gates passed (`PILOT_DEPLOYMENT_RUNBOOK.md`) | | |
| 14.8 | Payment provider | **Not required for pilot activation.** No card or PSP details are collected; invoices are prepared manually. | | |
