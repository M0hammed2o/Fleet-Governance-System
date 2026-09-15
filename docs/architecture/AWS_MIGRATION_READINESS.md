# AWS Migration Readiness — Fleet Governance

| | |
|---|---|
| Prepared | 2026-09-14. Fleet at commit `5ae718e`; Core Terraform at Core commit `7ec6a91` |
| Audience | Engineer planning and executing Fleet's move to AWS af-south-1; founder approving it |
| Status | **Readiness only.** No AWS account, resource, credential or deployment exists or was used. Nothing was applied. |
| Target | AWS af-south-1 (Cape Town), the GenBridge platform default (Core decision pack ADR-003) |
| Related | `docs/pilot/PILOT_DEPLOYMENT_RUNBOOK.md`, `docs/pilot/BACKUP_RETENTION_RUNBOOK.md`, `docs/pilot/STORAGE_MEDIA_POLICY.md`, `docs/pilot/PILOT_READINESS_MISMATCH_REGISTER.md`, Core repo `infrastructure/terraform/fleet.tf` |
| Review note | Reviewed at Fleet `65f0a6f` (2026-09-14). Fleet-side findings F1–F9 were re-checked in this repository's source. **Terraform, Core commit `7ec6a91` and ADR references live in the separate GenBridge Core repository, which is not part of this repository; they were not re-verified in this review.** This repository contains no IaC. Added F12–F14; F11 narrowed. Updated 2026-09-15 on top of `fe19c10`: F12 implemented (not executed), F13 resolved, F11 cross-referenced to F16. |

## 1. Summary

| Area | Status |
|---|---|
| S3 storage provider (code) | **COMPLETE WITH MOCK** — built and tested against an in-memory S3 emulator (29 tests); never run against real S3 |
| Production config rules for S3 | **COMPLETE** — IAM role only, no endpoint override, KMS key required in production (unit-tested) |
| Terraform for Fleet (ECR, ECS, S3, KMS, IAM, secrets, CI role, scheduler, alarms, HTTPS seam) | **READY — SANDBOX PLAN REQUIRED.** 2026-09-15: `terraform fmt -check`, `init -backend=false` and `validate` pass (Terraform 1.16.2, hashicorp/aws 5.100.0; Core `846ba3f`, `26a2329`). `plan` **blocked: no AWS sandbox credentials exist.** Nothing applied. |
| Database move (Supabase → RDS) | **READY — EXTERNAL CREDENTIALS REQUIRED** (§4). Plain PostgreSQL: no Supabase SDK in Fleet, no extensions in the 47 migrations (Verified by search). |
| Evidence move (R2 → S3) | **READY — EXTERNAL CREDENTIALS REQUIRED** (§5). F2 fixed (`2419103`): existing objects read from their recorded provider, so copy-then-switch no longer strands evidence during the rollback window. |
| Scheduler, monitoring, edge | **READY — CONFIG REQUIRED.** Authored and validated in Core Terraform (`fleet-scheduler.tf`, `fleet-monitoring.tf`, `fleet-edge.tf`); off until `fleet_base_url`, `fleet_scheduler_enabled`, `fleet_domain_name`, `route53_zone_id` and `fleet_alarm_email` are supplied. See `docs/pilot/PILOT_SCHEDULER_AND_MONITORING.md`. |
| Cutover | Blocked on the founder's hosting decision, AWS sandbox plan review, F12 (production bootstrap) and the release gate. F1–F4 resolved in code (pending independent verification). |

## 2. Service mapping

| Concern | Current / pilot stack | AWS target | Notes |
|---|---|---|---|
| App runtime | Render web service (Docker) | ECS Fargate service `fleet-web`, 1 vCPU / 2 GB, private subnets, behind the shared ALB | Same image. X86_64 until the image is proven on ARM64. |
| Database | Supabase PostgreSQL | RDS PostgreSQL 16 (shared instance, **separate database and login role** for Fleet) | PITR 35 days; Multi-AZ at the first paying production tenant |
| Evidence storage | Cloudflare R2 (`r2` provider; never credentialed, per `PILOT_V1_READINESS.md`) | S3 bucket `genbridge-<env>-fleet-evidence`, SSE-KMS | `STORAGE_PROVIDER=s3` |
| Presigned media | R2 presigned URLs | S3 presigned URLs signed by the task role | See F1, F4, F10 |
| Lifecycle | none | S3 lifecycle: abort multipart, expire unconfirmed uploads, expire noncurrent versions | No age-based tiering (§5.4) |
| Secrets | Render environment variables | Secrets Manager `genbridge/<env>/fleet/*`, injected by the execution role | Values never in Terraform |
| Background jobs | External caller of `POST /api/jobs/*` (none configured) | EventBridge-scheduled ECS task calling the job endpoints | §6 |
| Logs | Render logs | CloudWatch Logs `/genbridge/<env>/fleet`, 30 days | |
| DNS / TLS | Render domain | Route 53 + ACM certificate on the ALB HTTPS listener | Listener not yet authored |
| CDN | none | Optional CloudFront, static assets only | §7 |
| Monitoring | none wired | CloudWatch alarms + external uptime monitor outside AWS | §8 |
| Backups | Supabase backups | RDS automated backups + snapshots, S3 versioning, cross-region/cross-cloud copy | §9 |
| CI deploy | Render auto-deploy | GitHub Actions → OIDC role `fleet-ci-deploy` → ECR → migration task → ECS update | No long-lived AWS keys |

