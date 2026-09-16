# GENBRIDGE FLEET GOVERNANCE V1 — PASSWORD LIFECYCLE + FINAL RELEASE GATE REPORT

**Date:** 2026-09-16 · **Wave:** narrow close-out (R-24 fix, R-14 verification, release gate, independent fix verification)
**Author:** implementation session. Self-verified except where an independent verifier is named.

---

## 1. Verdict

**CONDITIONAL — NOT YET INTERNAL UAT READY.**

Every gate that could be executed on this machine passed, including the R-24 password lifecycle and
its full required attack list. Four required gates could not be executed: the full Fleet test suite,
Playwright, backup/restore, and the two consecutive `pilot:rc` passes. They are blocked by machine
state, not by a defect — a live customer demo holds port 3000, and free RAM fell to 0.3 GB of 15.8 GB.

No Critical or High software finding is open. The release gate in §35 of the brief requires those
four gates to be green, so the honest answer to "INTERNAL UAT READY" is **NO — pending execution**,
not "no, something is broken".

Three things were found rather than merely confirmed: a genuine test gap (the required rate-limit
attack had no test, so removing the throttle would have gone undetected — fixed and mutation-verified
in `2ceafd3`); a data-safety hazard outside Fleet, in Core's test harness, which would destroy a
database merely because it answered on the expected port (§47, no damage done); and two claims in this
report that an independent reviewer corrected (§26, §28) — in both cases the security property held,
but my description of it was wrong.

## 2. Fleet starting HEAD

`483e355` — *docs(pilot): register, deployment runbook and AWS doc reflect R-14/R-15*

## 3. Fleet ending HEAD

**Code frozen at `2ceafd3`** — *test(auth): cover rate-limit abuse on the password change endpoint*.
The only commit after it is the documentation commit carrying this report, which changes no code.
Ending HEAD is therefore that documentation commit; the RC runs execute against it (see §45–46).

Wave commits, oldest first:

| SHA | Message |
|---|---|
| `721cf34` | feat(auth): force temporary-password rotation, add change and admin reset (R-24) |
| `2df7dbe` | test(auth): password lifecycle attacks; fix R-14 teardown and hook timeout |
| `dc8e33f` | test(e2e): rotate provisioned temporary passwords; docs close R-24 and R-14 |
| `2ceafd3` | test(auth): cover rate-limit abuse on the password change endpoint |

## 4. Core starting HEAD

`d5b99a1` — *infra(fleet): expose mobile sign-in and mobile CORS as explicit config*

## 5. Core ending HEAD

`d5b99a1` — unchanged. **No Core application code was modified in this wave.**

## 6. Branches

Fleet: `master`. Core: `main`. Nothing was pushed; no remote was contacted.

## 7. Working tree status

Both clean at the SHAs above (`git status --porcelain` empty). `terraform init -backend=false`
created `infrastructure/terraform/.terraform`, which `.gitignore:58` already excludes.

## 8. Docker state

Docker Desktop running. State at end of wave:

| Container | State | Notes |
|---|---|---|
| `gate-fleet-governance-postgres` | Up, healthy, `0.0.0.0:55490->5432` | Fleet's dev/test database. Untouched apart from the isolated throwaway databases the verifiers create and drop. |
| `hmh-postgres` | Up, healthy, `0.0.0.0:55432->5432` | HMH's local database. **Not touched.** See §47. |
| `gb-test-pg` | Stopped | Was `Exited` before this session; I started it, found it unusable (see below), and returned it to stopped. |
| `gb-core-test-55462` | Removed | Disposable Core test Postgres I created on a free port, used for the Core regression, then deleted. |

`gb-test-pg` is configured with `HostConfig.PortBindings` for host port 55432, but its actual
`NetworkSettings.Ports` is empty — the binding never published, because `hmh-postgres` already holds
that port. The container runs but is unreachable from the host.

## 9. RAM / resource state

