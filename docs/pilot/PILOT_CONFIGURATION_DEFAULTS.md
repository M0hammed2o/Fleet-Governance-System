# Pilot Configuration Defaults — Recommended Starting Values

| | |
|---|---|
| Prepared | 2026-09-14, against commit `6ae53c5` |
| Status | Recommendations for Pilot Customer #1. **Every value is a starting point** to be confirmed by the customer's authorised representative and reviewed after pilot week 2. |
| Verification | "Code default" columns were read directly from source (files cited per section). Recommended values are GenBridge judgement, not tested outcomes. No runtime check was run while writing: the host was memory-constrained. |
| Legal note | Where road-traffic rules are mentioned, they are context for the customer's own policy, not legal advice. The customer's compliance owner confirms final values. |

Confidence labels used below: **Verified** = read from source at `6ae53c5`. **Recommendation** = proposed pilot value. **Likely** = strong basis but not confirmed against an authoritative current source.

---

## 1. Departure inspection

**Engine facts (Verified, `prisma/schema.prisma` `InspectionItem`; `src/lib/repositories/gate-event-repository.ts`):**

- Item response types: `CHECK` (OK/Problem, plus N/A and "Can't verify"), `READING` (value + unit), `TEXT`.
- `direction`: `BOTH` (default) / `DEPARTURE` / `RETURN`.
- `cadenceType`: `EVERY_MOVEMENT` (default) / `TIME_INTERVAL` / `DISTANCE_INTERVAL` / `TIME_OR_DISTANCE_INTERVAL`, measured per item against that vehicle's last completion of the same item.
- `evidenceRequirement`: `NEVER` / `ON_PROBLEM` (default) / `ALWAYS`.
- Any `FAIL` raises an exception at `defaultExceptionSeverity`, or **MEDIUM** if none is set.
- Supervisor review is mandatory before clearance when `requiresSupervisorApprovalOnFail` is true **or** severity is HIGH/CRITICAL.
- `performedByRoleHint` is **informational only** and is not enforced.

**Recommended departure template** (design target: routine completion under 5 minutes, about 9 taps plus 2 readings when nothing is wrong):

| # | Section | Item | Type | Direction | Cadence | Evidence | Severity on FAIL | Supervisor on FAIL |
|---|---|---|---|---|---|---|---|---|
| D1 | DRIVER_AUTHORISATION | Driver matches approved movement | CHECK | BOTH | Every movement | ON_PROBLEM | CRITICAL | Yes (automatic) |
| D2 | VEHICLE_IDENTITY | Registration matches approved movement | CHECK | BOTH | Every movement | ON_PROBLEM | CRITICAL | Yes (automatic) |
| D3 | OPERATIONAL_INFO | Odometer reading | READING (km) | BOTH | Every movement | NEVER | — (reading) | — |
| D4 | OPERATIONAL_INFO | Fuel level | READING (%) | BOTH | Every movement | NEVER | — (reading) | — |
| D5 | EXTERIOR_CONDITION | No new visible body damage | CHECK | BOTH | Every movement | ON_PROBLEM | MEDIUM | No |
| D6 | LIGHTS | Head, brake and indicator lights working | CHECK | DEPARTURE | Every movement | ON_PROBLEM | HIGH | Yes (automatic) |
| D7 | TYRES_WHEELS | Tyres visually safe (no flat, bulge or exposed cord) | CHECK | BOTH | Every movement | ON_PROBLEM | HIGH | Yes (automatic) |
| D8 | LOAD_VERIFICATION | Load / seal matches approved cargo summary | CHECK | DEPARTURE | Every movement | ON_PROBLEM | HIGH | Yes (automatic) |
| D9 | LOAD_VERIFICATION | Delivery note / trip document captured | CHECK | DEPARTURE | Every movement | ON_PROBLEM | MEDIUM | No |
| D10 | DRIVER_AUTHORISATION | Licence disc / driver documents valid (from Document Centre) | CHECK | DEPARTURE | Every movement | ON_PROBLEM | per §4 rule | per §4 rule |