## 3. Findings to resolve before cutover

| # | Severity | Finding (Verified in source unless marked) | Impact on AWS | Recommendation |
|---|---|---|---|---|
| F1 | High — **Fixed (pending independent verification)** `2419103` | Export manifests carried presigned URLs valid for **24 h**. | A presigned URL stops working when the temporary credentials that signed it expire. | Done: the export stays available 24 h; the manifest stores metadata only; each file link is minted on demand for **5 minutes** by a `retention:EXPORT` user after tenant, availability, manifest and checksum checks, and is audited; exports can be revoked. 12 tests. |
| F2 | High — **Fixed (pending independent verification)** `2419103` | Reads ignored `MediaAsset.storageProvider` and always used the configured provider. | A provider switch would have stranded existing evidence. | Done: `lib/storage/provider-registry.ts` routes every existing-object operation by the recorded provider; unknown providers and keys outside the row's tenant fail closed; production never reads `local`. 17 tests incl. a mixed local/R2/S3 tenant. Copy-then-switch (§5.2) is still the migration method; nothing was migrated. |
| F3 | Medium — **Mitigated** `2419103`, `d994249` | Upload confirmation and the proxied upload routes loaded whole files into memory; the routes did so before any size check. | Memory spikes; an authenticated client could make the server buffer an unbounded body. | Confirmation now refuses oversized or unsized objects from provider metadata before reading. The three upload routes read with a running 201 MiB limit and allow at most 2 concurrent video-sized bodies per process (503 + Retry-After). Files up to the limit are still processed in memory, so keep 2 GB tasks and the memory alarm. |
| F4 | Medium — **Pilot limitation** | No web or mobile client uses presigned direct upload; every upload goes through the app. | Large uploads hold a request open through the ALB. | Accepted for the pilot: photos are small, video is incident-only and capped (60 s capture, 200 MiB), and uploads are bounded and concurrency-limited (F3). Moving clients to presigned upload is post-pilot work (CORS variable already in `fleet.tf`). |
| F5 | Medium | `/api/health/version` reads `RENDER_GIT_COMMIT` or `GIT_COMMIT`. | Returns `null` on AWS unless set. | `fleet.tf` sets `GIT_COMMIT` from `var.fleet_git_commit`; CI must pass it. |
| F6 | Medium | Staging and production **forbid static S3 keys** and endpoint overrides. | S3 cannot be used from Render; it only works with an IAM role. | Intended. Profile R (Render) stays on `r2` until cutover. |
| F7 | Low | "Archive" only sets a status; the provider's `archiveObject` / `restoreObject` are unused. | No storage cost saving from archive on S3. | Wire retention archive to `archiveObject` after pricing (M5) is decided. |
| F8 | Low | S3 presigned GET URLs are bearer links valid for 5 minutes. The local provider's URLs, by contrast, go through a session-checked route. | Anyone holding a fresh link can fetch the object until it expires. Access is audited when the link is minted. | Accept for V1 (short TTL, private bucket, TLS-only policy). Consider CloudFront signed URLs later. |
| F9 | Low | Deleting from a versioned bucket leaves a noncurrent version. | Deleted evidence stays recoverable for `fleet_evidence_noncurrent_days` (default 35). | State this period in the retention schedule and deletion certificates. |
| F10 | Fixed | Core `network.tf`: the Secrets Manager endpoint used the service SG (no 443 ingress). | Task calls to Secrets Manager would have been refused (Likely; never deployed). | Fixed in Core `7ec6a91`: dedicated endpoint SG; still valid after `terraform validate`. |
| F11 | Fixed (pending independent verification) | Deletion certificates listed objects storage failed to delete; the no-op backup provider reported delivery. | False compliance evidence on any backend. | Fixed in Fleet `2b04c1e` and `5ae718e` (author-run tests only). The document-expiry, WhatsApp and retention-notification no-ops are covered by F16 (`083992c`). |
| F12 | High — **Implemented, not executed (pending test run)** 2026-09-15 | No production bootstrap for the first Platform Administrator or a customer tenant, and pilot import tooling accepts only loopback dev/test databases. | A fresh RDS database could not be populated safely without an ad-hoc procedure. | `scripts/bootstrap-platform-admin.ts` creates the first Platform Administrator (dry run by default, target named twice, invitation link instead of a password, audited). Everything after that uses existing application paths (`docs/pilot/PILOT_BOOTSTRAP_AND_IMPORT.md`). On AWS, run it from a controlled runner with VPC access to RDS and the database URL from Secrets Manager. It is not verified that the runtime image contains `scripts/` or `tsx`, so check that before planning a one-off ECS task. `tests/platform-bootstrap.test.ts` not yet run. Related open gaps: no password change/reset (register R-24); provisioning has no UI (R-25). |
| F13 | Medium — **Resolved** 2026-09-15 | `S3_*`, `BACKUP_MANIFEST_ENCRYPTION_KEY`, provider selectors, `PILOT_MODE`, `GIT_COMMIT` and others were read by code but missing from `CONFIGURATION_AND_SECRETS_INVENTORY.md` and/or `.env.example`. | Secrets Manager shells and the task-definition environment built from the inventory would have been incomplete. | Both files now name every variable read by code (re-scanned). Task-definition authors should also note that `MOBILE_PASSWORD_AUTH_ENABLED=true` is required for production mobile sign-in, and that, per the Core session's report (not verified from this repository), the Core Terraform does not yet inject it or the `_PREVIOUS` rotation variables. |
| F14 | Low — **Fixed** | The S3 provider's comment said unconfirmed `upload-state=pending` objects expire "after a day"; Terraform expires them after 2 days. | Documentation drift only. | Provider comment aligned to the Terraform value (2 days). |
| F15 | High — **Fixed (pending independent verification)** `811daca` | A job process killed mid-run left a `RUNNING` row that blocked every later run of that job (partial unique index). | ECS deploy drains or task restarts during a job would have silently stopped that scheduled job for good. | Done: runs older than 60 min are recovered as FAILED before a new run; concurrent schedulers still start exactly one run. |
| F16 | Medium — **Fixed (pending independent verification)** `083992c` | Document-expiry, WhatsApp and retention no-op providers reported `delivered: true`. | Undelivered reminders recorded as SENT (and WhatsApp metered) once scheduled. | Done: `delivered: false` with a reason; bounded retry records FAILED. |

