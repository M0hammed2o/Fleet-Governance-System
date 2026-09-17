# Pilot Deployment Runbook — Pilot Customer #1

| | |
|---|---|
| Prepared | 2026-09-14, against commit `5ae718e`; migration counts updated for `20260914200000_tenant_platform_links` (47 migrations). Reviewed at `65f0a6f`: release gate corrected to two consecutive passes (§4), first-environment bootstrap gap added (§4.1), configuration inventory gaps added (§3.6), pilot job schedule aligned with the deletion and false-success controls (§8). Updated 2026-09-15: §3.6 resolved (R-15), §4.1 bootstrap/import path defined (R-14), §10 blocked items refreshed. Open items: `PILOT_READINESS_MISMATCH_REGISTER.md`. |
| Audience | The GenBridge operator who performs the pilot release, and the approver |
| Status | **Procedure only. Nothing in this document has been executed.** No account, resource, DNS record, secret or deployment was created while writing it. |
| Authority | This runbook authorises nothing. Every production action needs explicit approval in the change record: target, blast radius, rollback and verified backup. |
| Related | `BACKUP_RETENTION_RUNBOOK.md`, `STORAGE_MEDIA_POLICY.md`, `PILOT_CONFIGURATION_DEFAULTS.md`, `docs/architecture/AWS_MIGRATION_READINESS.md`, root `OPERATIONS_RUNBOOK.md`, `STAGING_ENVIRONMENT_PLAN.md`, `JOB_MANIFEST.md`, `RELEASE_CHECKLIST.md` |

## 1. Decisions required first

| # | Decision | Options | Recommendation |
|---|---|---|---|
| D1 | Pilot hosting profile | **R**: Render + Supabase Postgres + object storage (a demo deployment was reached on this stack earlier, per `PILOT_V1_READINESS.md`). **A**: AWS af-south-1 — ECS Fargate + RDS PostgreSQL + S3 (target architecture). | **R for the pilot** if it can be made production-grade (§3) within the pilot date; **A** after the pilot, following `AWS_MIGRATION_READINESS.md`. The founder decides. |
| D2 | Evidence storage | `r2` (Cloudflare R2) or `s3` (AWS S3, af-south-1) | `s3` — already built, tested against an S3 emulator, enforces IAM-role credentials and KMS in production. On profile R it needs static keys, which production validation **rejects** for `s3` (§3.3). |
| D3 | Data residency | Where database, storage and backups physically live | South Africa (af-south-1) for real customer data; get POPIA sign-off for any other region |
| D4 | Domain | Customer-facing hostname | Dedicated subdomain; no cookie overlap with demo/staging |
| D5 | Release owner, approver, rollback owner | Named people | Two different people for release and approval |

**Blocker on D1/D2 (Verified in config validation):** in staging and production, `STORAGE_PROVIDER=s3` requires the IAM task role — `S3_ACCESS_KEY_ID` and `S3_ENDPOINT` are rejected. Profile R (Render) has no AWS task role. So profile R must use `r2` (static keys allowed), or S3 access must come from a mechanism the validator accepts. Changing that rule is a security decision; do not relax it to make a deploy pass.

## 2. External services checklist

| Service | Needed for pilot | V1 state | Owner action |
|---|---|---|---|
| Container hosting | Yes | Dockerfile verified earlier: multi-stage, non-root UID 1001, liveness `HEALTHCHECK` on `/api/health/live` | Create service per D1 |
| Managed PostgreSQL | Yes | Prisma, 47 migrations | Pooled runtime URL + direct migration URL, TLS required, automated backups/PITR on |
| Object storage | Yes | `r2` or `s3` provider | Private bucket, versioning, encryption, CORS only if presigned upload is enabled later |
| DNS + TLS | Yes | — | HTTPS only; `APP_BASE_URL` must be a non-local HTTPS URL (validated) |
| Secret manager | Yes | Secrets read from environment | Inject at deploy time; never bake into the image |
| Job scheduler | Yes | **No built-in scheduler.** Jobs are authenticated `POST /api/jobs/*` endpoints using `JOB_SCHEDULER_TOKEN` | External cron (Render cron job, EventBridge Scheduler, or an uptime-style caller) |
| Monitoring / uptime | Yes | `MONITORING_PROVIDER` adapter not wired to a vendor | Uptime check on `/api/health/live` and `/api/health/ready` at minimum; alert to the on-call phone |
| Email | No (pilot) | `noop` | Keep `noop`; notifications show in-app only |
| WhatsApp | No (pilot) | Channel exists; no approved Meta account | Keep disabled; disclose to customer |
| Tracker | No (pilot) | No live provider adapter | Keep `disabled`; see `TRACKER_ACTIVATION_CHECKLIST.md` |
| Payments | No (pilot) | No live PSP | Keep `noop`; invoice manually |