Notes:
- Keep the routine checklist **at 10 items or fewer**. Put anything else on an interval cadence (see §3) so it drops out of the routine flow.
- Do not use `ALWAYS` evidence on routine items. It turns every gate pass into a photo session and defeats the 5-minute target and the storage policy.

## 2. Return inspection

| # | Section | Item | Type | Direction | Cadence | Evidence | Severity on FAIL | Supervisor on FAIL |
|---|---|---|---|---|---|---|---|---|
| R1 | VEHICLE_IDENTITY | Registration matches movement | CHECK | BOTH (shared with D2) | Every movement | ON_PROBLEM | CRITICAL | Yes |
| R2 | OPERATIONAL_INFO | Odometer reading | READING (km) | BOTH (shared with D3) | Every movement | NEVER | — | — |
| R3 | OPERATIONAL_INFO | Fuel level | READING (%) | BOTH (shared with D4) | Every movement | NEVER | — | — |
| R4 | EXTERIOR_CONDITION | No new visible body damage since departure | CHECK | BOTH (shared with D5) | Every movement | ON_PROBLEM | MEDIUM | No |
| R5 | TYRES_WHEELS | Tyres visually safe | CHECK | BOTH (shared with D7) | Every movement | ON_PROBLEM | HIGH | Yes |
| R6 | LOAD_VERIFICATION | Returned load / seal / empty as expected | CHECK | RETURN | Every movement | ON_PROBLEM | HIGH | Yes |
| R7 | OPERATIONAL_INFO | Keys, cards and equipment returned | CHECK | RETURN | Every movement | NEVER | LOW | No |

Return readings feed reconciliation. Code defaults for the discrepancy thresholds are in §5.

## 3. Tyre checks

| Check | Recommended configuration | Rationale |
|---|---|---|
| **Tyre visual** | Items D7/R5: `CHECK`, `BOTH`, `EVERY_MOVEMENT`, `ON_PROBLEM`, HIGH, supervisor on fail | A guard can judge flat, bulge or exposed cord in seconds. Anything more detailed does not belong at the gate every trip. |
| **Full tyre check** | Separate items in `TYRES_WHEELS`: "Tread depth per position" `READING` (mm) and "Tyre condition per position (cuts, uneven wear, valve caps)" `CHECK`. Direction `DEPARTURE`, cadence `TIME_OR_DISTANCE_INTERVAL`, **7 days or 2,000 km, whichever comes first**, evidence `ON_PROBLEM`, severity HIGH, supervisor on fail. Performed by fleet staff (use `performedByRoleHint` = "Fleet and GPS Manager"). | Recommendation. Drops out of the routine guard flow except when due. |
| Tread threshold guidance | Mark FAIL at **≤ 1.6 mm** (a buffer above a 1 mm legal minimum). | **Likely:** the South African legal minimum tread depth for most vehicles is 1 mm; confirm with the customer's fleet policy. The system does **not** evaluate the reading automatically. The inspector chooses FAIL, so the threshold must be in guard/fleet training. |

## 4. Document reminders and expiry rules

**Engine facts (Verified):**
- Reminder milestones `DEFAULT_DOCUMENT_EXPIRY_REMINDER_MILESTONES = [30, 14, 7, 1, 0]` (`src/lib/documents/expiry-rules.ts`)
- Governance setting `DOCUMENT_EXPIRY_WARNING_DAYS` = 30 (range 1–180)
- Expired-document actions: `WARN` / `REQUIRE_SUPERVISOR_APPROVAL` / `BLOCK_CLEARANCE`. With no rule, an expired document never blocks.

| Setting | Recommended pilot value |
|---|---|
| Reminder milestones | Keep **30 / 14 / 7 / 1 / 0** |
| Warning window | Keep **30 days** |
| `DRIVER_LICENCE` expired | `BLOCK_CLEARANCE` |
| `PDP` expired (drivers who require one) | `BLOCK_CLEARANCE` |
| `VEHICLE_LICENCE` expired | `REQUIRE_SUPERVISOR_APPROVAL` |
| `ROADWORTHY_CERTIFICATE` expired (where applicable) | `REQUIRE_SUPERVISOR_APPROVAL` |
| `INSURANCE` expired | `REQUIRE_SUPERVISOR_APPROVAL` |
| `SERVICE_INVOICE`, `FUEL_RECEIPT`, `OTHER` | No rule (records, not permits) |