## 4. Database: Supabase → RDS

**Never delete or change data in the Supabase database.** It is the rollback path. Every step against it is a read.

### 4.1 Preparation

1. Create the Fleet database and a dedicated login role on RDS. The role owns only the Fleet database, not the RDS master user. The database name must be staging-marked in staging (config validation).
2. Put `DATABASE_URL` (pooled or direct) and `DIRECT_DATABASE_URL` into Secrets Manager with `sslmode=require`.
3. Check the PostgreSQL major version on Supabase. `pg_dump` must be at least that version.

### 4.2 Rehearsal (staging, synthetic data)

1. `pg_dump --format=custom --no-owner --no-privileges` from the source (read-only role if available).
2. `pg_restore --no-owner --role=<fleet role> --dbname=<rds fleet db>` from a machine inside the VPC (bastion task or CI runner with VPC access).
3. Verify:
   - `_prisma_migrations` rows match the source and no row has a failure timestamp;
   - `npx prisma migrate status` shows up to date (run as a one-off ECS task);
   - row counts per table match the source (counts only);
   - sequences are advanced (insert a labelled test row in staging only, then delete it);
   - a sample of tenant logins work; cross-tenant access is still refused.
4. Record how long it took. That time sets the production write-freeze window.

### 4.3 Production cutover

1. Announce the maintenance window; disable the scheduler on Render.
2. Freeze writes: put the Render app in maintenance mode or scale it to zero.
3. Take a Supabase backup and record its reference.
4. Dump, restore and verify as in §4.2.
5. Apply any pending migrations with the one-off migration task (see `PILOT_DEPLOYMENT_RUNBOOK.md` §5 for the destructive column drop in migration `20260831182802`).
6. Start `fleet-web` on AWS; run health checks and the smoke test.
7. Switch DNS to the ALB (use a low TTL set 24 h beforehand).
8. Enable the AWS scheduler.