## 3. Configuration

Names are in `.env.example`. Values live only in the secret manager. Run `APP_ENV=production npm run production:check` against the real configuration; it must exit 0.

### 3.1 Always required in production (Verified validation rules)

| Variable | Rule |
|---|---|
| `APP_ENV` | `production` |
| `APP_BASE_URL` | Absolute, non-local HTTPS URL |
| `DATABASE_URL`, `DIRECT_DATABASE_URL` | Valid PostgreSQL URLs; not loopback; database name must not be marked test/dev/local |
| `DATABASE_SSL_MODE` | Must require TLS |
| `SESSION_SECRET`, `MEDIA_URL_SIGNING_SECRET`, `BIOMETRIC_TEMPLATE_ENCRYPTION_KEY`, `JOB_SCHEDULER_TOKEN` | Present, ≥ 32 characters, no placeholder markers. Generate each independently. |
| `STORAGE_PROVIDER` | `r2` or `s3`; `local` is rejected |
| `PAYMENT_PROVIDER`, email providers, `PASSWORD_RESET_DELIVERY`, `TELEMATICS_PROVIDER` | No `mock`, `dev-console` or synthetic values |
| `PAYFAST_*` (if `PAYMENT_PROVIDER=payfast`) | `PAYFAST_MERCHANT_ID`, `PAYFAST_MERCHANT_KEY` and `PAYFAST_PASSPHRASE` all present. Missing credentials fall back to the honest no-op, which refuses every payment rather than faking one. `PAYFAST_MODE=live` is refused unless `APP_ENV=production` |
| `PASSWORD_RESET_DELIVERY` | Leave unset for the pilot unless a real provider is configured. **Unset means self-service reset issues links nobody delivers** — users who cannot sign in need an administrator reset. See §3.4b |
| `DEMO_SELF_SERVICE_ENABLED` | Must not be enabled |

### 3.2 Storage — `r2`

`R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET_NAME` all required. Scope the R2 token to the one bucket with read, write and delete only.

### 3.3 Storage — `s3`

