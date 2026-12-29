# Remaining work (as of 2026-11-01)

Ordered by severity. "Demo impact" says whether it affects the Tuesday 3 November 2026 walkthrough.

## High

| # | Item | Why it matters | Demo impact |
|---|---|---|---|
| H1 | **Platform billing actions broken**: void / reissue / manual payment / resend look invoices up by the caller's own tenant (`invoice-repository.ts`, `payment-repository.ts:324`, `billing-email-repository.ts:123`), so a Platform Administrator always gets 404. | Invoicing cannot be administered from the platform side. | None unless invoicing is shown. Avoid the platform billing action buttons. |
| H2 | **Customer can mark own invoice paid**: the Accountant role holds `payment:CREATE` and the platform manual-payment route only checks that permission. | Segregation of duties. Fix together with H1 (route must require a platform permission and resolve the target tenant from the URL). | None. |
| H3 | **Full Vitest suite run once (1 321/1 322), the failure fixed and re-run** — but not re-run in full after the Fleet Map / trends code was added (those have their own new tests, 3/3). | Low residual risk. | Re-run `npm test` before merging to master. |
| H4 | **Resolved 2026-12-29: run, all 37 non-mobile tests pass; the 6 mobile-shell tests were not run.** Earlier note: Playwright e2e not run in this session; `e2e/navigation.spec.ts`, `e2e/phase18a-demo-workflow.spec.ts` and `e2e/customer-onboarding-journey.spec.ts` were updated for the new header/routes but not executed. 13 Playwright failures pre-existed (memory note, 9 unclassified). | Browser-level regressions. | Medium: rehearse the demo path manually (TUESDAY_DEMO_CHECKLIST). |

## Medium

| # | Item |
|---|---|
| M1 | Liveness defaults to `NOT_REQUIRED` when the client omits it; server never requires liveness PASSED before accepting MATCH (`validation/facial-verification.ts:38`). |
| M2 | Inspection result upsert and its audit write are not in one transaction; re-recording overwrites the previous outcome (history only in audit log). |
| M3 | Cargo register built 2026-12-29 (`/cargo`): lists trips with cargo, seal and the gate load checks. Still open: no seal-issue stock, no itemised manifest (see M10). |
| M4 | No CSV export for trips, gate events or inspections (vehicle list CSV exists on the Vehicles screen; audit CSV and analytics CSV/PDF exist). |
| M5 | Vehicle/driver *create* forms are minimal (registration + fleet no.; name + employee no.); full fields and body type are on the detail pages. |
| M6 | Telemetry: no tracker, weighbridge or TPMS integration configured, so live speed/location, axle loads and tyre pressures are unavailable (the UI says so). Trip progress is schedule-based. The demo tenant's positions are simulated and labelled. |
| M9 | No fuel-transaction, maintenance-cost or operating-cost data model: fleet cost trends cannot be shown. Workshop visits are trips + service-record documents without amounts. |
| M10 | No cargo-manifest model: cargo is the trip's approved-cargo text, references and seal. |
| M11 | No road routing: the Fleet Map draws illustrative straight-segment paths between towns (labelled). A routing provider would be needed for road-accurate tracks. |
| M12 | The vehicle master odometer is not updated from gate odometer readings (existing behaviour) — after a live trip the vehicle card lags; reconciliation has the correct km. |
| M13 | Map markers parked at the same depot overlap; pick them from the side-panel list. Marker clustering would help with larger fleets. |
| M7 | Seeded data still carries old names: platform tenant "Gate Fleet Governance — Platform" and invoice supplier trading name in `prisma/seed.ts` (appears on invoice PDFs). Change only with a deliberate data update. |
| M8 | Login throttling uses the client-spoofable `x-forwarded-for`; demo self-registration throttle counts failures only. |

## Low / design follow-ups

| # | Item |
|---|---|
| L1 | Apply the v0.3 card/typography components (beyond the re-pointed colour tokens, header and font) to Dispatch, Gate, Inspections and Admin screens. |
| L2 | v0.3 HANDOVER.md still states "review build v0.2 — not yet approved"; update the handover document to v0.3/approved. |
| L3 | Real map tiles for trips once a tracker provider is selected (prototype intentionally has none). |
| L4 | Upload licensed photos of the client's own vehicles (`/admin/vehicles/[id]` → photo) to replace category renders where wanted. |
| L5 | `gfg_session` cookie name and other internal `gfg`/"gate fleet" identifiers (not user-visible). |
