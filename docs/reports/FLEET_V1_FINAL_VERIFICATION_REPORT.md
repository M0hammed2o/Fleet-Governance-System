# GenBridge Fleet Governance V1 — Final Verification + AWS Sandbox + Pilot Readiness Report

| | |
|---|---|
| Date | 2026-09-15 |
| Audience | Mohammed (founder), deciding what to authorise next |
| Environment | Local Windows 10 workstation, Docker Desktop PostgreSQL, Terraform 1.16.2. No AWS account, remote database, provider or customer data was used. |
| Status vocabulary | COMPLETE · READY — CONFIG REQUIRED · READY — SANDBOX PLAN REQUIRED · PRODUCTION BLOCKER · BLOCKED — reason · PENDING INDEPENDENT VERIFICATION (fixed and tested by this session only) |

## 1. Verdict

**Fleet V1 is not yet INTERNAL UAT READY, and not REAL CUSTOMER PILOT READY.**

The code-side blockers this wave was asked to clear are fixed:
- **F1** (export link lifetime);
- **F2** (reads not routed by recorded provider);
- unbounded upload buffering;
- false "delivered" notification records;
- a scheduler-killing job-lock defect.

AWS infrastructure now passes `terraform validate`, with scheduler, alarms and an HTTPS seam authored.

**The release gate could not be completed.** At 01:29–01:31 SAST, Windows auto-updated WSL to 2.7.14.0, which shut down Docker Desktop's VM in the middle of the full test run. All 39 failures in that run are database disconnections, plus one earlier cleanup-hook timeout. Docker Desktop has not recovered. Every database-backed gate is **BLOCKED — Docker Desktop must be restarted by you**: full test re-run, Playwright, clean migrations, the restore drill, a fresh-database proof, `pilot:rc` ×2 and Core tests.

Checks that do not need Docker all passed on the current code:
- whole-project typecheck;
- ESLint;
- production build;
- Core typecheck, lint and build;
- Terraform fmt and validate;
- secret scans.

## 2. Fleet starting HEAD
`65f0a6f` on branch **`master`**. The brief said `main`; Fleet has only ever had `master` (upstream `origin/master`), and my previous report mislabelled it.

## 3. Fleet ending HEAD
The commit adding this report (a report cannot name its own hash). The last commit before it is `298509a`. Nothing pushed; Fleet is ahead of `origin/master`.

## 4. Core starting HEAD
`7ec6a91`.

## 5. Core ending HEAD
`26a2329`. Terraform only; no Core application code changed. Nothing pushed.

## 6. Commits created

| Repo | Commit | Summary |
|---|---|---|
| Fleet | `d994249` | Upload bodies bounded before buffering (201 MiB running limit, 2 concurrent video-sized uploads) |
| Fleet | `2419103` | F2: route existing evidence by recorded provider, tenant key guard. F1: 5-minute per-file export links, revocation |
| Fleet | `083992c` | Document-expiry, WhatsApp and retention no-op providers report "not delivered" |
| Fleet | `811daca` | Abandoned RUNNING job runs recovered (60 min); `retention.deletion_incomplete` log event |
| Fleet | `9a9231e` | UAT plan/five-minute UAT fields, storage policy, backup runbook, scheduler & monitoring doc, register, AWS readiness |
| Fleet | `298509a` | Onboarding data gaps; provider sandbox test pack |
| Fleet | (this report) | Report |
| Core | `846ba3f` | Terraform fmt/validate fixes; `fleet-scheduler.tf`, `fleet-monitoring.tf`, `fleet-edge.tf` |
| Core | `26a2329` | Keep automated evidence deletion unscheduled for the pilot (register R-07) |

**Not mine:** Fleet `1c85b5e` was committed during this wave by another Claude session (`enterprise-governance-platform-aa`). It added a readiness mismatch register and runbook edits, docs only. We coordinated by message; I staged only my own paths. That session reported you had told it it was the only session allowed to modify Fleet, while your brief to me also covers Fleet. **Please confirm which session owns Fleet going forward.**

## 7. Memory/resource state