15.8 GB total. Free RAM was 1.9 GB when the Core gates finished and **0.3 GB** when the remaining
heavy gates came due. The consumers are a live demo dev server (node pid 16696) and ten running
containers, including a full ten-container Supabase stack belonging to another product. No Node heap
was artificially reduced, and no unrelated process was killed, per §11–12 of the brief.

## 10. R-24 root cause

Tenant provisioning created the first Company Administrator as an **ACTIVE** user whose password was
a generated temporary string returned once in the API response. Nothing anywhere in the product
could subsequently change a password: there was no change endpoint, no administrator reset, no
forced-rotation state, and no self-service reset. The temporary credential was therefore **permanent**
— the provisioning operator kept indefinite access to the customer's tenant, and a leaked handover
message stayed valid forever. The documented workaround (invite a second administrator, then suspend
the provisioned one) did not remove the credential, it only removed the account's usefulness.

## 11. Password lifecycle architecture

The required flow is now: **user provisioned → temporary credential → first successful login →
forced password change → old temporary password invalidated → normal authenticated access.**

Implementation, reusing existing machinery rather than adding parallel systems:

- **State:** `User.mustChangePassword Boolean @default(false)` and `User.passwordChangedAt DateTime?`
  (migration `20260916010000_password_lifecycle`). The state is explicit and is never inferred from
  timestamps; `passwordChangedAt` is audit evidence only and is not an enforcement input.
- **Enforcement point:** the API guards, which every data route already passes through —
  `requireApiPermission` and `requireApiSession` in `src/lib/auth/api-guard.ts`, plus
  `src/lib/mobile/mobile-api-guard.ts`. A session carrying the flag is refused with **403
  `PASSWORD_CHANGE_REQUIRED`**. One new guard, `requireApiSessionAllowingPasswordChange()`, is the
  single exception and is used only by the change-password route.
- **Session decision:** `evaluateSession` sets `mustChangePassword: record.user.mustChangePassword === true`,
  so an absent flag is false rather than undefined.
- **UI:** `/change-password`; the login page and dashboard redirect into it.
- **Logic:** `src/lib/repositories/password-repository.ts` (`changeOwnPassword`, `adminResetUserPassword`).

## 12. Temporary password handling

`src/lib/auth/temporary-password.ts` — one shared `generateTemporaryPassword()`: 20 characters from a
confusable-free alphabet, drawn from `node:crypto`. The duplicate generator previously embedded in
the provisioning repository was deleted in favour of this one.

A temporary password is returned exactly once, in the response body of the call that created it, with
`Cache-Control: no-store`, alongside handover text. It is never emailed or messaged: no provider is
connected, and the brief forbids automatic delivery. It is stored only as a bcrypt hash. Plaintext is
never logged and never audited.

## 13. First-login forced change

Provisioning sets `mustChangePassword: true`. The credential authenticates and does nothing else:
login succeeds and returns `passwordChangeRequired`, every other API call returns 403
`PASSWORD_CHANGE_REQUIRED`, and the UI holds the user on `/change-password`. Completing the change
clears the flag, sets `passwordChangedAt`, and invalidates the temporary password in the same write.
Invitation acceptance (`/api/auth/accept-invitation`) sets `mustChangePassword: false` — an invited
user chooses their own password, so there is nothing to rotate.

## 14. Authenticated password change

`POST /api/auth/change-password`. Verifies the current password, applies the policy, refuses reuse of
the current password, writes the new hash, clears the forced-change state, and revokes every other
session while preserving the caller's own. Errors map to 401 (wrong current password), 400 (policy /
reuse / no password set), 409 (concurrent change), 403 (account not usable), 429 (rate limited).

## 15. Admin reset

`POST /api/admin/users/[id]/reset-password`. Requires `user:CONFIGURE`, resolves the target **inside
the caller's own tenant only** (a foreign id simply does not exist), and requires a non-empty reason.
It issues a one-time temporary password, sets `mustChangePassword: true`, revokes **all** of the
target's sessions, and audits the reason. A suspended or deleted account is refused rather than handed
a working credential. The password is returned once for out-of-band handover and is never sent
automatically.

