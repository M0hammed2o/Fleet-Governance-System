# Backup and Retention Runbook — Pilot V1

| | |
|---|---|
| Prepared | 2026-09-14, against commit `5ae718e`. Reviewed against code at `65f0a6f` (2026-09-14): cancel/reject rule corrected (§6.1), structured-record coverage gap added (§3.1), pilot deletion control added (§6.3), notification false-success noted (§4.1). Open items tracked in `PILOT_READINESS_MISMATCH_REGISTER.md`. |
| Audience | GenBridge operator on duty; Pilot Customer #1's administrator and legal/Information Officer |
| Status | Procedures for Pilot Customer #1. Behaviour marked **Verified** was read from source and, where stated, exercised by tests on the local test database. Nothing here has been run against a hosted environment. |
| Related | `STORAGE_MEDIA_POLICY.md` (limits, categories), `PILOT_DEPLOYMENT_RUNBOOK.md` (platform backups at deploy time), root `OPERATIONS_RUNBOOK.md` (incident, restore-drill rules), `JOB_MANIFEST.md` (schedules) |

There are **three separate things** people call "backup". Do not mix them up in customer conversations.

| # | What | Who owns it | What it protects against | V1 state |
|---|---|---|---|---|
| A | **Platform backup**: managed PostgreSQL backups plus object-storage versioning | GenBridge | Loss or corruption of the whole platform database or bucket | Provider feature; must be enabled and restore-tested before go-live (§2) |
| B | **Customer-owned backup**: a transfer of the tenant's export manifest to the customer's own SFTP or S3-compatible destination | Customer (destination), GenBridge (delivery) | The customer wanting an independent copy outside GenBridge | **Not operational in V1** (§3) |
| C | **Retention**: how long evidence is kept, holds, archive status and approved deletion | Customer policy, enforced by the platform | Keeping evidence too long or deleting it too early | Implemented; defaults need changing (§4–§6) |

---

## 1. Decisions needed before go-live

| # | Decision | Owner | Recommendation |
|---|---|---|---|
| BR1 | Retention days per media category | Customer legal owner | 18 months (548 days) standard; investigation evidence held while a case is open |
| BR2 | Platform RPO / RTO for the pilot | Mohammed | RPO ≤ 24 h (≤ 5 min if the database provider offers point-in-time recovery), RTO ≤ 24 h |
| BR3 | Does the customer need an independent copy (B) during the pilot? | Customer | If yes, use the **manual export** in §3.2 until a real delivery provider exists |
| BR4 | Deletion recovery window | Customer | Keep the 30-day default |
| BR5 | Who may approve deletion (must differ from the initiator) | Customer | Two named administrators |
| BR6 | Deletion completion during the pilot | Mohammed + customer legal owner | **Disabled operationally** (§6.3) until deletion checks backup success (register R-07) |

## 2. Platform backup (A)

### 2.1 Required before go-live

| Item | Requirement | Evidence to record |
|---|---|---|
| Database backups | Managed automated backups enabled; point-in-time recovery if offered; a **declared, bounded** retention window (recommend 35 days): long enough to recover, short enough that deleted data does not persist indefinitely in backups. State the window in the customer privacy notice. | Provider screenshot or setting export, stored outside the app |
| Object storage | Versioning **on** for the evidence bucket; a noncurrent-version expiry rule (e.g. 35 days) so deleted evidence does not persist indefinitely | Bucket configuration export |
| Encryption | Database and bucket encrypted at rest (S3: SSE-KMS in production — enforced by config validation) | Configuration export |
| Restore drill | One restore into an **isolated** database, checked as in §2.3 | Date, operator, result |
| Readiness flags | `BACKUP_STRATEGY` and `BACKUP_LAST_RESTORE_TEST_AT` set in the environment | Verified: without both, readiness item `backup.restore` reports `NOT_CONFIGURED`; with both it is `MANUAL_CONFIRMATION_REQUIRED` (a human must still confirm) |

`npm run verify:backup-restore` proves the restore procedure on a **local** database only. It is not a hosted backup.

### 2.2 Before every release

1. Take an on-demand database snapshot and record its reference outside application logs.
2. Only then run `npx prisma migrate deploy` (see `PILOT_DEPLOYMENT_RUNBOOK.md`).

### 2.3 Restore drill (quarterly, and before go-live)

1. Restore the latest snapshot into a **new, isolated** database. Never restore over the live database without an incident decision.
2. Point a throwaway app instance or `psql` session at it. Never point a live scheduler at a restored copy.
3. Check:
   - `_prisma_migrations` contains every migration in `prisma/migrations` (47 as of 2026-09-14), none failed;
   - tenant count and per-tenant row counts for users, vehicles, gate events and media assets match the source at snapshot time (counts only — do not export content);
   - a sample of media records can be read through a signed URL (object present in the bucket);
   - holds are intact: `legalHold` / `investigationHold` counts match the source.
4. Record date, operator, snapshot reference and results; update `BACKUP_LAST_RESTORE_TEST_AT`.
5. Destroy the drill database and any credentials created for it.

### 2.4 Evidence deleted by retention and bucket versioning