| Measure | Value |
|---|---|
| Physical RAM | 16.2 GB total; free between 0.4 and 2.7 GB during the wave |
| Commit memory available | 17–20 GB (48 GB pagefile): large allocations do not fail, but heavy runs page |
| Claude Code processes | 6 (~1.3 GB): 5 started 13 Sept, 1 current |
| VS Code | 52 processes, ~4.3 GB |
| Chrome | 26 processes, ~2.7 GB |
| Docker Desktop VM | ~1.2 GB until it stopped at 01:30 |

No process was killed. The earlier "tsc out of memory" was caused by a 1.5 GB heap cap I had set, not the machine: whole-project `tsc` ran fine this wave.

## 8. Full Fleet test result

`npm test` (pretest DB setup, then `vitest run`, 2 workers), 1578 s:

| Files | Tests |
|---|---|
| 127 total: **111 passed, 16 failed** | 1171 total: **1129 passed, 39 failed, 3 skipped** |

**Root cause of the failures (Verified):**
- Docker's backend log shows "engine linux/wsl shutdown requested" at 01:30:31 SAST.
- Windows System log event 7045 shows the WSL services being (re)installed at 01:29:44 and 01:31:35 (WSL 2.7.14.0).
- The `docker-desktop` WSL distro is Stopped, and the engine API returns HTTP 500.
- The run ran at commit `9a9231e`, which contains every code change this wave. The distinct errors in the log are only `Connection terminated due to connection timeout` (4 blocks), `Connection terminated unexpectedly` (1), "Unable to start a transaction in the given time" (1) and one hook timeout. Vitest groups identical errors, so 36 failing tests share those blocks. A search of the log finds **no assertion errors**.

**One separate item:** `export-download-links.test.ts` failed its after-all cleanup hook (10 s timeout) earlier in the run, under load. The same file passed 12/12 in isolation and in the 158-test batch. Treat it as a load-sensitive flake to re-check.

**Gate status: INVALID — re-run required.** BLOCKED on Docker. No test was skipped or weakened to get green.

## 9. Playwright result
**BLOCKED — Docker Desktop down** (the dev server needs the database). Not run. Command: `npx playwright test`.

## 10. Typecheck result
`npx tsc --noEmit` (whole project): **exit 0, 0 errors, 159 s**, finished 01:00:41. That was after `811daca`, which contains every code change this wave. The only later code change is one comment in `s3-provider.ts` (`9a9231e`), and the production build (§12) compiled it.

## 11. Lint result
`npm run lint`: **exit 0, 232 s**, finished 01:05:25, after `811daca`.

## 12. Build result
`npm run build`: **exit 0, 277 s** at `298509a` (current code). Compiled in 99 s, 156 static pages, no warnings.

## 13. Pilot RC result
**BLOCKED — Docker Desktop down.** Not run. Required: `npm run pilot:rc` twice consecutively on the same commit. Every commit this wave resets that count.

## 14. Fresh migration result
**BLOCKED — Docker Desktop down.** Prepared but not run:
- a script that starts a separate throwaway `postgres:16-alpine` container with a random password;
- applies all 47 migrations from zero;
- checks `tenant_platform_links`, schema drift, seed and billing defaults;
- runs representative tests;
- destroys the container.

Commands also required: `npm run verify:clean-migrations`.

## 15. Core regression result

| Gate | Result |
|---|---|
| `pnpm typecheck --force` | Exit 0; 10/10 tasks, 0 cached, 36 s |
| `pnpm lint --force` | Exit 0; 7/7, 0 cached, 45 s |
| `pnpm build --force` | Exit 0; 6/6, 0 cached, 23 s |
| `pnpm test`, `pnpm test:security` | **BLOCKED — Docker Desktop down** (needs the `gb-test-pg` container on port 55432) |

The first non-forced run was a full Turbo cache replay; the forced run is the evidence.

## 16. Secret scan result

| Repo | Result |
|---|---|
| Fleet | `npm run security:scan`: passed, 1,023 tracked files, values not printed. Extra pattern scan: one match was a base64 PNG in synthetic pilot data (false positive); inline-password DB URLs all point at test hosts (`localhost`, `127.0.0.1`, `*.invalid`, `*.internal`, `db.example.com`). |
| Core | `node scripts/secret-scan.mjs`: clean, 300 files. Pattern scan: 10 DB URLs, all local disposable test databases on `localhost`. |
| Both | **No real secret found.** `.env.supabase.local` is gitignored and was not opened. |

