# Pilot Scheduler and Monitoring — Fleet V1

| | |
|---|---|
| Prepared | 2026-09-15, Fleet `811daca`, Core Terraform `26a2329` |
| Audience | Operator who will switch on scheduled jobs and alarms for Pilot Customer #1; founder approving the AWS plan |
| Status | **Authored and validated, not applied.** Core `infrastructure/terraform/fleet-scheduler.tf`, `fleet-monitoring.tf` and `fleet-edge.tf` pass `terraform fmt -check`, `init -backend=false` and `validate`. `terraform plan` has never run: no AWS sandbox credentials exist. |
| Related | `JOB_MANIFEST.md`, `PILOT_DEPLOYMENT_RUNBOOK.md` §8, `PILOT_READINESS_MISMATCH_REGISTER.md`, `docs/architecture/AWS_MIGRATION_READINESS.md` |

## 1. Scheduler design

| Choice | Reason |
|---|---|
| **EventBridge Scheduler → ECS Fargate task per invocation** | AWS-native, no server to run, per-schedule timezone (`Africa/Johannesburg`), retries and a dead-letter queue |
| The task POSTs to `/api/jobs/...` with header `x-job-scheduler-token` | Job code is `server-only` and runs inside the Next.js server (`lib/jobs/service-auth.ts` authorises the token) |
| Same Fleet image, `node -e` runner | No extra image or registry; Node 24 has `fetch` |
| Token from Secrets Manager via the execution role | Never in Terraform state, the schedule payload or logs |
| One task definition per job | Avoids relying on scheduler input overrides; each job's path is fixed in its definition |
| Master switch `fleet_scheduler_enabled` (default `false`) and `fleet_base_url` | Nothing runs until both are deliberately set |

On a non-2xx response (including `JobAlreadyRunningError` and auth failures) the runner logs `job_runner.failed` and exits 1.

**Render (profile R) alternative:** a Render cron job running the same one-line runner against the same endpoints, with the token in Render's secret store. Not authored.

## 2. Job set for the pilot

Names and paths are from `JOB_MANIFEST.md` / `scripts/run-job.mjs`.

| Job | Cadence (SAST) | Pilot | Why |
|---|---|---|---|
| `supportAccess.expireDueSessions` | every 10 min | **On** | Audit-trail timeliness for support access |
| `analytics.calculateIndicators` | 02:00 | **On** | Governance indicators |
| `storage.recalculateUsageSummaries` | 01:30 | **On** | Usage page and quota warnings |
| `media.cleanupFailedUploads` | 03:30 | **On** | Removes abandoned upload records |
| `retention.expireExportLinks` | hourly | **On** | Keeps export status honest |
| `retention.generateNotifications` | 02:10 | **On** | Creates pre-deletion warning records (delivery needs a channel) |
| `retention.deliverNotifications` | hourly | **On** | Records FAILED while no channel exists (fixed `083992c`) |
| `documentExpiry.generateNotifications` | 06:00 | **On** | Document reminder records |
| `documentExpiry.deliverNotifications` | hourly | **On** | Records FAILED while no channel exists (fixed `083992c`) |
| `investigation.retryFailedNotifications` | hourly | **On** | Investigation notices |
| `investigation.notifyOverdueTasks` | 07:00 | **On** | Investigation notices |
| `investigation.notifyExpiringExternalAccess` | 07:15 | **On** | External auditor grant expiry |
| `retention.completeDueDeletions` | 03:00 | **Off** | Pilot control R-07: automated deletion disabled |
| `reconciliation.backfillTrackerData` | every 20 min | Off | No tracker provider |
| `billing.runRecurringCycle` | 05:00 | Off | No PSP; invoices prepared manually |
| `whatsapp.generateNotifications` / `deliverNotifications` | hourly | Off | No approved WhatsApp sender |
| `backup.deliverTransfers` | hourly | Off | No backup delivery provider |
| `retention.reportArchiveUsage` | 04:00 | Off | Archive is not offered |

## 3. Job safety review (§18 of the brief)

**Applies to every job (Verified in code):**
- **Overlap:** `runJob` allows one `RUNNING` row per job name (partial unique index `job_runs_one_running_per_job_name`). A second invocation fails with `JobAlreadyRunningError` and does nothing.
- **Crash recovery:** a `RUNNING` row older than 60 min is marked FAILED before the next run (`811daca`). Before this fix, a job killed mid-run blocked that job permanently.
- **Failure logging:** each run records a `JobRun` (SUCCEEDED/FAILED with a redacted message) and logs `job.started` / `job.succeeded` / `job.failed`.
- **Authentication:** token compared in constant time; missing configuration fails closed.
- **Retries:** the scheduler retries only a failed RunTask call (max 2, 15 min window). A failed job is not re-run until its next tick; every job is written to be safe on the next tick.

