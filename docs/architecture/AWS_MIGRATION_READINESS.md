# AWS Migration Readiness — Fleet Governance

| | |
|---|---|
| Prepared | 2026-09-14. Fleet at commit `5ae718e`; Core Terraform at Core commit `7ec6a91` |
| Audience | Engineer planning and executing Fleet's move to AWS af-south-1; founder approving it |
| Status | **Readiness only.** No AWS account, resource, credential or deployment exists or was used. Nothing was applied. |
| Target | AWS af-south-1 (Cape Town), the GenBridge platform default (Core decision pack ADR-003) |
| Related | `docs/pilot/PILOT_DEPLOYMENT_RUNBOOK.md`, `docs/pilot/BACKUP_RETENTION_RUNBOOK.md`, `docs/pilot/STORAGE_MEDIA_POLICY.md`, `docs/pilot/PILOT_READINESS_MISMATCH_REGISTER.md`, Core repo `infrastructure/terraform/fleet.tf` |
| Review note | Reviewed at Fleet `65f0a6f` (2026-09-14). Fleet-side findings F1–F9 were re-checked in this repository's source. **Terraform, Core commit `7ec6a91` and ADR references live in the separate GenBridge Core repository, which is not part of this repository; they were not re-verified in this review.** This repository contains no IaC. Added F12–F14; F11 narrowed. |

## 1. Summary

| Area | Status |
|---|---|
| S3 storage provider (code) | **COMPLETE WITH MOCK** — built and tested against an in-memory S3 emulator (29 tests); never run against real S3 |
| Production config rules for S3 | **COMPLETE** — IAM role only, no endpoint override, KMS key required in production (unit-tested) |
| Terraform for Fleet (ECR, ECS, S3, KMS, IAM, secrets, CI role) | **READY — EXTERNAL CREDENTIALS REQUIRED.** Authored; HCL parses and references resolve. `terraform validate` / `plan` **not run** (Terraform not installed). |
| Database move (Supabase → RDS) | **READY — EXTERNAL CREDENTIALS REQUIRED** (§4). Plain PostgreSQL: no Supabase SDK in Fleet, no extensions in the 47 migrations (Verified by search). |
| Evidence move (R2 → S3) | **READY — EXTERNAL CREDENTIALS REQUIRED** (§5), with blocking finding F2 |
| Scheduler, monitoring, edge | Designed (§6–§8); not authored as Terraform |
| Cutover | Blocked on findings F1–F4 and on the founder's hosting decision |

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
| F1 | High | Export manifests carry presigned URLs valid for **24 h** (`EXPORT_SIGNED_URL_EXPIRY_SECONDS`). | A presigned URL stops working when the credentials that signed it expire. ECS task-role credentials are temporary (Likely a few hours; check AWS documentation for the current limit), so export links will die long before 24 h. | Store only asset IDs in the manifest and mint a short-lived URL per download, or cap export URLs at 1 h and let users re-mint. |
| F2 | High | `MediaAsset.storageProvider` is written but **reads ignore it** and always use the configured provider. | Switching `STORAGE_PROVIDER` from `r2` to `s3` makes every existing object unreadable until copied. | Copy all objects under identical keys before the switch (§5). Or implement per-asset routing if R2 and S3 must coexist. |
| F3 | Medium | `confirmPresignedUpload` reads the whole object into memory (video ceiling 200 MiB), then compresses in-process. | Memory spikes per concurrent upload; 2 GB tasks can run out of memory with several videos at once. | Stream the SHA-256 and magic-byte check; move compression to a worker. Until then keep 2 GB and alarm on memory. |
| F4 | Medium | No web or mobile client uses presigned direct upload; every upload goes through the app. | Large uploads hold a Fargate request open through the ALB (default idle timeout 60 s). | Raise the ALB idle timeout for the pilot, or adopt presigned upload in the clients (CORS variable already in `fleet.tf`). |
| F5 | Medium | `/api/health/version` reads `RENDER_GIT_COMMIT` or `GIT_COMMIT`. | Returns `null` on AWS unless set. | `fleet.tf` sets `GIT_COMMIT` from `var.fleet_git_commit`; CI must pass it. |
| F6 | Medium | Staging and production **forbid static S3 keys** and endpoint overrides. | S3 cannot be used from Render; it only works with an IAM role. | Intended. Profile R (Render) stays on `r2` until cutover. |
| F7 | Low | "Archive" only sets a status; the provider's `archiveObject` / `restoreObject` are unused. | No storage cost saving from archive on S3. | Wire retention archive to `archiveObject` after pricing (M5) is decided. |
| F8 | Low | S3 presigned GET URLs are bearer links valid for 5 minutes. The local provider's URLs, by contrast, go through a session-checked route. | Anyone holding a fresh link can fetch the object until it expires. Access is audited when the link is minted. | Accept for V1 (short TTL, private bucket, TLS-only policy). Consider CloudFront signed URLs later. |
| F9 | Low | Deleting from a versioned bucket leaves a noncurrent version. | Deleted evidence stays recoverable for `fleet_evidence_noncurrent_days` (default 35). | State this period in the retention schedule and deletion certificates. |
| F10 | Fixed | Core `network.tf`: the Secrets Manager endpoint used the service SG (no 443 ingress). | Task calls to Secrets Manager would have been refused (Likely; never deployed). | Fixed in Core `7ec6a91`: dedicated endpoint SG. |
| F11 | Fixed (pending independent verification) | Deletion certificates listed objects storage failed to delete; the no-op backup provider reported delivery. | False compliance evidence on any backend. | Fixed in Fleet `2b04c1e` and `5ae718e` (author-run tests only). **Not fixed:** the document-expiry, WhatsApp and retention-notification no-op providers still return `delivered: true` (register R-10, R-11, R-12). |
| F12 | High | No production bootstrap for the first Platform Administrator or a customer tenant, and pilot import tooling accepts only loopback dev/test databases (Verified: `scripts/`). | A fresh RDS database cannot be populated safely without an ad-hoc procedure. | Author and review a one-off, audited bootstrap/import task before the first hosted environment (`PILOT_DEPLOYMENT_RUNBOOK.md` §4.1). |
| F13 | Medium | `S3_*`, `BACKUP_MANIFEST_ENCRYPTION_KEY`, several provider selectors, `PILOT_MODE` and `GIT_COMMIT` are read by code but missing from `CONFIGURATION_AND_SECRETS_INVENTORY.md` and, for several, from `.env.example` (Verified). | Secrets Manager shells and task-definition environment built from the inventory would be incomplete. | Update the inventory before authoring the task definition (`PILOT_DEPLOYMENT_RUNBOOK.md` §3.6). |
| F14 | Low | The S3 provider's comment says unconfirmed `upload-state=pending` objects expire "after a day"; §5.4 below says 2 days. | Documentation drift only; neither value is enforced by Fleet code. | Pick one value in the Core Terraform and align the provider comment. |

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
4. Set `STORAGE_PROVIDER=s3` only after verification (F2).
5. Keep the R2 bucket read-only for at least the rollback window. Delete it only with a separate approval.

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
- **Jobs:** an EventBridge Scheduler rule per cadence starts a small ECS task in the VPC that reads `JOB_SCHEDULER_TOKEN` from Secrets Manager and calls `POST https://<fleet host>/api/jobs/...`. This keeps the token out of Terraform state; an EventBridge API destination would put it there. The pilot job set is in `PILOT_DEPLOYMENT_RUNBOOK.md` §8. **Not authored yet.**