## 17. F1 root cause
Export manifests embedded one signed URL per file, valid 24 h (`EXPORT_SIGNED_URL_EXPIRY_SECONDS`). On AWS a presigned URL dies with the temporary task-role credentials that signed it, and a day-long bearer link is a leak risk anyway. The retention UI never showed these links; they were only reachable through the export API.

## 18. F1 fix (`2419103`)
- The manifest stores metadata and checksums only.
- The export stays **available 24 h** (`EXPORT_AVAILABILITY_SECONDS`).
- `mintExportDownloadUrl` (`POST /api/retention/export-requests/:id/assets/:mediaAssetId/download-url`) re-checks, on every call:
  - `retention:EXPORT` permission;
  - tenant (a foreign export is simply not found);
  - READY status and inside the window;
  - the file is in the manifest;
  - the file is not deleted and its checksum is unchanged.
- It then mints a **5-minute** link from the file's recorded provider and audits it.
- `revokeExportRequest` ends availability with one conditional update and a single audit entry.
- Links stored by older exports are stripped when read.

## 19. F1 tests
`export-download-links.test.ts`, 12 tests covering:
- the 24 h window with 5-minute links;
- refresh audited per mint;
- concurrent refreshes;
- expiry;
- no stored links, and legacy links stripped;
- permission required;
- foreign tenant refused (mint and revoke);
- file not in manifest;
- revoked export;
- concurrent revokes produce one revocation;
- changed or deleted file;
- mixed-provider export.

Results: 12/12 isolated and in the 158/159 batch. Mutation (export lookup without tenant scope) was caught. **PENDING INDEPENDENT VERIFICATION.**

## 20. F2 root cause
`MediaAsset.storageProvider` was written on upload, but every read, signed link, delete, confirmation, cleanup and retention deletion used the currently configured `STORAGE_PROVIDER`. A switch (e.g. R2 → S3) would have aimed all existing-evidence operations at a bucket that does not hold the objects.

## 21. F2 fix (`2419103`)
- **Resolver:** new `lib/storage/provider-registry.ts`. New objects go to `current()`; existing objects go to `forRecorded(row.storageProvider)`.
- **Fail-closed rules:**
  - an unknown recorded provider is refused, never defaulted;
  - `local` is refused in production;
  - providers are built lazily;
  - the recorded name is never rewritten.
- **Tenant key guard:** `assertStorageKeyInTenant` requires a key to sit under its row's tenant before any provider call.
- **Routed call sites:** upload, presigned initiation and confirmation, failed-upload cleanup, replaceable delete, signed link, raw serve (local signatures only), retention deletion, invoice-PDF email attachment and OCR input.
- **Cleanup:** failed-upload cleanup now keeps rows it cannot clean (unknown provider, refused delete) instead of orphaning objects.
- **Presigned retry:** a retried presigned initiation no longer returns a read link.

## 22. F2 tests
`storage-provider-routing.test.ts`, 17 tests covering:
- resolver rules;
- tenant key attacks (other tenant, prefix trick, traversal, empty segments);
- a mixed local/R2/S3 tenant after switching the default to S3;
- no rewrite of the recorded provider;
- unknown provider fails closed with the record untouched;
- no fallback when the recorded provider is unavailable;
- production refuses local;
- a tampered row pointing at another tenant's object;
- retention deletion across providers, including a refusing provider and retry;
- an unknown provider is never certified as deleted;
- presigned confirmation on the recorded provider;
- oversized or unsized objects refused before reading;
- retry initiation returns no link;
- cleanup across providers;
- two overlapping cleanup runs.

Results: 17/17. Mutation (route by `current()` instead) was caught. **PENDING INDEPENDENT VERIFICATION.**

## 23. Mixed-provider behaviour
Asset A on local, B on R2, C on S3, default switched to S3: A links and deletes on local, B on R2, C on S3 (Verified by test with in-memory providers). Real R2 and S3 were not used; no credentials exist.

## 24. Direct-upload status
**PILOT LIMITATION.** The server-side presigned upload exists, but no web or mobile client uses it. All pilot uploads go through the app. A client rewrite was judged too destabilising for the pilot.