**Rollback (before new writes on AWS matter):** point DNS back to Render, scale Render up, and re-enable its scheduler. Supabase was never modified. **After** users write on AWS, rolling back loses those writes unless they are dumped back, so decide the no-return point in advance (e.g. 2 hours after go-live with a clean smoke test).

## 5. Evidence: R2 → S3

### 5.1 Current state

`PILOT_V1_READINESS.md` records that R2 credentials were never available. If no real evidence was ever stored in R2, there is nothing to copy: start on S3. Confirm by counting `MediaAsset` rows where `storageProvider = 'r2'` (read-only query).

### 5.2 If objects exist

1. Inventory: export `storageKey`, `thumbnailStorageKey`, `originalStorageKey`, `checksumSha256` and `fileSizeBytes` for every non-deleted asset (read-only query).
2. Copy each key from R2 to the S3 bucket **under the same key** using a tool that streams (e.g. `rclone copy` with an R2 remote and an S3 remote using a temporary, narrowly scoped migration role). The bucket's default SSE-KMS encrypts the copies.
3. Verify:
   - object count equals key count;
   - every S3 object size equals `fileSizeBytes` for primary keys;
   - SHA-256 of a random sample (at least 100 objects, or all if fewer) matches `checksumSha256`.
4. Set `STORAGE_PROVIDER=s3` so NEW uploads go to S3. Existing rows still say `r2` and keep reading from R2 (F2 fix), so nothing is stranded.
5. Move rows over in small batches, never in bulk: for each asset, confirm the row's tenant owns every key, copy all its keys, verify size and SHA-256 against the row (and derivatives where present), then update `storageProvider` from `r2` to `s3` in one conditional statement (`WHERE id = … AND storageProvider = 'r2'`), writing an audit entry with the before/after provider. A row whose copy fails verification stays on `r2`. No such migration helper exists in code yet; it must be built and reviewed before use.
6. Keep the R2 objects for at least the rollback window. Delete them only after every row reads from S3, with a separate approval and audit.

Legacy keys (`<tenantId>/<CATEGORY>/<uuid>-<name>`) remain valid: the S3 provider accepts them, and the task role's object permission covers the whole bucket.

### 5.3 Presigned media on S3 (as implemented)

| Flow | Behaviour |
|---|---|
| Upload (server) | `PutObject` with SSE-KMS; key `tenants/<tenantId>/fleet/<category>/<uuid>` (no filename); metadata `original-filename`, `sha256` |
| Upload (presigned) | 15-minute PUT URL. SSE, KMS key, tag `upload-state=pending` and filename metadata are **signed headers**, so the client must send them exactly. The server confirms with `HeadObject`, then clears the tag. |
| Read | Presigned GET, 5 minutes by default, bounded to 7 days maximum; access audited when minted |
| Copy | Refused across tenants |
| Health | `HeadBucket`; the result never includes the bucket name, account or error text |

### 5.4 Lifecycle (authored in `fleet.tf`)

| Rule | Purpose |
|---|---|
| Abort incomplete multipart uploads after 2 days | Cost hygiene |
| Expire objects still tagged `upload-state=pending` after 2 days | Backstop to the `media.cleanupFailedUploads` job for never-confirmed presigned uploads |
| Expire noncurrent versions after 35 days (variable); remove expired delete markers | Deleted evidence does not persist indefinitely (F9) |
| **No** age-based transitions | Retention and archive are per-tenant application policy. A blanket move to DEEP_ARCHIVE would make evidence unreadable without a restore. |

## 6. Compute, migrations and jobs

- **Image:** the existing multi-stage Dockerfile (non-root, liveness health check). Build once per commit; CI pushes to `genbridge/fleet` (immutable tags) and deploys by digest.
- **Migrations:** a one-off ECS task from the same task definition with the command overridden to `npx prisma migrate deploy`, using `DIRECT_DATABASE_URL`. Run it after the snapshot and before the service update. The `fleet-ci-deploy` role is allowed `ecs:RunTask` on the cluster.
- **Graceful stop:** `stopTimeout` 30 s and ALB deregistration delay 30 s.
- **Jobs:** authored in Core `fleet-scheduler.tf`: one EventBridge Scheduler schedule per `JOB_MANIFEST.md` job starts a short Fargate task (same Fleet image) that reads `JOB_SCHEDULER_TOKEN` from Secrets Manager and calls `POST <fleet_base_url>/api/jobs/...`. The token never enters Terraform state or the schedule payload. 12 pilot jobs; tracker, billing, WhatsApp, backup delivery, archive usage and evidence deletion stay DISABLED. Safety review: `docs/pilot/PILOT_SCHEDULER_AND_MONITORING.md`.

## 7. Edge