## 16. Session revocation

Fleet's sessions are opaque and server-side (`Session.tokenHash`), so revocation is immediate rather
than dependent on token expiry. Two functions in `src/lib/auth/session.ts`:

- `revokeOtherSessionsForUser(userId, keepSessionId)` — self-service change: every other device is
  signed out, the device making the change stays signed in.
- `revokeAllSessionsForUser(userId)` — administrator reset: every session of the target dies,
  including the one they are currently using.

## 17. Password policy

The existing `invitePasswordSchema`, now applied to every change rather than only to invitations:
minimum 10 characters, at least one lowercase letter, one uppercase letter and one number, plus
"must differ from the current password". Hashing is the existing `hashPassword`/`verifyPassword`
(bcryptjs, cost 12). **No second hashing library was introduced.**

## 18. Rate limiting

The existing `login-rate-limit` module is reused — no parallel limiter. Wrong-current-password
attempts on the change endpoint are recorded through `recordAuthenticationAttempt` and gated by
`checkLoginRateLimit`: 15-minute window, 8 failures per identity, 30 per IP. The limiter runs
**before** the credential is checked, so an attacker who eventually guesses correctly is still
refused. Attempts are stored as HMAC hashes of identity and IP, never as addresses or passwords.

## 19. Audit events

Three new actions, named consistently with the existing `resource.action` convention:

| Action | Written when |
|---|---|
| `password.changed` | Any successful self-service change. Records how many other sessions were revoked. |
| `password.first_login_completed` | Additionally, when the change cleared a forced-change state. |
| `password.admin_reset` | Administrator reset. Records the reason, the target, and that all sessions were revoked. |

No audit record contains a password or a hash; a test asserts this.

## 20. Security tests

All twelve attacks required by §40 of the brief are covered. 22 tests across three files:

| # | Attack | Where |
|---|---|---|
| 1 | Old temporary password after first-login change | `password-lifecycle.test.ts:106` |
| 2 | Old session after password reset | `:141`, `:183` |
| 3 | Cross-tenant admin reset | `:201` |
| 4 | Low-privilege user resetting another user | `:199` |
| 5 | Disabled account password change | `:149` |
| 6 | Duplicate concurrent password changes | `:246` |
| 7 | Concurrent admin reset and login | `:266` |
| 8 | Replay of old reset temporary password after completed change | `:228` |
| 9 | Forged tenant/user id | `:161` |
| 10 | Audit data contains no password/hash | `:111` |
| 11 | Rate-limit abuse | `password-rate-limit.test.ts` (added this wave — see below) |
| 12 | `mustChangePassword` bypass on a normal protected route | `password-change-guard.test.ts:42` |

**Attack 11 was genuinely missing.** The route wired the limiter in, but nothing asserted it, so a
regression removing the gate would have passed every test. The new file drives the real route handler
against the real database (only `getSession` is replaced) and asserts that eight wrong attempts
throttle the identity, that the throttle then refuses even the correct password, that the stored
credential and forced-change state are unmoved, and that attempt rows carry hashes rather than the
address or password. Verified by mutation: disabling the limiter gate fails the test (200 vs 429).

## 21. Concurrency tests

Credential transitions are protected at the database, not by read-then-write in application code.
Both writes are **compare-and-swap** on the hash the caller actually verified:
`updateMany({ where: { id, tenantId, passwordHash: <verified hash> }, data: {...} })`. A caller whose
`count === 0` raises `PasswordChangeConflictError` (409) rather than silently applying.

Three tests prove the invariant: two concurrent changes from the same starting credential leave
exactly one winner; two concurrent administrator resets leave exactly one usable credential; a session
created before a reset cannot survive it. Credential state is never left ambiguous.

## 22. R-14 bootstrap verification