Mitigation (`d994249`), on the web, mobile and investigation upload routes:
- the body is read with a running **201 MiB** limit (413 before reading when the declared size is larger; oversized chunked bodies are cancelled);
- at most **2 video-sized uploads at once per process** (503 with `Retry-After: 30`).

Video policy for the pilot: photos by default; video for incidents only, at most 60 s. The duration limit is enforced in the capture component only; the server enforces 200 MiB and the content type.

## 25. Presigned confirmation memory behaviour
Confirmation now refuses objects that storage metadata reports as oversized or unsized **before** reading them. Files within limits are still read into memory for checksum and compression (image ceiling 25 MiB, video 200 MiB). OCR input is bounded by the 25 MiB document ceiling. Memory alarm authored.

## 26. S3 contract result
`s3-storage-provider.test.ts` (29 tests) was **not among the failed files** in the full run:
- hardened keys;
- cross-tenant copy refusal;
- traversal;
- signed headers;
- SSE-KMS;
- pending tag;
- health secrecy;
- storage classes, archive/restore;
- signed read, delete, metadata;
- config fail-closed.

Mutation checks were run on it in the earlier wave. It is still an S3 emulator: **COMPLETE WITH MOCK; never run against real S3.**

## 27. Export behaviour
Available 24 h; metadata-only manifest; 5-minute per-file links on request; revocable; audited. **No UI** for download or revoke (register R-23): API only, so a pilot export needs an engineer-assisted session.

## 28. Retention status

| Item | Status |
|---|---|
| Default retention | 365 days; V1 target is 18 months (548 days) per category, after the customer's legal owner signs off, **before the first real capture** (policy changes do not move existing dates; runbook §4.2) |
| Legal and investigation holds | Always block deletion (re-checked at completion) |
| Automated deletion | **Disabled for the pilot** (register R-07/R-13; scheduler job created DISABLED in `26a2329`) |
| Certificates | Truthful (earlier fix `2b04c1e`) and routed by recorded provider |

## 29. Backup/restore drill
**BLOCKED — Docker Desktop down.** `npm run verify:backup-restore` (dump → isolated restore → integrity checks) is part of `pilot:rc` and was not run this wave.

Customer-owned backup delivery remains an **external blocker**: there is no SFTP or S3 destination provider, and transfers honestly record FAILED.

## 30. Scheduler implementation/readiness
**READY — SANDBOX PLAN REQUIRED; values CONFIG REQUIRED.** Core `fleet-scheduler.tf`:
- EventBridge Scheduler → one short Fargate task per invocation, same Fleet image, POSTing to the job endpoint with the token from Secrets Manager;
- all 19 manifest jobs defined; 12 pilot jobs eligible;
- deletion, tracker, billing, WhatsApp, backup delivery and archive-usage jobs DISABLED;
- master switch off by default;
- DLQ, and scheduler IAM limited to RunTask plus PassRole.

**Safety (Verified):**
- one RUNNING row per job (partial unique index);
- abandoned runs recovered after 60 min (`811daca`, 3 tests incl. concurrent schedulers);
- constant-time token auth;
- per-job idempotency table in `docs/pilot/PILOT_SCHEDULER_AND_MONITORING.md`.

**Not operational anywhere yet:** a PRODUCTION BLOCKER until applied on the chosen host.

## 31. Monitoring readiness
**READY — SANDBOX PLAN REQUIRED; recipient CONFIG REQUIRED.** Core `fleet-monitoring.tf` defines an SNS topic and alarms on:
- log events `job.failed`, `job_runner.failed`, `job.abandoned_run_recovered`, `retention.deletion_incomplete`, API and mobile unhandled errors, and reconciliation build failures;
- ALB 5xx and unhealthy targets;
- no running task;
- ECS memory;
- RDS CPU, free storage and connections;
- S3 5xx;
- the scheduler DLQ.

**External uptime monitor:** not chosen.

**Gaps (R-22):** no dedicated log event for tracker-adapter, upload or backup-delivery failures.

## 32. Terraform fmt
Initially **failed** (alignment only, including pre-existing Core files). After `terraform fmt`: **`fmt -check -recursive` exit 0.**