On a versioned bucket, deleting an object leaves a noncurrent version until the lifecycle rule expires it. A deletion certificate (§6) therefore means "removed from live storage; recoverable versions expire after the configured noncurrent-version period". State that period in the customer's retention schedule.

## 3. Customer-owned backup (B)

### 3.1 V1 state (Verified)

| Aspect | Behaviour |
|---|---|
| Configuration | Admin → Backup configuration: one destination per tenant, type `SFTP` or `S3_COMPATIBLE`, host/endpoint, path, and a credential **reference** (never the credential itself) |
| What is sent | The tenant's **export manifest** as JSON: file metadata and SHA-256 checksums only. Since `2419103` the manifest contains **no download links**; the evidence files themselves are not copied. |
| Coverage | **Media files only** (`createExportRequest` selects `MediaAsset` rows). Structured tenant records (movements, gate events, inspection answers, exceptions, reconciliations, document metadata, users/roles, audit log) are **not** in any customer export. Register R-06. For the pilot, structured records are protected only by the platform backup (A). |
| AWS note | On S3 with IAM task-role credentials a presigned URL stops working when the signing credentials expire, which is likely well before 24 h (`AWS_MIGRATION_READINESS.md` F1). |
| Link lifetime | An export stays **available for 24 hours** (`EXPORT_AVAILABILITY_SECONDS`). Each file's download link is minted on request (`POST /api/retention/export-requests/:id/assets/:mediaAssetId/download-url`, `retention:EXPORT`) and works for **5 minutes**; a new link can be requested any time within the 24 hours. Exports can be revoked early (`POST .../export-requests/:id/revoke`). The hourly `retention.expireExportLinks` job marks old exports expired. **No UI button exists for these requests yet** (API only). |
| Encryption | The manifest is encrypted with AES-256-GCM **only if** `BACKUP_MANIFEST_ENCRYPTION_KEY` (32 bytes, base64) is set. That variable is not yet listed in `.env.example`. |
| Delivery provider | **None exists.** Only a development console logger and a no-op provider. Since commit `5ae718e` the no-op provider (the default everywhere, including production) records the transfer as **FAILED** with the reason "No backup delivery provider is configured…". Before that commit it wrongly showed **Transferred**. |
| Retries | 3 attempts with back-off, then stops (`backup.deliverTransfers` job; listed in `JOB_MANIFEST.md` since 2026-09-14) |
| Restore verification | Manual attestation (method, notes, user), only allowed after a transfer reaches TRANSFERRED or VERIFIED |

**Consequence:** do not tell the customer that GenBridge delivers backups to their own storage during the pilot.

### 3.2 Interim procedure if the customer needs an independent copy

1. The customer administrator creates an export at Admin → Retention for the required categories and date range.
2. Within 24 hours, a user with retention export permission requests a download link for each file and saves it to storage the customer controls. Each link lasts 5 minutes; request it just before downloading. **There is no UI for this yet**: it is done through the API, so for the pilot it needs an engineer-assisted session (register R-23).
3. The customer checks each file's SHA-256 against the manifest's `checksumSha256`.
4. The customer records the date, scope, file count and checksum result in their own register.
5. Repeat on the agreed cadence (suggest monthly).

## 4. Retention policy (C)

### 4.1 Current behaviour (Verified)

| Item | Value |
|---|---|
| Default when no policy row exists | **365 days** per category (`DEFAULT_RETENTION_DAYS`) |
| Per-category override | `RetentionPolicy` (tenant, category): `retentionDays`, `archiveEligible` |
| Scheduled deletion date | capture date + category retention days, assigned on upload; `backfillMissingScheduledDeletionAt` fills older rows |
| Notifications | `retention.generateNotifications` (daily) finds evidence reaching a deletion milestone within 90 days; `retention.deliverNotifications` (hourly) sends them through `RETENTION_NOTIFICATION_PROVIDER` — **`noop` by default**, so nothing is sent until an email provider is approved. **Caution (Verified at `65f0a6f`):** `NoOpRetentionNotificationProvider` returns `delivered: true`, so records are marked delivered although nothing was sent (register R-12). Keep `retention.deliverNotifications` unscheduled until that is fixed. |

### 4.2 Configure the 18-month target (after BR1 sign-off)

1. Customer legal owner signs off days per category (record the signed decision).
2. Tenant administrator sets each category at Admin → Retention to the agreed value (548 days for 18 months).
3. Categories to set: `DRIVER_PORTRAIT`, `FACIAL_AUDIT`, `VEHICLE_INSPECTION_PHOTO`, `VEHICLE_INSPECTION_VIDEO`, `DAMAGE_EVIDENCE`, `CARGO_EVIDENCE`, `DELIVERY_DOCUMENT`, `INVESTIGATION_EVIDENCE`, `GENERATED_REPORT`, `OTHER_DOCUMENT`.
4. Check: Admin → Retention lists all 10 categories with the new value; the change is audit-logged.
5. **Changing a policy does not move existing dates** (Verified: `upsertRetentionPolicy` never touches `scheduledDeletionAt`, and the backfill only fills empty dates). Evidence captured under the 365-day default keeps its 365-day date unless extended item by item (`extendRetention`, audit-logged). **Set the policies before the first real evidence is captured.**

