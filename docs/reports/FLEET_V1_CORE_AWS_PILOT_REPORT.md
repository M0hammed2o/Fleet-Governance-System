# GenBridge Fleet Governance V1 — Core Integration + AWS Storage Readiness + Pilot Completion Report

| | |
|---|---|
| Date | 2026-09-14 |
| Audience | Mohammed (founder), deciding what to authorise next |
| Verification posture | **Targeted only** (founder decision: memory-constrained workstation). Full suite, e2e, production build, fresh-database replay and Core regression were **not run**; the exact commands are in §65–§69. |
| Status vocabulary | COMPLETE · COMPLETE WITH MOCK · READY — EXTERNAL CREDENTIALS REQUIRED · DEFERRED — OUTSIDE V1 · DEFERRED — FOUNDER DECISION · BLOCKED · NOT BUILT · NOT RE-VERIFIED (exists in code and earlier phase reports; not exercised this session) |

Founder decisions applied this session: pricing **R3,999 base incl. 5 users + R129/vehicle + R79/extra user** (supersedes the brief's R299/vehicle); **pilot on Fleet's own identity, tenancy and billing, Core cutover after the pilot**; pilot docs adopted and corrected; targeted verification now, full verification later.

---

## 1. Verdict
Fleet V1 is **not yet ready for a real customer**. This session made evidence storage AWS-capable (S3 provider with mock-backed tests) and fixed two defects that produced false compliance evidence. It also completed the pilot pack and runbooks, authored Fleet's AWS infrastructure (not applied), and built the tenant ↔ Core organisation link with a cutover plan. The remaining blockers are external or human: hosting decision, storage credentials, a job scheduler, human UAT, and full verification on a machine with enough memory.

## 2. Fleet starting HEAD
`6ae53c5` (branch `main`; local only).

## 3. Fleet ending HEAD
The commit that adds this report (the report cannot name its own hash). Last code/doc commit before it: `c20b676`. Nothing pushed.

## 4. Core starting HEAD
`91a2ef7`.

## 5. Core ending HEAD
`7ec6a91` (Terraform only; no Core application code changed). Nothing pushed.

## 6. Commits created
| Repo | Commit | Summary |
|---|---|---|
| Fleet | `c77d23f` | AWS S3 evidence provider, hardened keys, tiering, S3 config validation, 29 tests |
| Fleet | `889e693` | Seed the confirmed commercial model (was R1,999/R299) |
| Fleet | `208c315` | Pilot activation pack (7 docs); commercial docs aligned to R3,999 + R129 |
| Fleet | `2b04c1e` | Fix: deletion certificates no longer attest evidence that storage failed to delete |
| Fleet | `5ae718e` | Fix: a backup transfer that sent nothing is FAILED, not TRANSFERRED |
| Fleet | `d31e1c9` | Backup/retention runbook, pilot deployment runbook, AWS migration readiness |
| Fleet | `b467780` | Tenant ↔ Core organisation link (migration 47) and Core cutover plan |
| Fleet | `c20b676` | JOB_MANIFEST: 5 registered jobs were missing |
| Fleet | (this report) | Report |
| Core | `7ec6a91` | Fleet Terraform (`fleet.tf`); Secrets Manager endpoint SG fix; DB SG admits Fleet |

## 7. Fleet architecture before
A self-contained Next.js + Prisma + PostgreSQL product with its own platform: bcrypt passwords, opaque revocable sessions (cookie and native bearer), resource:action RBAC with 9 tenant roles, its own audit log, invoicing, notifications, OCR (synthetic), telematics (mock/synthetic) and investigations. Storage providers were `local` and `r2` (R2 never credentialed). A Render + Supabase demo deployment was reached earlier with 32 migrations. There was no link to GenBridge Core.

## 8. Fleet architecture after
Same product boundaries, plus:
- an `s3` storage provider (tenant-prefixed random keys, SSE-KMS, signed-header presigned uploads, lifecycle operations, cross-tenant copy refused);
- staging/production rules that force the IAM role and KMS;
- a `tenant_platform_links` table mapping tenant → Core organisation (informational);
- Fleet AWS definitions in Core's Terraform (separate ECR, roles, bucket, KMS key, secrets, security group, CI role).

Identity, tenancy, RBAC and billing remain Fleet-local by founder decision.

## 9. Core integration summary
**Link COMPLETE; adapters DEFERRED — FOUNDER DECISION.** Core lacks the product-facing APIs a cutover needs: service-to-service auth, usage ingest, entitlement check, and bearer tokens for native clients (Verified: Core's HTTP surface is cookie-session only, with no such routes). Plan: `docs/architecture/CORE_INTEGRATION_CUTOVER_PLAN.md` (phases 0–9 with switch criteria and rollback).

## 10. Identity integration
DEFERRED — FOUNDER DECISION (cutover phase 4). Needs a Core bcrypt verify-and-rehash import or a forced reset, plus Core bearer tokens.

## 11. Tenancy integration
Link COMPLETE: platform-admin only, UUID only, one-to-one, audited, 8 DB tests including concurrent double-link. Adapter DEFERRED (phase 5). The tenant is always taken from the session, never from browser input.

## 12. RBAC integration
DEFERRED — FOUNDER DECISION (phase 5): role mapping of 9 Fleet roles to Core roles.

## 13. Role workspace status
NOT RE-VERIFIED. Role-scoped areas exist (`/gate`, `/admin`, `/platform`, `/investigations`, `/external-auditor`, `/dashboard`, `/analytics`). No UI was run this session.

## 14. Vehicle module
NOT RE-VERIFIED. `Vehicle`, tyres, use policies and billable snapshots exist. Billable snapshot at R3,999 + R129 passed this session (`billable-vehicle-repository.test.ts`, in the 60-test batch).

## 15. Driver module
NOT RE-VERIFIED. `Driver` and identity reference exist; driver import passed (tenant import tests).

## 16. Assignment module
NOT RE-VERIFIED. `DriverVehicleAssignment` exists.

## 17. Dispatch
NOT RE-VERIFIED. `MovementAuthorisation` / movements exist; earlier phase reports describe it as mature.

## 18. Gate-out
NOT RE-VERIFIED. Gate events with inspection items exist; `gate-event-tenant-isolation` tests exist (not run this session).

## 19. Gate-return
NOT RE-VERIFIED. Same gate-event workflow.

## 20. Inspections
NOT RE-VERIFIED. Templates and items exist; five-minute inspection UAT script written (`docs/pilot/FIVE_MINUTE_INSPECTION_UAT.md`), **not executed by a human**.

## 21. Cargo/load
Partial. A `CARGO_EVIDENCE` media category exists; there is no cargo/load domain model.

## 22. Tools/items
NOT BUILT. No issued-items or tools model.

## 23. Reconciliation
NOT RE-VERIFIED. `Reconciliation` and discrepancies exist. Tracker-backed reconciliation needs a live tracker (§41).

## 24. Exceptions
NOT RE-VERIFIED. `ExceptionType` / `Exception` exist; unresolved exceptions block evidence deletion (tested, retention suite 40/40).

## 25. Approvals
NOT RE-VERIFIED. Movement authorisation, approval delegation, investigation approvals and dual-control deletion (tested this session) exist.

## 26. Fuel
DEFERRED — OUTSIDE V1. No fuel model; `MVP_SCOPE.md` freezes it out of V1.

## 27. Incidents
NOT BUILT as a module. Investigations cover case handling; there is no incident entity.

## 28. Compliance
NOT RE-VERIFIED. `ComplianceDocument`, expiry rules and notifications exist. The expiry jobs were missing from `JOB_MANIFEST.md` (fixed `c20b676`).

## 29. Documents
NOT RE-VERIFIED. Document storage uses the same provider layer as evidence.

## 30. OCR
COMPLETE WITH MOCK (synthetic provider only; every extracted value needs human confirmation). Real OCR: READY — EXTERNAL CREDENTIALS REQUIRED.

## 31. Audit
COMPLETE (Fleet-local). New actions this session: `retention.deletionIncomplete` and `platform.tenant.core_link_created` / `core_link_removed`. The Core audit adapter is DEFERRED, with a recommendation to keep Fleet's domain audit (plan C3).

## 32. Notifications
In-app works. Email: `noop`. WhatsApp: channel exists; READY — EXTERNAL CREDENTIALS REQUIRED (no approved Meta sender).

## 33. Storage abstraction
COMPLETE. `ObjectStorageProvider` plus an optional lifecycle interface, kept off the base interface so local/R2 have no throwing stubs. A shared contract suite runs against local and S3.

## 34. S3 readiness
COMPLETE WITH MOCK / READY — EXTERNAL CREDENTIALS REQUIRED. 29 tests against an in-memory S3 emulator using the real AWS SDK signer. Never run against real S3.

## 35. Evidence upload flow
Server upload: COMPLETE (magic bytes, size, compression, checksum of stored bytes). Presigned direct upload: server side COMPLETE; **no client uses it** (earlier docs overstated this). Confirmation buffers the whole object (finding F3).

## 36. Evidence download flow
COMPLETE: 5-minute signed reads, access audited at mint time. On S3 these are bearer URLs (F8). **Export links last 24 h, but AWS temporary credentials will cut them short** (F1, High).

## 37. Storage lifecycle
- Code: archive/restore operations exist on S3 but are unused; "archive" in the app only sets a status (F7).
- Infrastructure: lifecycle rules authored (abort multipart, expire unconfirmed uploads, expire noncurrent versions); not applied.
- Deletion: dual control, 30-day recovery, holds respected, certificates now truthful (`2b04c1e`).

## 38. Storage metering
Storage bytes metered with a warning ladder (70/85/95/100 %), never blocking operations. **Transfer is not metered.** Add-on pricing unresolved (M5).

## 39. Telematics adapter
COMPLETE (provider-neutral contract, registry, conformance suite, normalisation, provenance, geofence/stop/distance engines). Real providers (Ctrack, Netstar, MiX, Cartrack, Tracker, custom) fail closed.

## 40. Mock telematics
COMPLETE WITH MOCK (mock and synthetic simulator; rejected in production by config validation).

## 41. Live telematics blockers
READY — EXTERNAL CREDENTIALS REQUIRED. Needs a selected provider, API documentation, sandbox, authorised credentials and a data agreement (`docs/pilot/TRACKER_ACTIVATION_CHECKLIST.md`). No credentials exist; none were connected.

## 42. Geofencing
NOT RE-VERIFIED. `Geofence` model, geofence engine and site link exist; they depend on tracker data for live use.

## 43. Face/liveness status
COMPLETE WITH MOCK. There is an on-device descriptor engine, an active liveness challenge, AES-256-GCM template encryption and a simulator (refused in production). Production biometric activation is BLOCKED by `facial:readiness` (provider, licensing, POPIA sign-off).

## 44. Imports
**COMPLETE (correction):** earlier in this session I reported real import tooling as absent; that was wrong. `src/lib/import/tenant-import.ts` does write-capable two-phase preview/commit, takes the tenant from the session only, blocks formula injection and makes re-runs idempotent. `pilot-v1-tenant-import.test.ts` passed 13/13 this session. `PILOT_V1_READINESS.md` still calls import "not built"; that line is stale.

## 45. Audit pack
Partial. External-auditor access grants and logs, investigations, governance PDFs and deletion certificates exist. There is no single exportable "audit pack" bundle.

## 46. Reporting
NOT RE-VERIFIED. Governance analytics PDF and pilot governance summary PDF exist.

## 47. Fleet product registration (in Core)
DEFERRED — FOUNDER DECISION (cutover phase 1). Not registered in Core's `billing.products` or meters.

## 48. Subscription integration
DEFERRED — FOUNDER DECISION. The pilot is billed by Fleet's own invoicing at the confirmed prices (seed fixed `889e693`; docs aligned `208c315`).

## 49. Entitlements
DEFERRED. Core has no entitlement-check API; Fleet has no plan gating in V1.

## 50. Vehicle meter
Fleet-local COMPLETE (billable-vehicle snapshot, R5,934.00 worked example tested). Reporting to Core DEFERRED (phase 3, needs a Core usage-ingest API).

## 51. Control Centre visibility
NOT COMPLETED. Fleet does not push telemetry to Core's Control Centre (ADR-025 contract). DEFERRED with the cutover.

## 52. AWS ECS readiness
READY — EXTERNAL CREDENTIALS REQUIRED. Task definition (1 vCPU / 2 GB, X86_64), service with circuit breaker, target group on `/api/health/live`, ECR, logs and CI OIDC role are authored. Not validated; no HTTPS listener (needs domain + ACM), so the service cannot be created yet.

## 53. AWS RDS readiness
READY — EXTERNAL CREDENTIALS REQUIRED. Shared RDS PostgreSQL 16 (Core `data.tf`) with a separate Fleet database and role; DB security group admits Fleet. Supabase → RDS procedure written (dump/restore, verification, cutover, rollback that never touches Supabase data). No Supabase SDK or Postgres extensions in Fleet (Verified).

## 54. AWS S3 readiness
READY — EXTERNAL CREDENTIALS REQUIRED. Bucket authored with: block public access, ACLs disabled, versioning, SSE-KMS with dedicated key and bucket keys, TLS-only and KMS-only bucket policy, lifecycle rules, optional CORS limited to the signed headers.

## 55. IAM/KMS/Secrets readiness
READY — EXTERNAL CREDENTIALS REQUIRED.
- Task role limited to the exact S3 calls the provider makes, plus KMS via S3.
- Secrets injected by a separate execution role (six shells; values never in Terraform).
- Fixed a Core bug: the Secrets Manager endpoint's SG had no 443 ingress (Likely; never deployed).

## 56. Observability
Design only (alarms list in AWS readiness §8). The monitoring provider is not wired; health endpoints exist. `retention.deletionIncomplete` is recommended as a paging signal.

## 57. Backups/restore
- Platform backups: designed (RDS PITR 35 days, snapshots before migrations, S3 versioning). The restore drill is written; `verify:backup-restore` is local proof only.
- Customer-owned backup delivery: **not operational** (no provider); now honestly FAILED instead of falsely TRANSFERRED (`5ae718e`).

## 58. OpenAPI/SDK
NOT BUILT in Fleet (no OpenAPI spec). Core has OpenAPI; Fleet would consume Core's SDK at cutover.

## 59. UI/mobile/tablet status
NOT RE-VERIFIED. The web app is responsive per earlier Playwright suites (not run). The Android Capacitor app exists; **physical-device verification has never been done** (camera, Keystore, deep links).

## 60. Security findings
| # | Finding | Status |
|---|---|---|
| S1 | Deletion certificate attested evidence whose storage delete failed (errors swallowed) | **Fixed** `2b04c1e` |
| S2 | No-op backup provider (production default) reported delivery; restore attestation possible for a backup never sent | **Fixed** `5ae718e` |
| S3 | Core Terraform: Secrets Manager endpoint SG blocked task HTTPS | **Fixed** `7ec6a91` (unvalidated) |
| S4 | 24 h export URLs vs temporary AWS credentials (F1) | Open, High, before AWS cutover |
| S5 | Reads ignore `storageProvider` → provider switch strands evidence (F2) | Open, High, before any provider switch |
| S6 | S3 presigned GET is a 5-minute bearer link (F8) | Accepted for V1 |
| S7 | Staging/production reject static S3 keys and endpoint overrides | By design (tested) |
| S8 | Cross-tenant S3 copy, path traversal and foreign keys refused | Tested (S3 suite) |

## 61. Concurrency findings
- Concurrent double-link of one Core organisation to two tenants: exactly one succeeds (tested).
- The due-deletions batch no longer aborts every remaining tenant when one tenant's storage fails (fixed, `2b04c1e`).
- A retry of an incomplete deletion certificates only this request's deletions, not an overlapping request's (tested).
- Upload confirmation memory under concurrent large videos (F3): open.

## 62. Findings fixed
S1, S2, S3 above. Also: commercial seed (M1), stale commercial docs (M2, M3) and test label (M4); storage policy missing `s3`; an onboarding checklist offering a non-existent archive add-on; 5 jobs missing from `JOB_MANIFEST.md`.

## 63. Findings deferred
F1–F4 and F7 (AWS readiness doc); M5 add-on pricing; transfer metering; retention default 365 days vs the 18-month target (a config task, and policy changes do not move existing dates); `BACKUP_MANIFEST_ENCRYPTION_KEY` missing from `.env.example`; video not transcoded; stale "import not built" line in `PILOT_V1_READINESS.md`.

## 64. External blockers
AWS account baseline; hosting decision (Render+Supabase vs AWS); domain and ACM; object storage credentials; scheduler and monitoring vendor; tracker provider and credentials; Meta WhatsApp sender; email provider; PSP (not needed for the pilot); OCR provider; facial verification provider and licensing; Android physical device; Pilot Customer #1's data and people (below).

**Still needed from Pilot Customer #1:** company legal details and VAT; sites, gates and operating hours; vehicle and driver lists (CSV templates in `pilot/import-templates/`); users and roles; tracker provider, contract and read-only credentials; notification recipients; retention periods signed off by their legal owner; named deletion approvers; whether they need an independent copy (manual export); support and escalation contacts; UAT testers and sign-off owner; devices for gate guards.

## 65. Test counts
Targeted, local Docker PostgreSQL, `--maxWorkers=1`:
| Run | Result |
|---|---|
| `s3-storage-provider` (new) | 29/29 (before the mid-session context summary) |
| Existing readiness/config tests | 28/28 (before the summary) |
| `billing-money` | 8/8 |
| `retention-repository` (3 new) | 40/40 |
| `backup-transfer-repository` (1 new) | 10/10 |
| `tenant-platform-link-repository` (new) | 8/8 |
| Batch: s3-storage-provider, pilot-v1-tenant-import, media-tenant-isolation, tenant-isolation, billable-vehicle-repository | 60/60 |

New tests written: 41 (29 + 3 + 1 + 8). **Full suite (124 files): BLOCKED** — `npm test`.

## 66. Security test counts
New security-relevant tests: S3 suite (key traversal, foreign keys, cross-tenant copy, signed headers, config rules, non-leaking health), 3 deletion-integrity, 1 false-delivery, 8 link authorisation/integrity/concurrency. Existing isolation suites run this session: `tenant-isolation`, `media-tenant-isolation` (in the 60/60 batch). Mutation checks confirmed that removing each fix or guard fails its tests (unhoistable headers, deletion failure branch, no-op delivery, link CONFIGURE guard).

## 67. Fresh migration result
BLOCKED (memory). Migration 47 was applied to the existing local test and dev databases; `prisma migrate diff` showed no drift for the new table. Command: `npm run verify:clean-migrations`.

## 68. Core regression result
Not run. No Core application code changed (Terraform only). Commands in the Core repo: `pnpm test`, `pnpm test:security`, `pnpm typecheck` (tests need the disposable test database configured as in earlier waves).

## 69. Lint/typecheck/build
- Focused `tsc` clean on every touched TypeScript file except `src/lib/jobs/jobs.ts`, whose import graph ran out of memory. That change is a two-line destructure, covered by eslint only.
- eslint clean on touched files.
- **Full `npx tsc --noEmit`, `npm run lint`, `npm run build`: BLOCKED** (memory).
- Terraform: HCL parsed and references resolve; `terraform validate`/`plan` BLOCKED (not installed).

## 70. Secret scan
Pattern scan of all lines added in both repos this session (AWS keys, private keys, PSP/GitHub/Slack tokens, credentialed Postgres URLs, JWTs): **no matches**. The test file uses an obvious placeholder key id. A repo-wide scanner was not run.

## 71. Remaining pilot risks
Zero human UAT ever executed; hosting and storage not decided; no scheduler (retention, cleanup and analytics jobs will not run); retention defaults to 365 days unless configured before first capture; untranscoded video fills storage; online-only gate workflow; tracker-dependent reconciliation unavailable without a provider; full verification pending.

## 72. Remaining production risks
F1–F4; single-AZ RDS until the first paying tenant; Terraform never planned; no monitoring; no customer backup delivery; the column-dropping migration (`20260831182802`) on any database still at 32 migrations; facial verification not licensed; Android unverified on hardware.

## 73. Estimated readiness percentage
Engineering judgement, not measured. Inputs: `PILOT_V1_READINESS.md` estimates plus this session's changes.
| Dimension | Estimate |
|---|---|
| Engineering (V1 scope) | ~75 % |
| AWS infrastructure readiness | ~45 % (authored, unvalidated, no listener, scheduler or alarms) |
| Evidence storage readiness | ~70 % (S3 built and mock-tested; F1/F2 open) |
| Core integration | ~10 % (link and plan only, by decision) |
| Pilot operational readiness | ~40 % (no human UAT, no scheduler, no hosting decision) |

## 74. Is Fleet V1 PILOT READY?
**No, not for a real customer.** It can support a supervised internal UAT on synthetic or manually imported data once the full suite, build and fresh-migration replay pass and a hosting target is chosen.

## 75. What exactly remains before first real customer test?
1. Free memory and run `npm test`, `npx playwright test`, `npm run build`, `npm run verify:clean-migrations`, `npm run pilot:rc`; fix anything that fails.
2. Founder: choose hosting (D1) and storage backend (D2); approve the storage add-on pricing (M5) or agree not to sell add-ons.
3. Provision object storage credentials and a scheduler; wire the pilot job set.
4. Configure retention per category before the first capture.
5. Run human UAT (`docs/pilot/PILOT_UAT_PLAN.md`, `FIVE_MINUTE_INSPECTION_UAT.md`) and record sign-off.
6. Collect Pilot Customer #1's data (§64) and import with preview/commit.
7. Disclose limitations in writing: online-only, no live tracker, no WhatsApp or email delivery, no customer backup delivery, synthetic OCR.

## 76. Is AWS deployment safe to authorise?
**No.** Terraform has never been validated or planned; there is no AWS account baseline, domain/ACM listener, scheduler or alarms; and F1 and F2 are open. It is safe to authorise the **next preparation step**: install Terraform, run `terraform validate` and `terraform plan` against a sandbox account, and review the plan.

## 77. Is telematics sandbox integration safe to authorise?
**Yes, conditionally**, for a provider **sandbox** in a non-production environment. The provider must be selected, sandbox credentials must come through the checklist, data must be synthetic or authorised read-only, and the conformance suite must pass before any real vehicle is mapped. It is **not** safe to connect live customer tracker credentials yet.

## 78. Is production Fleet deployment safe to authorise?
**No.** Full verification, human UAT, hosting and storage decisions, scheduler, monitoring, backups with a restore drill, and the §75 items are all outstanding.

## 79. Mandatory next-prompt changes
1. Use R3,999 base incl. 5 users + R129/vehicle + R79/extra user; drop R299/vehicle.
2. Treat Fleet-on-Core identity, tenancy and RBAC as post-pilot (founder decision), not a pilot gate.
3. Do not ask for "real tenant import tooling": it exists.
4. First instruction when memory allows: run the full verification commands in §75.1 and report results.
5. Ask for the hosting decision (Render+Supabase vs AWS) and storage backend before any deployment work.
6. Include Core scope for product-facing APIs (service auth, usage ingest, entitlement check, bearer tokens) if Fleet→Core cutover is wanted in the next wave.
7. Include fixes for F1 (export URLs) and F2 (per-asset provider routing, or a copy-then-switch plan) before any storage cutover.
8. Keep: no push, no deploy, no live PSP, no unauthorised tracker credentials, no other verticals.