| Job | Idempotent / tenant-aware | Destructive? | Evidence |
|---|---|---|---|
| `media.cleanupFailedUploads` | Only PENDING/FAILED rows older than 24 h, max 200 per run; deletes each object from the row's **recorded** provider; keeps the row if the delete fails or the provider is unknown; never sends a key outside the row's tenant to storage | Deletes abandoned upload objects and records only; never READY evidence | Verified; `storage-provider-routing` tests incl. two overlapping runs |
| `retention.completeDueDeletions` | Only APPROVED requests past the recovery window; holds re-checked per item; certificate issued once, and only if every object was deleted from its recorded provider | **Yes: deletes evidence.** Disabled for the pilot (R-07) | Verified; retention and routing tests |
| `retention.generateNotifications` | Unique `(mediaAssetId, milestone, scheduledDeletionAt)`; re-run creates nothing new | No | Verified (schema) |
| `retention.deliverNotifications` | Only undelivered records; max 3 attempts; no-op provider records FAILED | No | Verified; tests |
| `documentExpiry.generateNotifications` | Unique `(complianceDocumentId, milestone, expiryDate)`; P2002 treated as already generated | No | Verified (schema, code) |
| `documentExpiry.deliverNotifications` | Max 3 attempts; no-op provider records FAILED | No | Verified; tests |
| `retention.expireExportLinks` | Status update only on PENDING/READY past `expiresAt` | No (download links re-check availability themselves since `2419103`) | Verified |
| `storage.recalculateUsageSummaries` | Full recomputation per tenant | No | Reported (`JOB_MANIFEST.md`) |
| `analytics.calculateIndicators` | Per-tenant, bounded, per-tenant fault isolation | No | Reported (`JOB_MANIFEST.md`) |
| `supportAccess.expireDueSessions` | Marks lapsed sessions only; re-run is a no-op | No | Reported; existing test |
| `investigation.*` | Dedup windows / only failed or not-yet-notified | No | Reported (`JOB_MANIFEST.md`) |
| `backup.deliverTransfers` | Max 3 attempts; no-op records FAILED | No | Verified; tests (off for pilot) |

**Not verified this wave:** the investigation and analytics jobs' idempotency was not re-read in code; it relies on `JOB_MANIFEST.md` and the existing tests.

## 4. Alarms (Core `fleet-monitoring.tf`)

All alarms publish to one SNS topic (`fleet_alarm_email` subscribes an address; the subscription must be confirmed).

| Signal | Alarm | Threshold |
|---|---|---|
| Job failed | log event `job.failed` | any in 5 min |
| Scheduled call rejected | log event `job_runner.failed` | any in 5 min |
| Job run abandoned and recovered | `job.abandoned_run_recovered` | any |
| Scheduler could not start a task | SQS dead-letter queue depth | > 0 |
| Evidence deletion refused by storage | `retention.deletion_incomplete` | any (job is off for the pilot; manual completion can still raise it) |
| Unhandled server errors (web / mobile) | `api.unhandled_error`, `mobile.api_unhandled_error` | any in 5 min |
| Reconciliation build failures | `reconciliation.auto_build_failed` | any |
| HTTP 5xx | ALB `HTTPCode_Target_5XX_Count` | > 10 in 5 min |
| Application health | ALB `UnHealthyHostCount` (health check `/api/health/live`) | > 0 for 3 min |
| Crash loop / no capacity | `RunningTaskCount` | < 1 for 3 min |
| Memory | ECS `MemoryUtilization` | > 85 % for 10 min |
| Database | RDS CPU, free storage, connections | CPU > 80 % 15 min; < 10 GiB free; connections > threshold (CONFIG REQUIRED) |
| Evidence storage | S3 `5xxErrors` on the evidence bucket | any |

**Outside AWS (bought, not authored):** an uptime monitor on `/api/health/live` and `/api/health/ready`, alerting the on-call phone. Database connectivity and storage health appear in `/api/health/ready`.

**Gaps (register R-22):** tracker-adapter, upload and backup-delivery failures have no dedicated log event. Unhandled upload errors are covered by `api.unhandled_error`. The tracker is inactive for the pilot.

## 5. Operator runbook

| Alarm | First action |
|---|---|
| `job.failed` | Open the latest `JobRun` for that job (`errorMessage`), read logs around `job.failed`; fix the cause; the next tick retries |
| `job_runner.failed` with HTTP 401 | Scheduler token mismatch, or `JOB_SCHEDULER_TOKEN` unset in the app (both return 401, Verified `lib/jobs/job-route.ts`); compare the secret version with the running app's; rotate using `_PREVIOUS` |
| `job_runner.failed` with HTTP 409 (`JobAlreadyRunning`) | A long or stuck run; check `JobRun` RUNNING rows; recovery happens automatically after 60 min |
| `job.abandoned_run_recovered` | Look for a deploy or task crash at that time; confirm the recovered job's work completed on the next run |
| DLQ > 0 | Inspect the message for the RunTask error (capacity, IAM, image pull); redrive after fixing |
| `retention.deletion_incomplete` | Check S3 permissions/health; do not edit rows; see `BACKUP_RETENTION_RUNBOOK.md` §6.2 |
| 5xx / unhealthy / no running task | Check the deployment and task stop reasons; roll back per `PILOT_DEPLOYMENT_RUNBOOK.md` §7 |
| Memory high | Look for concurrent large uploads (503 upload capacity responses in logs); keep video incident-only |

## 6. Status

| Item | Status |
|---|---|
| Scheduler design and Terraform | READY — SANDBOX PLAN REQUIRED |
| Scheduler values (`fleet_base_url`, `fleet_scheduler_enabled`) | READY — CONFIG REQUIRED |
| Alarm Terraform | READY — SANDBOX PLAN REQUIRED |
| Alarm recipient (`fleet_alarm_email`), RDS connection threshold | READY — CONFIG REQUIRED |
| External uptime monitor | Not started: vendor not chosen (founder) |
| Scheduler operational | PRODUCTION BLOCKER until applied on the chosen host |