## 5. Holds

| Hold | Effect (Verified) | Who applies it |
|---|---|---|
| Legal hold | Blocks inclusion in a deletion request and blocks completion if applied during the recovery window | Authorised tenant administrator, with a reason (audit-logged) |
| Investigation hold | Same blocking effect; released through the investigation | Investigation workflow |
| Unresolved exception linked to the evidence's gate event | Blocks deletion | Automatic |

Holds never expire on their own. Review open holds monthly (Admin → Retention, "held" filter) and release only with a recorded reason.

## 6. Approved deletion

### 6.1 Workflow (Verified)

1. **Initiate** (administrator A): choose categories and optional date range. Evidence under hold or linked to an unresolved exception is excluded automatically.
2. **Approve** (administrator B — the initiator cannot approve or reject their own request). Evidence moves to `PENDING_DELETION` and a **30-day recovery window** starts.
3. **Cancel** (initiator) or **reject** (another administrator): **only while the request is still `PENDING_APPROVAL`**. (Corrected 2026-09-14; Verified: `cancelDeletionRequest` and `rejectDeletionRequest` both refuse any other status, and no code path moves an `APPROVED` request anywhere except completion.) **Once approved, the request cannot be cancelled.** The 30-day window is a delay, not an undo. The only way to stop deletion of specific evidence during the window is to place a **legal or investigation hold** on it (§5); holds are re-checked at completion and held items are skipped.
4. **Complete** after the window: the daily `retention.completeDueDeletions` job, or manually (`retention` APPROVE permission). Each item is re-checked; anything that gained a hold is skipped.
5. A **DeletionCertificate** is issued: categories, date range, file count, bytes, initiator, approver and a checksum manifest.

### 6.2 Storage failures during deletion (fixed in commit `2b04c1e`)

Before `2b04c1e`, storage delete errors were ignored and the certificate still listed the file. Now:

- a file storage refuses to delete stays `PENDING_DELETION`;
- **no certificate is issued**, the request stays APPROVED and is retried on the next run;
- the audit log records `retention.deletionIncomplete` with the failed and deleted item IDs (no provider error text);
- the manual "complete" action returns HTTP 503;
- when a retry succeeds, the certificate covers the files deleted in every run of that request.

**Operator action on `retention.deletionIncomplete`:** check storage health and permissions (the ECS task role needs `s3:DeleteObject` on the tenant prefix), fix the cause, and let the next daily run retry. Do not edit database rows by hand.

Commit `2b04c1e` was verified by its author on the local test database. It is pending independent targeted verification (register R-09).

### 6.3 Pilot control: deletion completion disabled (register R-07)

Deletion completion does **not** check that a platform backup, customer-owned backup or restore verification succeeded before evidence is removed (Verified: `completeDeletionRequest` checks request status, recovery window and per-item eligibility only). Until that check exists, the pilot runs with deletion **operationally disabled**:

1. Do **not** schedule `retention.completeDueDeletions` in the pilot environment (see `PILOT_DEPLOYMENT_RUNBOOK.md` §8).
2. Do **not** approve deletion requests for the pilot tenant during the pilot. Grant `retention` APPROVE only to the two named administrators (BR5), with a written instruction not to approve during the pilot. Because approval is irreversible (§6.1 step 3), this instruction is the effective control.
3. Any request that must legally proceed during the pilot is escalated to Mohammed. It then runs as a supervised, one-off deletion after a fresh platform backup and a recorded restore check.
4. Tell the customer in writing: "Automated deletion is not active during the pilot. Retention periods are recorded now and enforced after the pilot."

## 7. Archive

| Aspect | V1 behaviour (Verified) |
|---|---|
| "Move to archive" action | Sets the evidence status to `ARCHIVED` and reports archived bytes to the storage billing hook |
| Billing hook | No-op — archive usage is not invoiced |
| Physical tiering | **None.** Objects stay in their original storage class. The S3 provider can move objects to cheaper tiers (`archiveObject`: STANDARD_IA, GLACIER_IR, DEEP_ARCHIVE), but nothing calls it yet. |
| Archive pricing | `ARCHIVE_PRICING_TIERS` (R149/R299/R499/R899 per month) conflict with the commercial add-on list; see `PILOT_CONFIGURATION_DEFAULTS.md` §11, M5. Not shown to customers as prices (the storage dashboard displays only the tier label) and not invoiced (no-op billing hook); tracked as V2 in register R-04. |

Do not sell or promise archive storage during the pilot.

## 8. Offboarding / end of pilot

1. Customer confirms what to export; run §3.2 for the agreed scope.
2. Customer confirms receipt and checksums in writing.
3. Release holds only with the customer legal owner's written instruction.
4. Delete through §6 (dual control, recovery window, certificate) **only once the §6.3 pilot control has been lifted**, or as a supervised one-off deletion under §6.3 step 3. Give the certificate to the customer.
5. Platform backups containing the tenant expire under the backup retention period (§2.1). State that date to the customer; GenBridge does not edit backups.