## 33. Terraform init
`terraform init -backend=false`: **success.** hashicorp/aws 5.100.0, signed by HashiCorp. Provider cache kept in the scratchpad; the lock file was not committed because Core's `.gitignore` excludes it.

## 34. Terraform validate
Initially passed with 2 warnings: two pre-existing Core S3 lifecycle rules had no `filter`, which the provider says will become an error. After the fix and the new files: **"Success! The configuration is valid."**, no warnings.

## 35. Terraform plan
**PLAN BLOCKED — AWS SANDBOX CREDENTIALS REQUIRED.** No AWS environment variables, profiles, config files or CLI exist on this machine. Nothing applied.

## 36. AWS blockers
1. AWS account baseline and a sandbox account with credentials.
2. Founder review of `terraform plan`.
3. Domain and Route 53 zone (`fleet_domain_name`, `route53_zone_id`).
4. `fleet_base_url`, alarm email, RDS connection threshold.
5. Fleet database and login role on RDS.
6. Production bootstrap procedure (R-14).
7. External uptime monitor.
8. The Supabase → RDS rehearsal.

## 37. RDS readiness
**READY — SANDBOX PLAN REQUIRED.**
- PostgreSQL 16, encrypted with KMS, master password in Secrets Manager, 35-day PITR, deletion protection, final snapshot.
- Private subnets; database SG admits only the Core and Fleet task SGs; not publicly accessible (the default).
- `multi_az = false` is Core's frozen trigger (flip at the first paying production tenant): **PRODUCTION BLOCKER / founder decision** before a paying customer.

## 38. S3 readiness
**READY — SANDBOX PLAN REQUIRED.**
- Block Public Access and ACLs disabled.
- Versioning; SSE-KMS with a dedicated key and bucket keys.
- Bucket policy denies non-TLS access and non-KMS writes.
- Lifecycle: abort multipart, expire unconfirmed uploads after 2 days, noncurrent versions after 35 days; no age-based tiering.
- Optional CORS; request metrics for the 5xx alarm.
- App code: F1 and F2 fixed.

## 39. KMS/IAM readiness
**READY — SANDBOX PLAN REQUIRED.**
- **Fleet task role:** only the S3 calls the provider makes, plus KMS `GenerateDataKey`/`Decrypt` via S3.
- **Execution role:** secret values (six shells, values never in Terraform) plus KMS decrypt via Secrets Manager.
- **Job runner:** no task role.
- **CI:** OIDC deploy role scoped to the Fleet repo.
- **Scheduler role:** RunTask on the job task definitions only.
- **Credentials:** no static AWS keys anywhere.
- **Secrets Manager endpoint:** SG admits 443 from the task SGs.

One Low finding: job-runner tasks share the Fleet service SG and so have network reach to the database they don't need.

## 40. ALB/ACM/domain readiness
**READY — CONFIG REQUIRED.** `fleet-edge.tf` defines a DNS-validated ACM certificate, a shared HTTPS listener (TLS 1.3/1.2 policy, 404 default), a Fleet host rule and a Route 53 alias. All of it is count-gated: nothing is created without `fleet_domain_name` and `route53_zone_id`. No domain was invented.

## 41. UAT plan status
**Executable; not executed.** Owner, Office/Dispatch, Security and Mobile are covered: 62 cases (58 plus X-09–X-12).
- **Each case records:** preconditions (section-level, plus per-row steps), steps, expected result, pass/fail, evidence, tester, timestamp and notes.
- **OFF-04 corrected** to the real import behaviour (duplicates skipped).
- **X-09–X-12 added:** export link lifetime, cross-tenant/permission refusal, revocation, and the 413 upload limit.

## 42. Five-minute inspection UAT status
**Executable; not measured.** It records:
- start/end timing points T0–T6, including lookup time (T1 − T0) and decision/submission time;
- device and network condition;
- items shown and photos.

Acceptance:
- P90 ≤ 5:00 and median ≤ 3:00 per direction;
- every guard's median ≤ 5:00;
- ≤ 10 items;
- no typing except readings;
- no photo on routine events;
- A9: no required control skipped.

Sample: 30 departures + 30 returns, 3 guards, day and night.