| Item | Design |
|---|---|
| Route 53 | Hosted zone for the GenBridge domain; `fleet.<domain>` alias to the ALB |
| ACM | Certificate in af-south-1 for the ALB. CloudFront, if used, needs one in us-east-1. |
| ALB | Authored (`fleet-edge.tf`, count-gated): HTTPS listener with TLS 1.3/1.2 policy and a 404 default, host rule to `fleet-web`, DNS-validated ACM certificate and Route 53 alias. **READY — CONFIG REQUIRED**: nothing is created until `fleet_domain_name` and `route53_zone_id` are set. No HTTP listener. |
| CloudFront (optional) | Cache only `/_next/static/*`; forward everything else uncached with all cookies and headers. Never cache authenticated pages or `/api/health/*`. Not needed for the pilot. |
| WAF | AWS managed common rule set and rate-based rule on the ALB |

## 8. Monitoring

| Signal | Alarm |
|---|---|
| ALB target 5xx | > 1 % of requests over 5 minutes |
| ALB unhealthy hosts | ≥ 1 for 3 minutes |
| ECS memory | > 85 % for 10 minutes (F3) |
| RDS CPU / free storage / connections | CPU > 80 % for 15 min; storage < 20 %; connections > 80 % of max |
| Job failures | Authored: metric filters on `job.failed`, `job_runner.failed`, `job.abandoned_run_recovered`; scheduler dead-letter queue alarm |
| `retention.deletion_incomplete` | Authored: metric filter on the structured log event added in `811daca`; alarm on any occurrence |
| Storage | Authored: S3 5xx on the evidence bucket (request metrics enabled); unhandled upload errors via `api.unhandled_error` |
| External uptime | `/api/health/live` and `/api/health/ready` from outside AWS, alerting to the on-call phone |
| Cost | AWS Budgets (Core `security.tf` already defines a monthly budget) |

## 9. Secrets and backups

**Secrets:** six shells in Secrets Manager (`session-secret`, `media-url-signing-secret`, `biometric-template-encryption-key`, `job-scheduler-token`, `database-url`, `direct-database-url`). Rotation follows `OPERATIONS_RUNBOOK.md`: move the old value to the matching `_PREVIOUS` variable, deploy, rotate, remove it after the maximum token or URL lifetime. The `_PREVIOUS` shells are not yet in `fleet.tf`; add them before the first rotation.

**Backups:**

| Layer | Mechanism |
|---|---|
| RDS | Automated backups, 35-day PITR (Core `data.tf`); manual snapshot before each migration; `deletion_protection` on |
| Evidence | Versioning plus noncurrent expiry; optional replication to a second region or the cross-cloud backup target (ADR-004) once cost is approved |
| Restore drill | Quarterly, into an isolated database, as in `BACKUP_RETENTION_RUNBOOK.md` §2.3 |
| Customer-owned copy | No delivery provider (see backup runbook §3); manual export in the interim |

## 10. Exit criteria for cutover

1. Founder approves hosting target, region and cutover window.
2. AWS account baseline exists (Core blocker B2).
3. `terraform validate` passes (done 2026-09-15); `terraform plan` run against a sandbox account and reviewed by the founder. HTTPS listener, scheduler and alarms are authored.
4. F1–F3 resolved (done in code, pending independent verification); F4 accepted in writing as a pilot limitation.
5. Staging rehearsal of §4.2 and §5.2 passed with recorded timings.
6. Restore drill passed on RDS.
7. Full Fleet test suite, e2e and production build green on the release commit, and `npm run pilot:rc` twice consecutively on the same commit. Results for 2026-09-15: `docs/reports/FLEET_V1_FINAL_VERIFICATION_REPORT.md`.
8. Every **Must fix before pilot** item in `docs/pilot/PILOT_READINESS_MISMATCH_REGISTER.md` closed, and F12 resolved.
9. AWS migration itself is **not authorised** during the V1 pilot-preparation phase. This document is readiness only.

## 11. What was verified for this document

| Claim | Evidence |
|---|---|
| S3 provider behaviour | `tests/s3-storage-provider.test.ts` 29/29 on an S3 emulator (Fleet `c77d23f`) |
| Config rules | Same test file plus the existing readiness/config tests (28/28) |
| No Supabase SDK or Postgres extensions | Searches of `src`, `package.json` and `prisma/migrations` returned nothing |
| Terraform structure | Parsed all six `.tf` files with python-hcl2; checked that every resource, data, variable and local reference resolves. **Not** checked against the AWS provider schema. |
| Findings F1–F9 | Read in source at the stated commit; F1's credential lifetime is Likely, not verified against current AWS documentation |