**Verified — first execution, not a re-run.** `tests/platform-bootstrap.test.ts` had been written in a
previous wave but had never actually been executed. On first execution 3 of 5 failed — in the test's
own teardown, not in the product: a plain `prisma.tenant.deleteMany` cascaded into `audit_logs`, whose
append-only trigger correctly refused with P0001. The teardown now matches the shared fixtures
(deleting audit rows inside a transaction with `SET LOCAL session_replication_role = replica`), and
**5/5 pass**.

The bootstrap implementation itself needed no change. It was confirmed to create the platform tenant,
a role holding exactly the Platform Administrator grants, and an invited user with **no password**;
to produce an invitation the real acceptance path accepts; to refuse a second run; to enforce the
reissue rules; and to require `--confirm-database` / `--confirm-host`.

## 23. R-15 configuration verification

Verified in the previous wave and unchanged here. No code touched in this wave affects it. **Not
re-executed this wave** — stated so that its status is not read as fresh evidence.

## 24. R-25 status

Open, **accepted for the pilot**. Tenant provisioning still has no UI; the operator calls
`POST /api/platform/tenants/:id/provision`, which requires `platformTenant:CONFIGURE`, is tenant-scoped
and is audited as `platform.tenant.provisioned`. R-24 materially reduces its risk: the credential that
call hands out is now temporary and must be rotated at first sign-in. The procedure is documented in
`PILOT_BOOTSTRAP_AND_IMPORT.md` §3. Per §32 of the brief this is not a blocker, and no provisioning UI
was built.

### Independence of §25–29

I authored all five fixes, so my own re-run is re-verification. A genuinely independent read-only
source review was obtained from the peer Fleet session (`enterprise-governance-platform-aa`) at
`2ceafd3`, clean tree. It confirmed three items as claimed and **corrected two of my claims**, which
are restated correctly below. Its stated caveat is carried here in full: *that review was source
inspection at one commit; it ran no tests (free RAM ~0.3 GB), so runtime behaviour is unverified by
it.* The hardening suites themselves (119/119 across 9 files) were re-run by me, the author.

## 25. F1 independent verification

**CONFIRMED independently.** The only `signedUrl` occurrence in `src` (excluding `src/generated`) is
the stripper — `src/lib/repositories/retention-repository.ts:648` destructures `signedUrl: _dropped`.
No repository or route re-introduces it, and the manifest builder no longer writes one. Also covered
by the hardening suites.

## 26. F2 independent verification

**MY ORIGINAL CLAIM WAS WRONG AS WORDED; the security property holds.** I had reported that every
remaining `formData()` occurrence was inside a comment. That is false: there is live code calling
`.formData()` at `src/lib/media/upload-admission.ts:120`. I verified the correction directly.

What is actually true: **no upload route calls `request.formData()`** — the three upload routes
(`api/media/upload/route.ts:26`, `api/mobile/evidence/upload/route.ts:29`,
`api/investigations/[id]/evidence/upload/route.ts:17`) mention it only in comments saying not to. The
single live call parses an **already size-capped Buffer**, not the request: a declared
`Content-Length` over the cap is rejected at `:98`, the body is streamed with a running total that
throws `UploadRequestTooLargeError` at `:112`, and only then is a new `Response` built from that
bounded buffer and parsed at `:119-121`. The unbounded-buffering defect F2 addressed is genuinely
absent; my description of why was inaccurate.

## 27. Upload guard independent verification

**CONFIRMED independently.** In `src/lib/repositories/media-asset-repository.ts` from line 338, in
this order and all before any write: rate limit → owner-in-tenant → empty-file →
`classifyContentType` (raising `InvalidFileTypeError` for unknown MIME) → `maxBytesForKind` (raising
`FileTooLargeError`) → `validateUploadIdentity` → compression → checksum/idempotency → and only then
`provider.store`.

## 28. Notification independent verification