## 43. Mobile/tablet verification
- **Automated:** Playwright responsive specs exist (390/820/1440/1920 px; phone and tablet widths for Document Centre/OCR review), but Playwright is **BLOCKED** this wave.
- **Physical Android:** camera, keystore and deep-link behaviour have **never been verified on hardware**; that is a human step (UAT MOB-01–MOB-10).

## 44. Import verification
- **Tests:** `pilot-v1-tenant-import.test.ts` (13 tests) was not among the failed files in the full run. It covers tenant binding (CSV tenant columns ignored), formula injection, in-file and DB duplicates (skipped on re-run), foreign-key errors, commit, audit and permission.
- **Not tested:** concurrent double commit.
- **Synthetic customer import run:** **BLOCKED — Docker Desktop down.**
- **Pilot tooling limit:** accepts only loopback databases, so there is no production bootstrap (R-14).

## 45. Telematics sandbox readiness
**READY — EXTERNAL CREDENTIALS REQUIRED.**
- Provider-neutral contract, conformance suite and synthetic simulator exist (asset ids `SYNTHETIC-…`; production rejects mock and synthetic).
- Every real provider fails closed; no adapter exists.
- The per-provider credential checklist (Ctrack, Netstar, MiX/Powerfleet, Cartrack, Tracker, other) is in `docs/pilot/PROVIDER_SANDBOX_TEST_PACK.md`, with all capabilities to be confirmed rather than assumed.
- No credentials exist; nothing was connected.

## 46. WhatsApp status
**Not delivered.** Template, preference and generation logic exist. There is no approved Meta sender or BSP. The no-op provider now records FAILED (not SENT) and meters nothing (`083992c`).

## 47. Email status
**Not delivered.** No transactional provider. Every no-op email and notification provider reports "not delivered".

## 48. OCR status
**COMPLETE WITH MOCK.** Synthetic provider only; every value needs human confirmation; no accuracy measured on real documents. Real-document test cases OCR-01–OCR-05 (licence, PDP, delivery note, fuel receipt, unsupported) are prepared.

## 49. Face/liveness status
Not a pilot blocker. No approved provider or licensing; production biometric activation blocked by `facial:readiness`. Pilot fallback: the guard manually verifies the assigned driver. The UI label was not re-verified this wave (UAT SEC-02).

## 50. Commercial configuration
**Consistent in code** (Verified):
- schema and latest migration defaults: 399900 base, 12900 per vehicle, 5 users, 7900 per extra user, 25 GiB storage, 100 GiB transfer;
- the seed matches;
- docs match.

**Stale references:**
- `TESTING.md:580` and `TODO.md:252` still call R6,484 "the approved worked example" (Low);
- `WORKLOG.md` is history;
- the old migration defaults are superseded by a later migration;
- `billing-money.test.ts` inputs are labelled historical;
- `e2e/billing-workflow.spec.ts` creates old-price test agreements (R-16: check the pilot DB before the first invoice).

No negotiated agreement was altered.

## 51. Storage quota status
25 GiB per tenant, platform-wide; warnings at 70/85/95/100 %; never blocks gate workflows. Estimate ~0.8 GB/month for a 30-vehicle fleet (Derived, not measured). Video budget ≤ 20 incident videos per month. Add-ons: **BLOCKED — FOUNDER DECISION** (not sold).

## 52. Transfer metering status
**DEFERRED.** Not metered; the Usage page shows "not available". Metering needs S3 access logs or CloudWatch byte metrics, or proxied downloads, which is not cheap or safe to add now. No automatic enforcement is claimed.

## 53. Remaining Critical findings
None known.

## 54. Remaining High findings

| # | Finding |
|---|---|
| H1 | **Release gate not passed**: full test re-run, Playwright, clean migrations, restore drill and `pilot:rc` ×2 blocked by the Docker outage |
| H2 | R-14: no production bootstrap for the first platform administrator or customer tenant; import tooling is loopback-only |
| H3 | All fixes this wave are self-verified only (pending independent verification) |

## 55. Remaining Medium findings
- R-15 configuration inventory gaps.
- R-16 pricing check on the pilot DB.
- R-23 no export download/revoke UI.
- Load-sensitive cleanup-hook timeout in `export-download-links.test.ts`.
- Concurrent import commit and cleanup-vs-confirmation races not tested.
- RDS single-AZ (founder trigger).
- No external uptime monitor.