These are **Recommendations**. Driving without a valid licence or PrDP is the clearest safety and legal exposure, so those block. Vehicle-side documents escalate so a supervisor can make an operational decision rather than strand a vehicle. The customer's compliance owner confirms.

## 5. Governance thresholds, stop/dwell and reconciliation

Source: `GOVERNANCE_SETTING_DEFAULTS` in `src/lib/repositories/governance-settings-repository.ts` (Verified).

| Key | Code default | Allowed range | Recommended pilot value | Why |
|---|---|---|---|---|
| `STOPPED_DWELL_MINUTES` | 15 min | 1–480 | **20 min** for weeks 1–2, then review and tune toward 15 | Reduce alert noise until approved stops and geofences are complete. A single zero-speed sample never triggers this; continuous readings are required. |
| `LATE_RETURN_TOLERANCE_MINUTES` | 0 min | 0–1440 | **30 min** | 0 flags a return one minute late. Pilot traffic, fuel stops and gate queues make that noisy. |
| `ODOMETER_VARIANCE_TOLERANCE_PERCENT` | 15 % | 0–200 | Keep **15 %** | |
| `FUEL_DROP_THRESHOLD_PERCENT` | 75 % | 1–100 | **40 %** | Recommendation. 75 % only catches near-empty tank events. 40 % is a more useful review signal for delivery fleets, but review it against the fleet's normal trip lengths. |
| `TRACKER_RETURN_TIME_VARIANCE_MINUTES` | 15 min | 1–240 | Keep **15 min** | |
| `TRACKER_ODOMETER_VARIANCE_KM` | 5 km | 0–500 | **10 km** | Tracker odometers commonly drift from dashboard odometers. Tighten after the week-2 baseline. |
| `TRACKER_BACKFILL_WINDOW_HOURS` | 48 h | 1–336 | Keep **48 h** | |
| `DOCUMENT_EXPIRY_WARNING_DAYS` | 30 days | 1–180 | Keep **30 days** | |

Stop/dwell violation types raised by live tracker evaluation (Verified, `src/lib/telematics/geofence-engine.ts`): `STOPPED_BEYOND_DWELL_LIMIT`, `STOPPED_DURING_ACTIVE_DELIVERY`, `ENGINE_OFF_DURING_ACTIVE_DISPATCH`. They only produce data once a real tracker adapter is live (see `TRACKER_ACTIVATION_CHECKLIST.md`).

## 6. Driving Risk and governance analytics alerts

Source: `DEFAULT_ANALYTICS_RULES` in `src/lib/repositories/analytics-rule-repository.ts` (Verified). Indicators are calculated by the daily `analytics.calculateIndicators` job, so **alert latency is up to one job interval**. They are review prompts, not findings of negligence.