**CONFIRMED IN SUBSTANCE; my wording was imprecise.** I had said `delivered: true` is set only by the
DevConsole provider. It appears in 8 files, and every one is a development, mock or synthetic class —
but not all are DevConsole: DevConsole in `backup-destination-provider.ts:48`,
`expiry-notification-provider.ts:53`, `whatsapp-provider.ts:48`, `retention/notification-provider.ts:68`,
`investigation-notification-provider.ts:29`; Mock in `billing-email-provider.ts:56` and
`auditor-invitation-provider.ts:50`; Synthetic in `transactional-email-provider.ts:53`. **No NoOp and
no real provider path returns true**, so the property that matters — nothing can report a delivery
that did not happen — holds.

## 29. Job-recovery independent verification

**CONFIRMED independently.** `ABANDONED_JOB_RUN_MS` = 60 minutes at `src/lib/jobs/run-job.ts:19`,
consulted at `:47` inside `runJob` before the new RUNNING row is created, as a conditional
`updateMany` so two concurrent invocations cannot both recover the same run; the
`job_runs_one_running_per_job_name` partial unique index still admits exactly one run. `forRecorded`
routing is present in all four repositories — `media-asset-repository` (558, 690, 789, 846, 895),
`retention-repository` (518, 749), `billing-email-repository:43`, `document-extraction-repository:106`
— against the interface at `storage/provider-registry.ts:56`.

The scheduler concurrency test was rewritten this wave to be deterministic: it holds the first run
inside its job function until the second attempt is refused, rather than depending on timing.
Mutating the overlap guard fails it.

## 30. Full Fleet test result

**BLOCKED — not executed at the final SHA.** Requires roughly 3–4 GB of free RAM; 0.3 GB was available.

Evidence that does exist at or near this SHA: the hardening suites re-run 119/119 across 9 files; the
password suites 22/22 across 3 files; `platform-bootstrap` 5/5; `background-jobs` and
`usage-summary-repository` re-run 22/22 after an earlier full-suite run reported exactly two failures
(one timing-dependent test, since made deterministic; one `Connection terminated` database flake).
**Unblocking step:** stop the demo dev server, then `npm test`.

## 31. Playwright result

**BLOCKED — not executed.** Playwright's `webServer` runs `npm run dev` on port 3000, which is held by
the live demo (node pid 16696). The password e2e flow (A–L) is written and committed: the onboarding
journey asserts the forced-change screen, that `/admin/users` bounces back to it, completion of the
change, and that the old temporary password then returns 401; the shared billing fixture rotates the
provisioned credential through the real UI via `loginAndRotateTemporaryPassword`.
**Unblocking step:** free port 3000, then `npx playwright test`.

## 32. Typecheck

**BLOCKED — not executed at the final SHA** (insufficient RAM). No unblocking obstacle beyond
resources; `npm run typecheck`.

## 33. Lint

**BLOCKED — not executed at the final SHA** (insufficient RAM). `npm run lint`.

## 34. Build

**BLOCKED — not executed at the final SHA** (insufficient RAM; `next build` is the heaviest gate).
`npm run build`.

## 35. Fresh DB migration proof

**PASS.** A disposable PostgreSQL container was created, every committed migration applied in order to
a genuinely empty database, the application was exercised against it end to end, and the container was
destroyed afterwards. No stray state remained.

## 36. Clean-migration proof

**PASS**, executed at the final SHA. `npm run verify:clean-migrations` created the throwaway database
`gate_fleet_governance_migration_check`, applied all 48 migrations in order — including the new
`20260916010000_password_lifecycle` — reported *"every migration applied cleanly to an empty database,
no manual checksum changes"*, and dropped the database again. Exit 0.

## 37. Backup/restore result

**BLOCKED — deliberately deferred.** `npm run verify:backup-restore` is safe by construction (it
refuses non-local targets and restores into a distinct `gate_fleet_governance_restore_verify`
database), but it runs `pg_dump` against the database the live demo is actively using. Running it
during a customer demo is an avoidable risk, so it was held. **Unblocking step:** after the demo,
`npm run verify:backup-restore`.

## 38. Core tests

**PASS.** `pnpm exec turbo run test --force` — **6 of 6 tasks successful, 0 cached**.
`@genbridge/core`: **37 test files, 446 tests, all passed** (384 s). `@genbridge/events` and
`@genbridge/ui` also passed. `--force` was used so this is real execution, not a Turbo cache replay.