## 56. Remaining Low findings
- Video duration not enforced server-side.
- Job runners share the Fleet SG (unneeded database reach).
- Stale R6,484 labels in `TESTING.md` and `TODO.md`.
- R-22 monitoring event gaps.
- Terraform lock file not committed (repo policy).
- Retention notices recorded but not delivered.

## 57. Findings fixed (this wave, pending independent verification)
- F1;
- F2;
- unbounded upload buffering;
- whole-object read before size check on confirmation;
- read link returned by presigned retry;
- R-10, R-11, R-12 false delivery;
- abandoned job runs blocking a job forever;
- Terraform fmt and lifecycle-filter warnings;
- deletion job wrongly enabled in the first scheduler draft;
- F14 comment drift;
- UAT plan missing record fields and wrong OFF-04 expectation;
- onboarding checklist missing items.

## 58. Findings deferred
- Direct client upload (F4).
- Server-side video transcoding.
- Physical storage tiering (archive is status-only).
- Transfer metering.
- Storage add-on pricing.
- Export UI.
- Structured-record export.
- Cancel-during-recovery for deletions (R-13).
- Migration helper for moving existing objects between providers (procedure documented; no evidence migrated).
- Core cutover APIs (service auth, usage ingest, entitlement check, bearer tokens).

## 59. External blockers
- **Now:** Docker Desktop restart (local).
- **AWS:** sandbox account and credentials.
- **Hosting:** domain and DNS.
- **Tracker:** provider, contract and sandbox or read-only credentials.
- **Messaging:** Meta WhatsApp sender; email provider.
- **OCR:** provider and sample documents.
- **Face verification:** provider and licence.
- **Monitoring:** uptime vendor.
- **Backups:** customer backup destination provider.
- **People:** human UAT testers; Android devices.

## 60. Pilot Customer #1 information still required
- Company legal and trading name, registration number, VAT number.
- Sites, gates, operating hours, gate network coverage.
- Gate devices (make/model, Android version, asset tags).
- Vehicles and drivers (CSV templates); users and roles.
- Tracker provider, contract/account number, written data-access authorisation, read-only or sandbox credentials.
- Notification recipients and roles.
- Retention periods signed off by the legal owner.
- Two named deletion approvers.
- Backup/export preference.
- Support and after-hours escalation contacts, Information Officer.
- Named UAT testers per persona.
- Final sign-off owner.

No payment or PSP information is needed.

## 61. INTERNAL UAT READY?
**NO.**

**Met:**
- typecheck, lint, build;
- F1 and F2 fixed;
- scheduler plan complete;
- no known Critical software defect.

**Not met:**
- full tests green (run invalidated by the Docker outage);
- Playwright;
- clean migrations;
- `pilot:rc`;
- storage backend chosen for internal UAT (recommendation §66).

Once Docker is restored and those gates pass, this can likely flip to YES without further code work.

## 62. REAL CUSTOMER PILOT READY?
**NO.** Hosting not selected; object storage not configured; scheduler and monitoring not operational; retention not configured; no restore drill; no human UAT; five-minute target not measured; customer data not collected; limitations not yet formally disclosed; R-14 open.

## 63. Estimated engineering readiness %
**~80 %.** Engineering judgement, not measured: code-side blockers are cleared, but the release gate is not yet proven.

## 64. Estimated operational pilot readiness %
**~40 %.** Judgement: no hosting, scheduler, monitoring, UAT or customer data yet.

## 65. Recommended pilot hosting

**Recommendation: B, AWS af-south-1, for Pilot Customer #1's real data. Use A (Render + Supabase) only for internal UAT with synthetic data while AWS is provisioned.**