| Variable | Production rule |
|---|---|
| `S3_BUCKET` | Required |
| `S3_REGION` | Defaults to `af-south-1` |
| `S3_KMS_KEY_ID` | **Required** (customer-managed KMS key) |
| `S3_ENDPOINT`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` | **Must be empty**; credentials come from the task role |

### 3.4 Manual readiness confirmations

`DEPLOYMENT_TARGET`, `BACKUP_STRATEGY`, `BACKUP_LAST_RESTORE_TEST_AT`, `INFORMATION_OFFICER_CONFIRMED`, `PAIA_MANUAL_CONFIRMED`, `PILOT_APPROVED`, `PILOT_SUPPORT_OWNER`. These are statements made by people, not credentials. Set them only when the fact is true and recorded.

### 3.4a First credentials (R-24)

| Step | Action |
|---|---|
| First Platform Administrator | `scripts/bootstrap-platform-admin.ts` with `--confirm-database` and `--confirm-host`. It creates an **invitation**, not a password; the administrator sets their own password through `/accept-invitation`. |
| Pilot tenant administrator | `POST /api/platform/tenants/<id>/provision` returns a **one-time temporary password**. Hand it over in person or on a trusted channel. |
| First sign-in | The account can do nothing until it rotates that password on `/change-password`; every other API call returns `403 PASSWORD_CHANGE_REQUIRED`. |
| Lost credential | `POST /api/admin/users/<id>/reset-password` (`user:CONFIGURE`, own tenant, reason required): new one-time password, forced change, all that user's sessions revoked, audited. |
| Not available | Self-service forgot-password (needs an email provider). Plan for an administrator to be reachable during the pilot. |

### 3.5 Pricing check before the first invoice

Run the read-only check from `PILOT_CONFIGURATION_DEFAULTS.md` §11 (M6) on the pilot database. Expected: settings row at R3,999 base, 5 users, **R199/vehicle, R99/extra user; no `TenantPricingAgreement` on the pilot tenant unless one was deliberately negotiated.

### 3.4b Password reset (R-24 completed 2026-09-17)

Self-service reset is built: `/forgot-password`, `/reset-password`, single-use hashed tokens with a
30-minute life, all sessions revoked on completion. It needs a delivery provider to be useful.

- `PASSWORD_RESET_DELIVERY` unset (recommended for the pilot) → links are generated but **not
  delivered**. The forgot-password screen still shows the same generic confirmation to everyone,
  by design (anti-enumeration). The failure is visible server-side as
  `auth.password_reset_delivery_failed` and in the audit trail.
- Interim control for the pilot: an administrator with `user:CONFIGURE` resets the password and
  hands over the temporary credential out of band, exactly as in `PILOT_BOOTSTRAP_AND_IMPORT.md` §3.
- Do **not** set `dev-console` in production — the runtime config refuses it, because a reset link
  in a log file is a standing account takeover.

### 3.6 Configuration inventory gaps (found at `65f0a6f`; resolved 2026-09-15, register R-15)

**Resolved:** every variable below, plus the remaining host/operator-only variables, is now named in `.env.example` and/or root `CONFIGURATION_AND_SECRETS_INVENTORY.md`. A rerun of the code scan found no variable missing from both. The table is kept as the record of what was found. Note the production-relevant rule it surfaced: **`MOBILE_PASSWORD_AUTH_ENABLED` must be `true` for mobile sign-in in production.**

| Variable | In `.env.example` | In inventory | Pilot rule |
|---|---|---|---|
| `BACKUP_MANIFEST_ENCRYPTION_KEY` | No | No | Secret; required before any real backup delivery |
| `BACKUP_DESTINATION_PROVIDER` | No | No | Leave unset (no-op) |
| `DOCUMENT_EXPIRY_NOTIFICATION_PROVIDER` | No (added 2026-09-15) | No (added 2026-09-15) | Leave unset; no-op records not sent since `083992c` (R-10) |
| `WHATSAPP_NOTIFICATION_PROVIDER` | No (added 2026-09-15) | No (added 2026-09-15) | Leave unset (R-11) |
| `DOCUMENT_INTELLIGENCE_PROVIDER` | No | No | Synthetic only; confirm value with engineering |
| `PILOT_MODE` | No | No | Changes mobile/facial behaviour; confirm intended value with engineering |
| `MOBILE_PASSWORD_AUTH_ENABLED` | No | No | Confirm the pilot decision |
| `GIT_COMMIT` | No | No | Release SHA, for `/api/health/version` |
| `MOBILE_TRUSTED_ORIGINS` | Yes | No | Exact app origins |
| `DEMO_SELF_SERVICE_ENABLED` | Yes | No | Must not be enabled |
| `S3_*` (6 variables) | Yes | No | See §3.3 |

## 4. Release sequence

Run in order. Stop at the first failure and go to §7.

| Step | Action | Pass condition |
|---|---|---|
| 1 | Confirm the approved commit and that the working tree is clean. Confirm every **Must fix before pilot** item in `PILOT_READINESS_MISMATCH_REGISTER.md` is closed, and the customer has acknowledged the pilot limitations in writing. | `git status` clean; commit recorded in the change record; register and signed disclosure referenced |
| 2 | Run the non-deploying release gate on a machine with enough memory: `npm run pilot:rc`, **twice consecutively on the same commit** with no tracked change in between | Both runs exit 0; both evidence summaries saved. Any fix in between resets the count to zero. |
| 3 | Build the image once from that commit; record the image digest | Digest recorded; the same digest is promoted, never rebuilt with secrets |
| 4 | `APP_ENV=production npm run production:check` with the real configuration | Exit 0 |
| 5 | **Take a database snapshot** and record its reference | Snapshot shows as available in the provider console |
| 6 | Stop the job scheduler (so no job runs against a half-migrated schema) | Scheduler paused |
| 7 | Review pending migrations (§5), then `npx prisma migrate deploy` once, over the direct connection | Command exits 0; `npx prisma migrate status` reports the database up to date |
| 8 | Deploy the image | New instances pass `/api/health/live` |
| 9 | Health checks (§6) | All pass |
| 10 | Re-enable the scheduler with the pilot job set (§8) | First run of each job recorded as succeeded in JobRuns |
| 11 | Smoke test (§6.2) | All pass |
| 12 | Record completion in the change record | — |

### 4.1 First environment only: data bootstrap

| # | Rule | Status |
|---|---|---|
| B1 | **Never** run `npm run seed`, `npm run pilot:seed`, `scripts/provision-live-demo.ts`, or enable `DEMO_SELF_SERVICE_ENABLED` against the pilot database. The demo seed creates fictional tenants and users with a shared development password. | Rule |
| B2 | Create the first Platform Administrator and the Customer #1 tenant | Follow `PILOT_BOOTSTRAP_AND_IMPORT.md` §1–§3: `scripts/bootstrap-platform-admin.ts` (dry run first; invitation link, no password), then tenant create in `/platform/tenants`, then the provisioning API with the temporary-password control. **Script and tests not yet executed** (register R-14); run `npx vitest run tests/platform-bootstrap.test.ts` and a staging dry run first. |
| B3 | Import Customer #1 master data | Use the in-app **Admin → Import** (preview/commit, tenant-scoped, audited) in the order in `PILOT_BOOTSTRAP_AND_IMPORT.md` §5, and invite users one by one (§4). The loopback-only pilot seeder and its CSV templates are **not** the production path; their headers differ. Documents, operating hours and geofences are configured in the product. |

## 5. Migrations

- Apply only with `prisma migrate deploy`. Never `migrate dev`, never edit an applied migration, never mark a failed migration as applied by hand.
- **Fresh database:** all 50 apply in order (47 before 2026-09-17, plus the three added that day).
- **Added 2026-09-17, all additive, none destructive (Verified by reading the SQL):**
  `20260917120000_driver_login_link` (one nullable column + unique index + FK on `drivers`),
  `20260917130000_pricing_r199_r99` (two column DEFAULT changes on `platform_billing_settings`;
  deliberately no `UPDATE`, so existing rows, issued invoices and signed pricing agreements are
  untouched), `20260917140000_password_reset_tokens` (one new table).
  **None of the three has been applied to any database yet** — Postgres was down during the work.
- **Existing database (the earlier Render/Supabase demo deployment):** it recorded 32 migrations when last checked (`PILOT_V1_READINESS.md`). If that is still true, 15 are pending (Derived: 47 − 32). Confirm with `npx prisma migrate status` against that database before planning. That command only reads migration history.
- **Destructive statements in the 15 later migrations (Verified by scanning the SQL; the newest, `20260914200000_tenant_platform_links`, only creates a table):**

| Migration | Statement | Effect |
|---|---|---|
| `20260831170239_pilot_v1_tracker_governance_config` | `ALTER INDEX … RENAME TO …` | Index rename only; no data change |
| `20260831182802_pilot_v1_tracker_lifecycle_and_driver_mapping` | `ALTER TABLE "reconciliations" DROP COLUMN "trackerDataAvailable", DROP COLUMN "trackerReconciledAt"` | **Deletes data in those two columns permanently** |

On a database holding anything other than disposable demo data, the column drop is an irreversible data change. It needs the step 5 snapshot and an explicit approval that the data in those columns is not needed (or has been exported).

## 6. Health checks and smoke test

### 6.1 Health

| Check | Expectation |
|---|---|
| `GET /api/health/live` | 200 — process only, no dependency detail |
| `GET /api/health/ready` | 200 — dependency states without secrets |
| `GET /api/health/version` | `{"commit": "<40-hex sha>"}` matching the approved commit. It reads `RENDER_GIT_COMMIT` or `GIT_COMMIT`; on AWS set `GIT_COMMIT` in the task definition or it returns `null`. |
| `/platform/readiness` (platform administrator) | No `NOT_CONFIGURED` on required items; manual items confirmed |

### 6.2 Smoke test (pilot tenant, test records clearly labelled)

1. Sign in as the pilot tenant administrator; sign out; sign in again.
2. Confirm another tenant's URL returns not-found or forbidden.
3. Create a gate movement for a test vehicle; complete a five-minute inspection with one problem photo.
4. Open the photo through its signed link; confirm the link stops working after expiry.
5. Check Admin → Usage shows the stored bytes.
6. Delete the labelled test records through normal workflows, or mark them as test data per the customer agreement.

## 7. Rollback

| Situation | Action |
|---|---|
| New image fails health checks; no migration ran | Redeploy the previous image digest |
| Migration ran and the previous image is compatible with the new schema | Redeploy the previous image; keep the schema; fix forward with a new migration |
| Migration ran and the previous image is **not** compatible | Stop traffic and the scheduler. Restore the step 5 snapshot into an **isolated** database and verify it (`BACKUP_RETENTION_RUNBOOK.md` §2.3). Restoring over production needs incident approval, and everything written since the snapshot is lost. |
| Migration failed part-way | Do not re-run blindly or edit the migration. Capture the migration name and error (no connection strings), then decide between a forward fix and a restore. |

Rollback triggers: health checks failing for 5 minutes, any cross-tenant data exposure, evidence upload or read failures, or authentication failures across multiple users.

## 8. Pilot job schedule

From `JOB_MANIFEST.md`. Every job is `POST` with the scheduler token.

| Job | Cadence | Pilot |
|---|---|---|
| `media.cleanupFailedUploads` | Daily | Yes |
| `retention.expireExportLinks` | Hourly | Yes |
| `retention.completeDueDeletions` | Daily | **No** during the pilot: deletion does not check backup success (register R-07; `BACKUP_RETENTION_RUNBOOK.md` §6.3). Corrected from "Yes" on 2026-09-14. When enabled after the pilot, it also retries incomplete deletions (§6.2). |
| `retention.generateNotifications` | Daily | Optional (creates records only) |
| `retention.deliverNotifications` | Hourly | **No** for the pilot: no delivery provider exists. Since `083992c` (R-12, pending independent verification) the no-op records these as FAILED, never delivered, so scheduling it is safe but adds only failed rows. |
| `documentExpiry.generateNotifications` / `deliverNotifications` | Daily / hourly | **No** for the pilot: no provider exists. Since `083992c` (R-10, pending independent verification) records become FAILED, never SENT. Expiry warnings still show in-app from the document data itself. |
| `whatsapp.generateNotifications` / `deliverNotifications` | — | No — no WhatsApp provider (register R-11) |
| `supportAccess.expireDueSessions` | Every 5–15 min | Yes (defence in depth) |
| `storage.recalculateUsageSummaries` | Daily | Yes |
| `analytics.calculateIndicators` | Daily | Yes |
| `reconciliation.backfillTrackerData` | 15–30 min | No — no tracker provider |
| `billing.runRecurringCycle` | Daily | No — no PSP |
| `backup.deliverTransfers` | — | No — no delivery provider |
| Investigation notification jobs | — | No — providers are no-op |

## 9. Storage provider changes after go-live

Each media record stores the provider that holds it, but reads do **not** route by that field (Verified). Changing `STORAGE_PROVIDER` on a database with existing media makes existing evidence unreadable until every object is copied to the new bucket **under the same key**. Plan a switch (e.g. R2 → S3) as a migration: copy, verify counts and checksums, switch, keep the old bucket read-only until verified. See `AWS_MIGRATION_READINESS.md`.

## 10. Blocked items (as of 2026-09-14)

| Item | Blocked on |
|---|---|
| Steps 2 and 3 (`pilot:rc`, image build) | Host memory: this workstation had about 0.4 GB free during preparation |
| D1–D5 | Founder decisions |
| Object storage verified on a hosted bucket | No R2 or AWS credentials exist; the S3 provider is tested only against an in-memory S3 emulator |
| Monitoring and scheduler | Vendor not chosen |
| First Platform Administrator bootstrap (§4.1 B2) | Procedure and script exist (2026-09-15); blocked only on running `tests/platform-bootstrap.test.ts` (Docker and RAM) and a staging dry run |
| Customer #1 master-data import (§4.1 B3) | Not blocked: in-app Admin → Import |
| Password change/reset (register R-24) | **Built 2026-09-17** (change + self-service reset). Delivery provider still unchosen — see §3.4b. Tests written, not yet run |
| PayFast payments | **Adapter built 2026-09-17, sandbox-first, never contacted.** Needs sandbox credentials and a publicly reachable `notify_url`. See `PAYFAST_INTEGRATION_STATUS.md` |
| The three 2026-09-17 migrations | Not applied anywhere; needs a running Postgres |
| Independent verification of the 2026-09-15 fixes (R-08–R-12, R-17–R-20) and R-14 tests | Targeted test runs, then two consecutive release-gate passes on the final commit (Docker and RAM) |