| Rule | Code default | Recommended pilot value |
|---|---|---|
| `SPEEDING` | ≥3 readings above **120 km/h** in 14 days, HIGH, 3-day cooldown | **100 km/h** for a light-vehicle fleet. If the fleet includes heavy goods vehicles, use **85 km/h**. The threshold is tenant-wide (one value), so mixed fleets need a compromise or a policy decision. **Likely:** SA general limits are 120 km/h on freeways, and goods vehicles above 9,000 kg GVM are limited to 80 km/h. Readings are tracker samples; the engine has no road speed-limit data. |
| `EXCESSIVE_IDLING` | ≥3 idle periods > **15 min** in 14 days, LOW | Keep **15 min**; raise to 20 min if refrigerated units idle by design |
| `AFTER_HOURS_DRIVING_ACTIVITY` | ≥3 in 14 days outside **06:00–20:00**, MEDIUM | Set to the customer's real operating hours (import `operating_hours.csv`) |
| `OUTSIDE_EXPECTED_OPERATING_HOURS` (gate activity) | ≥3 in 30 days outside 06:00–20:00, LOW | Same hours as above |
| `REPEATED_VEHICLE_EXCEPTIONS` / `REPEATED_DRIVER_EXCEPTIONS` / `REPEATED_INSPECTION_FAILURES` | ≥3 in 30 days, MEDIUM | Keep |
| `REPEATED_GATE_OVERRIDES` | ≥3 in 30 days, HIGH | Keep |
| `REPEATED_LATE_RETURNS` | ≥3 in 60 days, MEDIUM | Keep (depends on §5 late-return grace) |
| `UNUSUALLY_LONG_MOVEMENTS` | ≥2 movements > **24 h** in 30 days | Set to the customer's longest normal trip + 25 % |
| `MISSING_RETURN_RECONCILIATIONS` | ≥2 in 30 days, HIGH | Keep |
| `REPEATED_DATA_INCONSISTENCIES` | ≥3 in 60 days, HIGH | Keep |
| `SITE_EXCEPTION_CONCENTRATION` | ≥10 in 30 days (min sample 10) | Keep |
| `SUDDEN_EXCEPTION_INCREASE` | +100 % vs prior 30 days (min sample 3) | Keep |
| **Harsh braking / acceleration / cornering** | **Not implemented** (deliberately; requires trusted provider events) | Show as *unavailable*. Do not promise these to the customer. |

## 7. Tracker offline alerts

**Engine facts (Verified):**
- In-app notice `TRACKER_UNAVAILABLE` appears when a vehicle has `gpsStatus = INACTIVE` or **no** last communication recorded (`src/lib/notifications/tenant-notices.ts`). There is **no configurable "offline for more than X minutes" live rule**.
- Batch rule `TRACKER_STALE_OR_UNAVAILABLE`: latest communication missing or older than **24 h**, LOW, 3-day cooldown, evaluated by the daily analytics job.

| Setting | Recommended pilot value |
|---|---|
| `TRACKER_STALE_OR_UNAVAILABLE.staleDataHours` | **12 h**. Detection still runs daily, so this widens coverage but does not reduce latency. |
| WhatsApp for tracker unavailable | **Off** during the pilot (in-app only). A tracker outage is not an operational emergency and would dominate WhatsApp volume. |
| Gap to disclose | Real-time tracker-offline alerting is **not** available in V1 |

## 8. Blocking, warning and escalation rules

**Engine facts (Verified):** exception outcome actions are `WARNING`, `MANUAL_REVIEW`, `SUPERVISOR_APPROVAL`, `WORKSHOP_LOCKOUT`, `SECURITY_HOLD`, `DENIED`, `CLEARED_WITH_OBSERVATION`. The **blocking** outcomes are `WORKSHOP_LOCKOUT`, `SECURITY_HOLD` and `DENIED`. A gate event in `SUPERVISOR_REVIEW` cannot be cleared directly; the exception must be resolved first, and the raising officer cannot self-approve.

| Situation | Recommended outcome |
|---|---|
| Driver or vehicle identity mismatch | CRITICAL → supervisor review → `DENIED` or `SECURITY_HOLD` |
| Load/seal mismatch on departure | HIGH → supervisor review → `SECURITY_HOLD` until resolved |
| Lights or tyres unsafe | HIGH → supervisor review → `WORKSHOP_LOCKOUT` |
| New body damage, vehicle driveable | MEDIUM → photo required → `CLEARED_WITH_OBSERVATION` |
| Missing delivery document | MEDIUM → `MANUAL_REVIEW` (dispatch to resolve) |
| Expired licence / PrDP | Blocked by document rule (§4) |
| Expired vehicle licence / roadworthy / insurance | Supervisor approval (§4) |
| Keys/equipment not returned | LOW → `WARNING` |
| Driving Risk indicator | Review in analytics; no automatic gate block |
| Usage at or above 100 % of allowance | **Never blocks** gate or evidence workflows; warning and overage state only |

## 9. In-app vs WhatsApp routing

**Engine facts (Verified):**
- In-app notices are built per user from role permissions.
- WhatsApp goes to **one tenant business number**, routed per **category**. There is no per-severity, per-milestone, per-user or quiet-hours routing.
- A category is only sent if it is enabled by the tenant **and** listed in `approvedTemplateCategories`, which is empty by default.
- No real WhatsApp provider is connected.

