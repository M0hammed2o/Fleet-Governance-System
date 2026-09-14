# Pilot Deployment Runbook — Pilot Customer #1

| | |
|---|---|
| Prepared | 2026-09-14, against commit `5ae718e`; migration counts updated for `20260914200000_tenant_platform_links` (47 migrations) |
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
| `PAYMENT_PROVIDER`, email providers, `TELEMATICS_PROVIDER` | No `mock`, `dev-console` or synthetic values |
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

### 3.5 Pricing check before the first invoice

Run the read-only check from `PILOT_CONFIGURATION_DEFAULTS.md` §11 (M6) on the pilot database. Expected: settings row at R3,999 base, 5 users, R129/vehicle, R79/extra user; no `TenantPricingAgreement` on the pilot tenant unless one was deliberately negotiated.

## 4. Release sequence

Run in order. Stop at the first failure and go to §7.

| Step | Action | Pass condition |
|---|---|---|
| 1 | Confirm the approved commit and that the working tree is clean | `git status` clean; commit recorded in the change record |
| 2 | Run the non-deploying release gate on a machine with enough memory: `npm run pilot:rc` | Exit 0; evidence summary saved |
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

## 5. Migrations

- Apply only with `prisma migrate deploy`. Never `migrate dev`, never edit an applied migration, never mark a failed migration as applied by hand.
- **Fresh database:** all 47 apply in order.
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
| `retention.completeDueDeletions` | Daily | Yes (retries incomplete deletions, see `BACKUP_RETENTION_RUNBOOK.md` §6.2) |
| `retention.generateNotifications` / `deliverNotifications` | Daily / hourly | Yes (delivery is in-app only while email is `noop`) |
| `storage.recalculateUsageSummaries` | Daily | Yes |
| `analytics.calculateIndicators` | Daily | Yes |
| `reconciliation.backfillTrackerData` | 15–30 min | No — no tracker provider |
| `billing.runRecurringCycle` | Daily | No — no PSP |
| `backup.deliverTransfers` | — | No — no delivery provider; **missing from `JOB_MANIFEST.md`** |

## 9. Storage provider changes after go-live

Each media record stores the provider that holds it, but reads do **not** route by that field (Verified). Changing `STORAGE_PROVIDER` on a database with existing media makes existing evidence unreadable until every object is copied to the new bucket **under the same key**. Plan a switch (e.g. R2 → S3) as a migration: copy, verify counts and checksums, switch, keep the old bucket read-only until verified. See `AWS_MIGRATION_READINESS.md`.

## 10. Blocked items (as of 2026-09-14)

| Item | Blocked on |
|---|---|
| Steps 2 and 3 (`pilot:rc`, image build) | Host memory: this workstation had about 0.4 GB free during preparation |
| D1–D5 | Founder decisions |
| Object storage verified on a hosted bucket | No R2 or AWS credentials exist; the S3 provider is tested only against an in-memory S3 emulator |
| Monitoring and scheduler | Vendor not chosen |