| Factor | A: Render + Supabase | B: AWS af-south-1 |
|---|---|---|
| Current readiness | A demo deployment was reached earlier (at 32 migrations; now 47, including a column-dropping migration) | Terraform validated; never planned or applied; no account baseline |
| Data residency (POPIA) | Region of the existing Render and Supabase projects **Unknown** (not inspected: remote access forbidden); a cross-border transfer needs written agreement | In-country by design |
| Storage | R2 with static keys (S3 provider refuses static keys in production) | S3 with IAM role, KMS, lifecycle, alarms |
| Bandwidth cost | R2 has no egress fees (Likely; not re-checked) | S3/CloudFront egress billed; pilot volume small (~0.8 GB/month stored) |
| Scheduler / monitoring | Render cron + external monitor (not authored) | Authored in Terraform |
| Time to pilot | Shortest if residency is acceptable | Needs account, plan review, apply, DNS, CI, data load: weeks, not days (Likely) |
| Migration effort later | A second move (DB dump/restore + evidence copy) after the pilot, touching real customer evidence | None; the pilot starts on the target |
| Rollback | Familiar path | New path; circuit-breaker deploys and snapshots authored |
| Operations | Less to run | More to run, mostly managed services |

**Why B:** it avoids migrating real customer evidence mid-pilot, keeps personal data in South Africa, and uses the only storage path with IAM-role credentials. **Choose A for the customer only if** the pilot date cannot wait for AWS **and** the customer agrees in writing to the cross-border processing.

## 66. Recommended pilot storage

**S3 for Pilot Customer #1** (with AWS hosting). F1 and F2 are fixed; it has IAM-role credentials, KMS, lifecycle and alarms. It has been emulator-tested only, so the first sandbox apply must include a real upload/read/delete smoke test.

**Internal UAT:** local storage on a single-instance synthetic environment is acceptable. R2 only if staging runs on Render.

**Never** local disk for real evidence (production refuses it).

## 67. AWS SANDBOX PLAN READY?
**YES.** `terraform validate` passes and the only thing blocking `plan` is the absence of sandbox credentials. That meets the brief's gate definition.

## 68. AWS PILOT DEPLOYMENT SAFE TO AUTHORISE?
**NO.** The plan has never been produced or reviewed, there is no account baseline, and the release gate has not passed. Authorise next: a sandbox account and `terraform plan` for your review.

## 69. Telematics sandbox safe to authorise?
**YES, conditionally:** a provider **sandbox** in a non-production environment, with synthetic or written read-only data, following `PROVIDER_SANDBOX_TEST_PACK.md` §2 and the conformance suite. **No** live customer tracker credentials.

## 70. Production deployment safe to authorise?
**NO.**

## 71. Exact remaining actions before first pilot login

**Engineering:**
1. **You:** restart Docker Desktop (quit it from the tray, then start it; if it will not start, run `wsl --shutdown` first or reboot after the WSL update). Confirm which Claude session owns Fleet (§6).
2. **Engineering:** re-run `npm test` and `npx playwright test`, then the fresh-DB script. Then `npm run verify:clean-migrations`, `npm run verify:backup-restore`, Core `pnpm test` and `pnpm test:security`. Finally `npm run pilot:rc` twice on the same commit.
3. **Independent session:** re-run the storage, export, notification and job tests for the pending-verification fixes.

**Founder decisions and provisioning:**
4. **You:** decide hosting (§65) and storage (§66); provide an AWS sandbox account.
5. **Engineering:** `terraform plan`; you review it; apply to sandbox only; S3 smoke test.
6. **Engineering:** production bootstrap procedure (R-14); configuration inventory (R-15).
7. **You/ops:** domain, alarm email, uptime monitor; enable the scheduler.

**Customer and pilot:**
8. **Customer:** §60 data; legal sign-off of retention; configure 548 days before the first capture.
9. **Customer + GenBridge:** human UAT and the five-minute measurement; written limitation disclosure (register §3).
10. **Engineering:** import the customer data with preview, then commit; run the pricing check on the pilot DB (R-16); first login.

## 72. Mandatory next-prompt changes
1. Fleet branch is `master`, not `main`.
2. Start by confirming Docker Desktop is healthy (`docker info`), then run the blocked gates in §71 step 2. Do not re-fix F1/F2.
3. Name which Claude session may modify Fleet, to avoid concurrent writers.
4. Provide AWS sandbox credentials (or state that plan stays blocked) and the hosting decision.
5. Keep the pilot controls: deletion unscheduled (R-07), WhatsApp and tracker jobs disabled, no live credentials.
6. Treat fixes from this wave as needing independent verification.
7. Unchanged: no push, no production deploy, no apply, no remote Supabase, no evidence migration, no Core cutover.