| Category | In-app | WhatsApp (pilot recommendation) | Reason |
|---|---|---|---|
| `MOVEMENT_AWAITING_APPROVAL` | Yes | **Yes** | Time-critical; vehicle waiting at gate |
| `VEHICLE_DEFECT` | Yes | **Yes** | Safety / vehicle blocked |
| `OVERDUE_RETURN` | Yes | **Yes** | Time-critical |
| `VEHICLE_POLICY_VIOLATION` | Yes | **Yes** | Unauthorised movement / serious mismatch |
| `UNEXPECTED_STOP` | Yes | **Yes, only after** geofences are complete and dwell is tuned (§5) | Otherwise noisy |
| `DOCUMENT_EXPIRING` | Yes | **Yes** | Low volume. Note that all milestones are sent; per-milestone WhatsApp filtering does not exist. |
| `TRACKER_UNAVAILABLE` | Yes | No | Noise; not an emergency |
| `GOVERNANCE_INDICATOR` | Yes | No | Needs context; review in product |
| `INVESTIGATION_ASSIGNED` | Yes | No | Sensitive; keep inside the access-controlled product |
| `GATE_EXCEPTION` | Yes | Not in the WhatsApp default category list | |

Recommended WhatsApp allowance for the pilot: keep the platform default (**200 messages/month**) and review actual volume weekly.

## 10. Media, storage and retention (summary)

Full detail: `STORAGE_MEDIA_POLICY.md` and `BACKUP_RETENTION_RUNBOOK.md`.

| Setting | Code value (Verified) | Recommendation |
|---|---|---|
| Routine evidence | `ON_PROBLEM` default, no routine video | Keep |
| Image upload limit | 25 MB pre-compression; stored as WebP ≤1920 px, q78 | Keep |
| Video | ≤60 s capture, ≤200 MB upload; **not transcoded** server-side in V1 | Use video only for incidents |
| Active storage allowance | 25 GiB (platform-wide) | Keep |
| Retention per media category | **365 days** (`DEFAULT_RETENTION_DAYS`) | **Mismatch** with the 18-month target. Configure **548 days** per category after legal sign-off. |

---

## 11. Commercial configuration review

Target terms (founder-confirmed 2026-09-17, replacing the earlier R129/R79 vehicle and user fees):
R3,999 base/month · 5 included users · **R199/active vehicle/month** · **R99/additional billable user/month** ·
25 GB included storage · 100 GB included monthly transfer.

Worked example: 25 vehicles + 8 users = R3,999 + (25 × R199) + (3 × R99) = **R9,271/month** before VAT.

Tracker hardware, tracker subscriptions and tracker API data-access charges are **not** GenBridge costs
and are **not** included in the R199: the customer pays Ctrack / Netstar / Powerfleet-MiX directly. There
is no telematics pass-through charge on a GenBridge invoice.

### 11.1 Where pricing comes from (Verified)

1. A tenant's `TenantPricingAgreement` effective at the billing date, if one exists. User fields are inherited from platform pricing at creation when omitted.
2. Otherwise the latest `PlatformPricingVersion` with `effectiveFrom <= billing date`.
3. Otherwise the `PlatformBillingSettings` singleton's defaults.

Storage, transfer, OCR and WhatsApp allowances come **only** from `PlatformBillingSettings`. They are not per-tenant or versioned.

### 11.2 Result per term

| Term | Target | Schema default (Verified) | Status |
|---|---|---|---|
| Base fee | R3,999 | `defaultBaseFeeMinorUnits = 399900` | Matches |
| Included users | 5 | `defaultIncludedUsers = 5` | Matches |
| Per-vehicle fee | R199 | `defaultPerVehicleFeeMinorUnits = 19900` (migration `20260917130000_pricing_r199_r99`) | Matches in code; **not applied to any existing database row** — the migration changes the column default only |
| Additional user fee | R99 | `defaultPerUserFeeMinorUnits = 9900` (same migration) | Matches in code; **not applied to any existing database row** |
| Included storage | 25 GB | `defaultIncludedStorageBytes = 26843545600` (= 25 **GiB**, 1024-based) | Matches in intent. The unit is binary GiB (about 26.8 decimal GB). The code is consistently 1024-based; state "GB" in contracts as 1024-based or accept the small difference. |
| Included transfer | 100 GB | `defaultIncludedTransferBytes = 107374182400` (= 100 GiB) | Value matches, but **transfer is not metered**. The Usage page reports it as unavailable ("not yet instrumented"). The allowance cannot be monitored or enforced in V1. |