This required fixing the test environment, not the product — see §47.

## 39. Core security tests

**PASS.** `pnpm test:security` — **29 test files, 391 tests, all passed** (303 s), exit 0.

## 40. Core typecheck / lint / build

All executed with `--force`, 0 cached:

| Gate | Result |
|---|---|
| `turbo run typecheck --force` | **PASS** — 10 of 10 tasks, 40 s |
| `turbo run lint --force` | **PASS** — 7 of 7 tasks, exit 0, 39 s. 4 warnings, 0 errors (`no-explicit-any`). |
| `turbo run build --force` | **PASS** — 6 of 6 tasks, 23 s, including the Control Centre bundle |

## 41. Terraform fmt

**PASS.** `terraform fmt -check -recursive` in `infrastructure/terraform`, exit 0, no files reformatted.
Terraform v1.16.2, AWS provider v5.100.0.

## 42. Terraform validate

**PASS.** `terraform init -backend=false` then `terraform validate`: *"Success! The configuration is
valid."*, exit 0.

The two frozen mobile-auth defaults were confirmed in `fleet.tf`:

- `fleet_mobile_password_auth_enabled` — `type = bool`, **`default = false`** (fail closed; Fleet's
  mobile login returns 503 in production unless this is exactly true), wired to
  `MOBILE_PASSWORD_AUTH_ENABLED`.
- `fleet_mobile_trusted_origins` — `type = string`, **`default = ""`** (empty = fail closed), wired to
  `MOBILE_TRUSTED_ORIGINS`.

Production mobile password login therefore remains **disabled by default**, as §9 of the brief requires.

## 43. Terraform plan status

**BLOCKED — not executed, and correctly so.** No AWS sandbox credentials exist on this machine, and the
brief forbids `terraform apply`. `terraform plan` has never been run against a real account, so the
configuration is proven *syntactically valid and internally consistent*, and nothing more. No claim is
made that it would apply cleanly.

## 44. Secret scan

**PASS — both repositories, at the final SHAs.**

- Fleet: `npm run security:scan` — *"Secret staging check passed (1037 tracked files inspected; values
  were not printed)"*, exit 0.
- Core: `pnpm secretscan` — *"secret-scan: clean (300 files)"*, exit 0.

No secret appears in code, tests, logs, commit messages, or this report.

## 45. Pilot RC pass #1 result + SHA

**BLOCKED — not executed.** `npm run pilot:rc` needs port 3000, held by the live demo.

Target SHA: **the documentation commit carrying this report** — i.e. `git rev-parse HEAD` at the time
of the run. Code is frozen at `2ceafd3`; nothing after it changes code.

## 46. Pilot RC pass #2 result + SHA

**BLOCKED — not executed.** The release proof requires two consecutive passes on the **same** SHA, and
any commit between the two runs resets it. The discipline that matters is therefore: record
`git rev-parse HEAD` before run #1, make **no commit of any kind** — including documentation — until
run #2 has finished, and confirm the SHA is identical for both. I am making no further changes, so
that condition holds as soon as the port is free.

## 47. Remaining Critical findings

**None in Fleet.**

One Critical-severity hazard was found **outside Fleet**, in Core's test harness, and is reported here
because it endangers a production-adjacent database:

> Core's `core/test/global-setup.ts` defaults to `postgres://postgres:…@localhost:55432/postgres` and
> executes `DROP DATABASE IF EXISTS genbridge_test WITH (FORCE)` plus `CREATE ROLE` against whatever
> answers there. On this machine port 55432 is held by **`hmh-postgres`**, HMH's local database — not
> by a test database. Core's own `gb-test-pg` silently failed to publish its port because of that
> collision, so `docker start gb-test-pg` produced a container that looked healthy but was unreachable.
>
> **No damage occurred:** the run failed at the authentication handshake (`28P01`) before any statement
> executed. HMH's container was verified still up and healthy and was never touched.
>
> The Core regression was completed instead against a dedicated disposable Postgres on a free port
> (`127.0.0.1:55462`), created and destroyed within this wave.
>
> **Recommended fix (a Core test-harness change, deliberately not made in this narrow wave):** have
> `global-setup.ts` refuse any target that is not a recognised test database — assert the database name
> before the `DROP`, or verify a marker table — so the harness cannot destroy a database merely because
> it answered on the expected port.