## 7. Edge

| Item | Design |
|---|---|
| Route 53 | Hosted zone for the GenBridge domain; `fleet.<domain>` alias to the ALB |
| ACM | Certificate in af-south-1 for the ALB. CloudFront, if used, needs one in us-east-1. |
| ALB | HTTPS listener (TLS 1.2+), host-based rule to `fleet-web`; no HTTP listener. Raise idle timeout (F4). **Not authored** — needs the domain. |
| CloudFront (optional) | Cache only `/_next/static/*`; forward everything else uncached with all cookies and headers. Never cache authenticated pages or `/api/health/*`. Not needed for the pilot. |
| WAF | AWS managed common rule set and rate-based rule on the ALB |

## 8. Monitoring

| Signal | Alarm |
|---|---|
| ALB target 5xx | > 1 % of requests over 5 minutes |
| ALB unhealthy hosts | ≥ 1 for 3 minutes |
| ECS memory | > 85 % for 10 minutes (F3) |
| RDS CPU / free storage / connections | CPU > 80 % for 15 min; storage < 20 %; connections > 80 % of max |
| Job failures | CloudWatch Logs metric filter on failed job runs |
| `retention.deletionIncomplete` | Metric filter on the audit action; page on any occurrence |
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
3. `terraform validate` and `terraform plan` reviewed; HTTPS listener, scheduler and alarms authored.
4. F1–F4 resolved or explicitly accepted in writing.
5. Staging rehearsal of §4.2 and §5.2 passed with recorded timings.
6. Restore drill passed on RDS.
7. Full Fleet test suite, e2e and production build green on the release commit. **Blocked on this workstation's memory** — commands: `npm test`, `npx playwright test`, `npm run build`, and `npm run pilot:rc` twice consecutively on the same commit.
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
