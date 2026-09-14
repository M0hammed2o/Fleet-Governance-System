# Pilot Readiness Mismatch Register — Pilot Customer #1

| | |
|---|---|
| Last reviewed | 2026-09-14, at commit `65f0a6f` (plus this register's own commit) |
| Purpose | Single tracker of verified gaps between the V1 requirements / commercial model and the code, with a pilot decision for each. Supersedes the mismatch table in `PILOT_CONFIGURATION_DEFAULTS.md` §11.3 for status tracking. |
| Classes | **MUST** = must fix before pilot go-live · **LIMIT** = acceptable pilot limitation with explicit written disclosure and/or operational control · **V2** = post-pilot |
| Evidence labels | **Verified** = read in source at `65f0a6f` · **Author-tested** = tests run by the committing session, not re-run independently · **Reported** = stated by an earlier session, not re-verified |

## 1. Register

| ID | Item | Class | Status | Evidence | Required action / control |
|---|---|---|---|---|---|
| R-01 | `prisma/seed.ts` seeded R1,999 base + R299/vehicle | MUST | **Done** — `889e693` | Verified diff: seeds `399_900` / `12_900`; allowances left to schema defaults. A fresh seed run was not executed. | Confirm with one fresh seed in the high-RAM window. Never seed a pilot/production database (deployment runbook §4.1). |
| R-02 | Stale commercial docs (`BILLING_AND_SUBSCRIPTIONS.md`, `PRODUCT_REQUIREMENTS.md`, `tests/billing-money.test.ts` label) | MUST | **Done** — `208c315` | Verified content: R3,999 incl. 5 users, R129/vehicle, R79/extra user, 25 GiB / 100 GiB. Worked example 3,999 + 15 × 129 = **R5,934.00** (recomputed). Test change is label-only; inputs and assertions unchanged. | None |
| R-03 | 100 GB monthly transfer allowance is not metered | LIMIT | Open | Verified: Usage page reports transfer as "not yet instrumented". | Disclose that transfer is not measured or enforced in the pilot. Do not bill or warn on it. Meter before general launch. |
| R-04 | Storage/transfer add-on pricing and automation not implemented; `ARCHIVE_PRICING_TIERS` (R149/R299/R499/R899) conflict with the mandate's add-on prices | V2 | Open | Verified: tier prices are not displayed to customers (the storage dashboard shows only the tier label) and not invoiced (no-op billing hook). Archive only changes a status. | Do not sell add-ons or managed archive in the pilot. Founder confirms add-on prices, then implement. |
| R-05 | Retention default is 365 days; V1 target is 18 months | LIMIT | Open | Verified: `DEFAULT_RETENTION_DAYS = 365`. Changing a policy **does not move existing deletion dates**. | After written legal sign-off, configure **548 days** for all 10 media categories **before the first real evidence is captured** (backup runbook §4.2). Disclose. |
| R-06 | Customer-owned backup covers **media only**; structured tenant records are not exported, and no delivery provider exists | LIMIT (structured export: V2) | Open | Verified: `createExportRequest` selects media assets only; backup delivery has only a dev-console and a no-op provider. | Disclose that customer-owned backup is not operational. Structured records are protected by platform backups plus a tested restore. Manual media export is the interim option (backup runbook §3.2). Structured export is V2 unless Customer #1 contractually requires it. |
| R-07 | Deletion completion does not require verified backup success or restore verification | LIMIT | Open | Verified: `completeDeletionRequest` checks status, recovery window and per-item eligibility only. | **Deletion operationally disabled during the pilot:** `retention.completeDueDeletions` unscheduled; no deletion approvals for the pilot tenant (backup runbook §6.3). Fix before enabling deletion. |
| R-08 | Backup no-op provider reported `TRANSFERRED` when nothing was sent | MUST | **Fixed — pending independent verification** — `5ae718e` | Verified diff: `delivered: false` with explicit reason; restore attestation refused. Author-tested: backup-transfer-repository 10/10. | Re-run `tests/backup-transfer-repository.test.ts` independently. |
| R-09 | Deletion certificate issued even when storage refused to delete evidence | MUST | **Fixed — pending independent verification** — `2b04c1e` | Verified diff and 3 new tests (refusal, partial retry, overlapping request). Author-tested: retention-repository 40/40. | Re-run `tests/retention-repository.test.ts` independently. |
| R-10 | Document-expiry no-op provider returns `delivered: true` (default in production) | MUST | **Open** | Verified: `src/lib/documents/expiry-notification-provider.ts` still returns `delivered: true`; `tests/document-expiry-notification-repository.test.ts` asserts that behaviour. The repo's other no-op providers (investigation, billing email, auditor invitation, transactional email) already return `delivered: false`. | Change to `delivered: false` with a reason, update the one test to assert the honest behaviour, run that test file. Interim: leave document-expiry jobs unscheduled; in-app expiry warnings still work from document data. |
| R-11 | WhatsApp no-op provider returns `delivered: true`, so records become `SENT` and are metered | MUST | **Open (latent)** | Verified: still `delivered: true`. **Activation is possible**, but only by a direct database write to `approvedTemplateCategories`: no application code writes that field (only read). | Same fix pattern as R-10, with its test. Interim: never write `approvedTemplateCategories`; leave WhatsApp jobs unscheduled. |
| R-12 | Retention-notification no-op provider returns `delivered: true` | MUST | **Open** (found 2026-09-14) | Verified: `NoOpRetentionNotificationProvider` returns `delivered: true`; `RETENTION_NOTIFICATION_PROVIDER` defaults to no-op. | Same fix pattern as R-10. Interim: leave `retention.deliverNotifications` unscheduled. |
| R-13 | An approved deletion request cannot be cancelled or rejected: the 30-day "recovery window" is a delay, not an undo | LIMIT | Open (found 2026-09-14) | Verified: cancel and reject both require `PENDING_APPROVAL`; no code path leaves `APPROVED` except completion. Holds are re-checked at completion. | Covered by the R-07 control (no approvals during the pilot). Use legal/investigation hold to stop specific evidence. Add a cancel-during-recovery path before enabling deletion. |
| R-14 | No production bootstrap for the first Platform Administrator or customer tenant; pilot import tooling accepts only loopback dev/test databases | MUST | Open | Verified: `scripts/` contains demo and pilot seeders only. | Engineering provides a reviewed, audited one-off bootstrap and import procedure (deployment runbook §4.1). |
| R-15 | Configuration inventory gaps: variables read by code but missing from `CONFIGURATION_AND_SECRETS_INVENTORY.md` and/or `.env.example` | MUST | Open | Verified list in deployment runbook §3.6 (e.g. `BACKUP_MANIFEST_ENCRYPTION_KEY`, `PILOT_MODE`, `GIT_COMMIT`, `S3_*`). | Documentation/config update (names and classification only) before staging. |
| R-16 | Pricing on real databases can differ from defaults via `TenantPricingAgreement` / `PlatformPricingVersion` rows | MUST (verification) | Open | Reported (not re-verified): local dev DB has 0 pricing versions and 28 old-price agreements created by `e2e/billing-workflow.spec.ts`, including 6 on the `acme-logistics` demo tenant. The pilot database does not exist yet. | Run the read-only pricing check on the pilot database before the first invoice (deployment runbook §3.5). Clean or re-seed the demo database before any customer demo that shows invoices. |

## 2. Summary by class

| Class | Items |
|---|---|
| MUST — done | R-01, R-02 |
| MUST — fixed, pending independent verification | R-08, R-09 |
| MUST — open | R-10, R-11, R-12, R-14, R-15, R-16 |
| LIMIT (disclose / operational control) | R-03, R-05, R-06, R-07, R-13 |
| V2 | R-04, structured-record export part of R-06 |

## 3. Written disclosure to Pilot Customer #1 (draft)

During the pilot:
- The gate app works **online only**.
- Document text extraction is a **synthetic** assistant; people confirm every value.
- **Tracker** features are unavailable until a tracker provider is activated.
- **WhatsApp and email** notifications are not delivered; notices appear in the product.
- **Monthly data transfer** is not measured.
- **Customer-owned automated backup** is not active, and a customer export contains media files only. Your data is protected by GenBridge platform backups.
- **Automated deletion is disabled.** Retention periods are recorded now (548 days after your legal approval) and enforced after the pilot.
- Storage/transfer add-ons and managed archive are not offered.
- Invoices are prepared **manually**.

## 4. Related scope and release-gate notes

- `b467780` (tenant ↔ GenBridge Core organisation link, migration `20260914200000_tenant_platform_links`) was added during pilot preparation. It is additive, but it is a new feature and schema change; the release gate must include it (47 migrations). Author-tested only.
- `c77d23f` (AWS S3 provider): code complete against an emulator; cutover findings F1–F14 in `docs/architecture/AWS_MIGRATION_READINESS.md`. Not needed for the pilot if the pilot runs on `r2`.
- Every fix to R-10, R-11 or R-12 resets the release gate: two consecutive `npm run pilot:rc` passes are required on the final commit.