## 48. Remaining High findings

**None open.** One was found and closed during the wave: the missing rate-limit attack test (§20),
which meant a regression removing the throttle from the password-change endpoint would have gone
undetected. Fixed in `2ceafd3` and mutation-verified.

Independent verification of the five prior-wave hardening fixes (§25–29) was obtained and is **no
longer self-verification**. It confirmed three items and corrected two of my written claims — F2's
wording was factually wrong, and the notification claim was imprecise (both now restated correctly).
In both cases the underlying security property held; the reporting did not. That is a reminder that
author-written verification statements are the weak link, not only author-written code. The
verifier's own caveat stands: source inspection at one commit, no tests run.

## 49. Remaining Medium findings

- `vitest.config.ts` now sets `hookTimeout: 60000`. This is a harness change only — the shared
  `afterAll` cleanup legitimately exceeds vitest's 10 s default and was failing an otherwise green
  15/15 file. **No assertion timeout and no test timeout was relaxed**, and no test was weakened,
  skipped or deleted. Disclosed here and in the commit.
- `AuthenticatedSession.mustChangePassword` is optional (`?: boolean`) to avoid rewriting dozens of
  existing test fixtures; absent is treated as false. A test pins that behaviour, but a required field
  would be stronger and is worth tightening later.
- Core lint reports 4 `no-explicit-any` warnings (0 errors).

## 50. Remaining Low findings

- One transient `Connection terminated` database flake was observed in `usage-summary-repository`
  during a full-suite run; both affected files passed on re-run. Worth watching, not yet actionable.
- `gb-test-pg` remains configured for a port it cannot bind. It is stopped; it should be removed or
  recreated on a free port before anyone relies on it again.

## 51. External blockers

| Blocker | Consequence | Who clears it |
|---|---|---|
| Live demo holding port 3000 | Playwright, `pilot:rc` ×2 cannot run | Mohammed / peer session, once the demo ends |
| Free RAM at 0.3 GB of 15.8 GB | Full test suite, typecheck, lint, build cannot run | Frees with the demo and the idle container stacks |
| No AWS sandbox credentials | `terraform plan` unproven; no real S3 smoke test | Founder (AWS account + credentials) |
| No email/WhatsApp provider | No self-service forgot-password; administrator reset is the only recovery path | Founder (provider decision) |
| No human UAT executed | X-13…X-17 password cases are written but unrun | Founder / pilot operator |

## 52. INTERNAL UAT READY? **NO**

Not because a defect is open, but because four gates the brief requires — full `npm test`, Playwright,
backup/restore, and `pilot:rc` twice on one SHA — have not been executed. Of §35's criteria: R-24
complete ✅, R-14 verified ✅, typecheck/lint/build ❔ (not run at this SHA), fresh DB migrations ✅,
clean migrations ✅, Core regression ✅, hardening fixes independently verified ✅ (source inspection;
two of my claims corrected — §25–29), no Critical software finding ✅, no unresolved High software
finding ✅. The answer becomes YES if, and only if, the outstanding gates run green.

## 53. REAL CUSTOMER PILOT READY? **NO**

Blocked on the external and operational items listed separately in §51 and §59 — AWS hosting, a real
S3 smoke test, scheduler and monitoring in a real environment, DNS, retention, operational
backup/restore, human UAT, the five-minute gate test, pilot customer data, and the limitation
disclosure. None of these is a code defect.

## 54. AWS SANDBOX PLAN READY? **NO**