### 11.3 Mismatches found

Live status and pilot classification for these and later findings are tracked in `PILOT_READINESS_MISMATCH_REGISTER.md` (M1 → R-01, M2–M4 → R-02, M5 → R-04, M6 → R-16). The table below is the original 2026-09-14 commercial review record.

| # | Where | Finding | Impact | Action taken |
|---|---|---|---|---|
| M1 | `prisma/seed.ts` lines 436–437 | On **creation** of the platform settings row, the seed sets `defaultBaseFeeMinorUnits: 199_900` and `defaultPerVehicleFeeMinorUnits: 29_900` (R1,999 / R299), overriding the correct schema defaults. It uses `update: {}`, so existing databases are unaffected. | Any **freshly seeded** database (new dev, demo or staging) would invoice R1,999 + R299/vehicle. Production is unaffected **if** it is never seeded with this script: `getPlatformBillingSettings()` auto-creates the row with the correct schema defaults. | **Fixed** in commit `889e693` after founder confirmation of R3,999 + R129/vehicle (2026-09-14): the seed now sets `399_900` / `12_900`. A fresh seed run to confirm is still blocked during the low-RAM period. |
| M2 | `BILLING_AND_SUBSCRIPTIONS.md` lines 11–12, 37, 56–57 | Documents R1,999 base / R299 per vehicle and a R6,484 worked example | Misleading internal and commercial documentation | **Fixed** (same commit as this document): terms updated; worked example now 15 vehicles, ≤5 users → R3,999 + 15 × R129 (R1,935) = **R5,934.00 excl. VAT**, matching the DB test `tests/billable-vehicle-repository.test.ts` (`593_400`). |
| M3 | `PRODUCT_REQUIREMENTS.md` lines 169, 175 | States default R1,999 / R299 and the R6,484 example | Stale requirements record | **Fixed** (same commit) |
| M4 | `tests/billing-money.test.ts` | Pure-arithmetic tests use R1,999/R299 inputs and call them the "approved worked example" | No functional impact (explicit inputs); misleading naming only | **Fixed:** test title and comment relabelled; inputs and assertions unchanged; 8/8 pass. |
| M5 | Storage/transfer add-ons | The mandate lists managed-storage add-ons (100 GB R199, 250 GB R349, 500 GB R599, 1 TB R999) and transfer add-ons (+100 GB R149, +250 GB R299, +500 GB R499, +1 TB R799). **Neither exists in code.** The only tiers in code are `ARCHIVE_PRICING_TIERS` (`src/lib/retention/archive-pricing.ts`): archive ≤100 GB R149 (R1,500/yr), ≤250 GB R299 (R3,000/yr), ≤500 GB R499 (R5,000/yr), ≤1 TB R899 (R9,000/yr). These match neither list. | Add-on quotes cannot be produced from the system; archive tier prices conflict with the mandate's price points. | Reported. Pricing decision needed from Mohammed before any add-on is sold. |
| M6 | Live database state | Effective pricing on any existing database depends on `PlatformPricingVersion` rows and the stored settings row, not on schema defaults. | Local dev DB only (read-only check, 2026-09-14): settings row matches target; **0** `PlatformPricingVersion` rows; **28** `TenantPricingAgreement` rows at R1,999/R299 — 22 on `e2e-billing-*` test tenants and 6 on the `acme-logistics` demo tenant, all created by `e2e/billing-workflow.spec.ts`; **none** on the pilot tenant. | Test contamination of the dev DB, not a provisioning defect. **Before pilot billing:** re-run the same read-only check on the pilot database and confirm no agreement overrides the target terms. |