The configuration is formatted and valid (§41–42), which is necessary but not sufficient.
`terraform plan` has never been executed against a real account, so nothing has proven the plan
resolves against live AWS APIs, quotas, or existing resources. Ready for *review*; not proven.

## 55. AWS PILOT DEPLOYMENT SAFE TO AUTHORISE? **NO**

No plan has been run, no sandbox apply has ever been rehearsed, and the release gate is not closed.

## 56. S3 PILOT ENABLEMENT SAFE TO AUTHORISE? **NO**

The AWS af-south-1 + S3 target remains frozen as the pilot target per §37 of the brief, and the
Terraform defines the bucket and KMS key. But no real S3 upload/read/delete smoke test has been
executed against a real bucket, so enablement would be authorised on untested ground.

## 57. Telematics sandbox safe to authorise? **YES — conditionally, unchanged**

Status remains **READY — EXTERNAL CREDENTIALS REQUIRED**. Nothing was connected in this wave.
`TELEMATICS_PROVIDER` is `disabled` in the Terraform task definition. Live customer tracker
credentials remain forbidden.

## 58. Production deployment safe to authorise? **NO**

The release gate is not closed, no deployment has ever been rehearsed, and §33/§43 of the brief forbid
deploying in this wave. Nothing was pushed, deployed, applied, or connected.

## 59. Exact remaining actions before first real pilot login

1. Free port 3000 and RAM (end the demo).
2. Run, at `2ceafd3` with no commits in between: `npm test`, `npm run typecheck`, `npm run lint`,
   `npm run build`, `npx playwright test`, `npm run verify:backup-restore`.
3. Run `npm run pilot:rc` **twice consecutively on `2ceafd3`**; both must PASS with no commit between.
4. ~~Obtain an independent verdict on the five hardening fixes (§25–29).~~ **Done** — obtained from
   the peer Fleet session at `2ceafd3`; three confirmed, two of my claims corrected. Runtime
   behaviour remains unverified by that reviewer (it ran no tests), so the full suite in step 2 is
   still what proves behaviour.
5. Fix Core's test-harness destructive default (§47) before anyone runs Core tests on a machine where
   port 55432 is not a test database.
6. Founder: create the AWS account and sandbox credentials; run `terraform plan`; rehearse an apply in
   the sandbox.
7. Execute a real S3 upload/read/delete smoke test against the sandbox bucket.
8. Stand up scheduler, monitoring, DNS and retention in that environment; prove backup/restore
   operationally, not just locally.
9. Execute human UAT, including the new password cases X-13…X-17, and the five-minute gate test.
10. Decide the recovery story: with no email provider, administrator reset is the only path, so an
    administrator must be reachable throughout the pilot. Disclose this limitation to the customer.
11. Load pilot customer data through the documented import path.

## 60. Mandatory next-prompt changes

1. **State the machine precondition up front.** These gates need port 3000 free and ~4 GB RAM. A wave
   that ends in "blocked on resources" wastes its verification budget. Ask for the demo to be stopped
   before the wave starts, or authorise the session to stop it.
2. **Keep nominating an independent verifier — it earned its keep.** "Independently verify" cannot be
   satisfied by the author. Routing the read-only remit to the peer Fleet session caught two
   inaccurate claims in this very report (§26, §28) that my own re-run would have carried forward
   unchallenged. Make that step explicit in future waves rather than optional.
3. **Decide the Core test-harness fix.** §47 is a real data-safety hazard that this wave was scoped out
   of fixing. Either authorise that change or record the risk acceptance.
4. **Carry the freeze forward.** Fleet is frozen at `2ceafd3` for the release proof. The next prompt
   should say plainly whether the two `pilot:rc` runs happen before any further commit — any commit in
   between resets the proof.
5. **Separate the AWS track.** Everything in §54–56 needs founder action (account, credentials) before
   any session can advance it. That is a founder task list, not an implementation wave.

---

*Self-verified. Where an independent verifier was unavailable, this report says so rather than
implying otherwise. Every result above was executed in this session, with the exception of the items
explicitly marked BLOCKED, which were not executed at all.*
