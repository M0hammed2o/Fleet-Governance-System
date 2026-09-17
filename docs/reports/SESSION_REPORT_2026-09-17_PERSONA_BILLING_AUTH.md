# Session report — 2026-09-17

**Branch:** `master` · **Start:** `847d964` · **End:** `5ec7769` · **Not pushed, not deployed.**
**9 commits · 72 files · +5,332 / −335**

---

## 1. What was actually executed, and what was not

This is first because everything else depends on it.

| Tool | Ran? | Result |
|---|---|---|
| ESLint, on every file changed | **Yes** | Clean (one warning found and fixed) |
| `prisma generate` | **Yes, twice** | Schema accepted both times |
| Standalone Node script: PayFast URL encoding + rand→cents parsing | **Yes** | 9/9 cases passed |
| Vitest — any test file | **No** | 0.5–1.0 GB free RAM all session |
| Playwright | **No** | Same |
| Production build | **No** | Same |
| `npm run pilot:rc` (Gate A / Gate B) | **No** | Same; needs ~4 GB free |
| `prisma migrate deploy` | **No** | Postgres container not running |

**No release gate ran. No test suite ran. No migration was applied.** 87 test cases were written
this session; none has been executed.

## 2. Machine state

0.52 GB free of 15.83 GB at the end, with VS Code (~2 GB across three processes), Chrome, Docker
(`vmmem` 903 MB) and six `claude` processes resident. Nothing unrelated was killed.

## 3. Owner/Executive read-only visibility (1A)

`exception:VIEW` and `mediaAsset:VIEW` granted to Executive Read-Only Viewer. An owner shown a
defect count can now open the defect and its evidence. No create, edit, delete, configure or
approve rights were added. `tests/owner-executive-visibility.test.ts` asserts view-yes,
modify-no across a 24-entry matrix, plus cross-tenant impossibility. **Not run.**

## 4. Driver read-only experience, Option B (1B)

- `Driver.userId` — optional, unique, `ON DELETE SET NULL`. Optional because a Driver is an
  operational record first and an account holder second; unique because that is what makes
  "resolve the driver from the session" safe as an access-control primitive.
- New permission `driverSelfService:VIEW`; new role `Driver (Mobile)` holding that and nothing
  else. Deliberately **not** `movement:VIEW` or `driver:VIEW` — those are fleet-wide reads.
- One endpoint, `GET /api/mobile/driver/my-day`, **with no id parameter at all**. There is
  nothing to tamper with.
- "My day" in the existing Staff app behind a capability flag — no second mobile app. Assigned
  vehicle, own movements with destination / customer references / expected times / cargo, what
  is outstanding at the gate, what is blocked and why, one escalation instruction. **No actions
  on the screen.**
- Blocked reasons are written for the driver ("wait at the gate") and never disclose the
  exception behind them.

12 tests written, including a sweep proving the role holds no other permission in the entire
catalogue. **Not run.** Migration **not applied.**

## 5. Guard polish (1C) — and a real security defect

Wrong-driver action: CRITICAL by default (HIGH at the lowest, never lower, never inherited from
an editable ExceptionType), `requiresSupervisorApproval` hard-coded, escalated to
`SUPERVISOR_REVIEW` in the same call. The officer who reports it cannot resolve it.

**Pre-existing hole found while wiring it:** `beginVehicleChecks()` had no from-state check, and
the state table permits `EXCEPTION_RAISED → VEHICLE_CHECKS_IN_PROGRESS` and
`SUPERVISOR_REVIEW → VEHICLE_CHECKS_IN_PROGRESS`. An officer who raised a serious exception could
call "start checks" again and then clear the vehicle, with no supervisor involved. Those edges
belong to `resolveException()` alone. `beginVehicleChecks()` now accepts `IDENTITY_VERIFIED`
only, and the mobile "Clear movement" button is no longer offered during `SUPERVISOR_REVIEW`,
where the server always refused it. **This was not introduced by this session's work.**

Overdue badge added to the gate queue from the shared overdue definition.

## 6. Dispatch (1D)

`/dispatch` is the dispatcher's home, outside `/admin/*`, with server-side session and
`movement:VIEW` resolved before it streams. `/admin/movements` redirects, so bookmarks keep
working and there is one page and one API, not a copy. The filter lives in the URL, so the
dashboard's "Overdue vehicles" and "Approvals waiting" cards link to the view they name. All
eight real statuses remain filterable. **Movement document attachment already existed**
(Phase 5C `MOVEMENT_DOCUMENT`) — no work needed. Light mobile dispatch: deferred.

## 7. Overdue, defined once (1C/1D/1E)

The rule was copy-pasted in three files. It now lives once in `src/lib/movements/overdue.ts`,
pure and dependency-free, used by the gate queue, the dispatch list, the owner summary and the
management dashboard. **OVERDUE is a derived view over `IN_PROGRESS`, not a ninth status.**

## 8. Owner summary (1E)

Out / on site / available / overdue and one compliance percentage, computed once in
`src/lib/fleet/fleet-status-summary.ts`, used by both the web dashboard and the Owner app, with
`FLEET_STATUS_DEFINITIONS` shown next to the figures. This fixed a real inconsistency: the web
dashboard counted overdue as `IN_PROGRESS` past the grace period while the Owner app counted
every non-terminal movement past its return time — same fleet, two numbers, no explanation.

Honest by construction: an empty fleet reports compliance as **unknown, not 100%**; a vehicle
with no documents is not counted as non-compliant and is reported separately.

## 9. Information architecture (1F)

One web platform, one mobile codebase; Owner and Staff are capability-flag presentations of the
same build. Entry route per persona documented. Day-to-day operational work no longer lives
under `/admin/*`. The driver deliberately has no web surface.

## 10. Self-service password reset (Phase 2)

`/forgot-password` and `/reset-password`. One fixed response for unknown company, unknown
address, suspended account, invited-without-password and success alike; requests count against
the login rate limiter either way, so the limiter is not an oracle. Tokens are 256 bits from
`crypto.randomBytes`, stored only as a SHA-256 digest, 30-minute life, single use. The token is
spent and the password written **in one transaction**. Expired, consumed, superseded and
never-existed are one indistinguishable error. A new request, a password change and an
administrator reset each invalidate outstanding tokens. Completion clears `mustChangePassword`
and revokes **every** session. The raw token is never logged or audited.

20 security tests written. **Not run.** Migration **not applied.**

## 11. Delivery fails closed, honestly

The no-op provider reports non-delivery, logs `auth.password_reset_delivery_failed`, and records
it in the audit trail. It never tells a user to check an inbox on the strength of a no-op. The
dev-console provider refuses to run in production, and `PASSWORD_RESET_DELIVERY` is validated by
the runtime config like every other delivery channel.

**Consequence for the pilot, stated plainly:** with no provider configured, self-service reset
issues links nobody delivers. A user who cannot sign in still needs an administrator reset.

## 12. Pricing (Phase 3)

R199 per active vehicle, R99 per additional billable user. Base R3,999, 5 included users, 25 GB
storage, 100 GB transfer unchanged. Schema defaults, seed, tests and docs updated.

Migration `20260917130000_pricing_r199_r99` changes **column defaults only** — deliberately no
`UPDATE`. Existing settings rows, issued invoices and signed pricing agreements are untouched.
Moving a tenant onto new pricing is a commercial decision, not a migration.

## 13. The R9,271 example is now a test

25 vehicles + 8 users = R3,999 + (25 × R199) + (3 × R99) = **R9,271.00** before VAT
(927,100 minor units). Arithmetic checked by hand twice. The 15-vehicle example moves from
R5,934 to R6,984 in code and docs. **Test not run.**

## 14. Tracker costs are not GenBridge costs

Documented in `BILLING_AND_SUBSCRIPTIONS.md`, `PRODUCT_REQUIREMENTS.md` and
`PILOT_CONFIGURATION_DEFAULTS.md`: tracker hardware, tracker subscriptions and tracker API
data-access charges are paid by the customer directly to Ctrack / Netstar / Powerfleet-MiX.
Nothing for trackers is built into the R199, and there is no telematics pass-through line.

## 15. PayFast adapter (Phase 4)

Implemented behind the existing `PaymentProvider` interface; no invoice, subscription or payment
logic changed. Signing is isolated in one pure module because PayFast's three signature rules
genuinely differ (form: submitted order, passphrase last; ITN: received order, untrimmed,
passphrase last; API: sorted alphabetically with the passphrase sorted *into* position). The ITN
endpoint performs all four documented checks — source host, server-confirmation post-back,
signature, amount — and every one fails closed: a network failure during confirmation is
"unconfirmed", never "confirmed". Only `COMPLETE` maps to success; anything unrecognised maps to
`PENDING`, so an unknown status can never mark an invoice paid. No card data is stored.

Variable monthly billing: usage → frozen immutable invoice → charge that exact total → ITN →
idempotent update. `upsertSubscription()` throws and says why, rather than creating a
fixed-amount subscription that would be wrong.

## 16. PayFast provenance — and what is only probable

PayFast's documentation site could not be read on 2026-09-17 (client-rendered SPA with no
content; the `.io` domain presents a certificate that does not cover its own hostname). The rules
were derived from PayFast's own open-source SDK and `payfast-common`, which agree. That is
evidence, not a specification.

Explicitly **not confirmed**: the full `payment_status` enum (only `COMPLETE` is confirmed),
`subscription_type=2` semantics, that the ITN token field is named `token`, the official sandbox
credentials, and the exact API timestamp format (PayFast's own two implementations disagree).
Each is mitigated so that being wrong fails safely rather than silently.

## 17. EXTERNAL BLOCKER — PayFast has never been contacted

No request has been sent to PayFast, in sandbox or production. Live verification needs sandbox
credentials and a publicly reachable `notify_url`; neither exists here. This is **not** a live
integration and must not be described as one. `docs/pilot/PAYFAST_INTEGRATION_STATUS.md` records
exactly what is unproven.

## 18. Arrears policy is safety-first

`ACTIVE → PAYMENT_FAILED → GRACE → RESTRICTED`. Only RESTRICTED withdraws anything, and only
commercial and administrative functions: creating and approving movements, inviting users,
adding vehicles, exports, tenant configuration.

**Never withdrawn, in any state:** gate entry, return inspection, recording inspection results,
raising and escalating exceptions (including the wrong-driver report), capturing evidence,
completing a gate event, and seeing which vehicles are out. A vehicle is never stranded outside
a site over an unpaid invoice, and the message a restricted customer sees says so.

## 19. Storage and tracker confirmations (Phases 5 and 6)

Verified by inspection; **no code change needed, and none made.** 25 GB / 100 GB unchanged and
configurable. Warning ladder 70/85/95/100%, and 100% is a warning, never a hard stop. Transfer is
honestly reported as unavailable and transfer overage is not billed. Evidence policy unchanged —
`ON_PROBLEM`, no mandatory routine video. Telematics interfaces are provider-neutral; production
config refuses mock and synthetic; synthetic data is labelled; freshness is reported honestly.
No live telematics integration exists.

## 20. Deployment preparation (Phase 7) — prepared, not performed

Runbook updated for Render + Supabase + Cloudflare R2: `PAYFAST_*` and
`PASSWORD_RESET_DELIVERY` production rules, a new password-reset section that says what "no
delivery provider" means for a pilot user, the three new migrations (all additive, none
applied), and corrected pricing expectations. Nothing was deployed. Nothing was pushed. No
hosted database was touched.

## 21. Not built before the pilot (Phase 8), and secret hygiene

Documented with reasons in `INFORMATION_ARCHITECTURE_AND_SCOPE.md` §3: full maintenance module,
fuel module, tyre rotation history, report builder, scheduled report email, full mobile fleet
map, driver-performed governance inspection, automatic transfer-overage billing, AWS migration,
speculative tracker integrations.

Secret scan over the whole session diff: the only matches are test fixtures and PayFast's own
published SDK example sandbox key. **No real credential is in the repository**, and none appears
in any commit message.

---

# WHAT MOHAMMED MUST DO NEXT

- [ ] **Free memory before any verification.** Close VS Code windows (~2 GB) and spare Chrome
      tabs. Target ~4 GB free *after* Postgres is running. Nothing below is meaningful until this
      is done.
- [ ] **Start Fleet Postgres** (`gate-fleet-governance-postgres`, port 55490) and confirm it is
      healthy, not just started.
- [ ] **Apply the three new migrations** with `prisma migrate deploy` on the dev/test database
      only: `20260917120000_driver_login_link`, `20260917130000_pricing_r199_r99`,
      `20260917140000_password_reset_tokens`. All three are additive. **Do not run them against
      any hosted database yet.**
- [ ] **Re-seed** so the new `driverSelfService:VIEW` permission and the `Driver (Mobile)` role
      exist for existing tenants.
- [ ] **Run the 87 unrun tests**, narrowest first: `tests/arrears-policy.test.ts` and
      `tests/movements-overdue.test.ts` (pure, no DB), then `tests/payfast-provider.test.ts`,
      then the DB-backed files — `driver-self-service`, `password-reset`, `fleet-status-summary`,
      `gate-event-repository`, `movement-repository`, `billing-user-fee`,
      `billable-vehicle-repository`, `owner-executive-visibility`. **Report failures; do not
      assume they pass.**
- [ ] **Decide the pricing cutover.** The migration changed defaults only. Existing tenants keep
      R129/R79 until someone changes their settings row deliberately. Decide who moves, when, and
      with what notice.
- [ ] **Decide the password-reset delivery provider.** Until one exists, self-service reset
      generates links nobody receives. Either configure a provider or tell pilot users the
      administrator-reset path is the only one.
- [ ] **Get PayFast sandbox credentials** and a publicly reachable `notify_url`, then run one
      sandbox transaction end to end. Until that passes, PayFast is not integrated.
- [ ] **Confirm the `payment_status` enum** from the live docs or an actual sandbox ITN — four
      of the five values are unverified.
- [ ] **Review the `beginVehicleChecks` fix** (commit `9c4db4d`). It closes a real
      supervisor-bypass hole and tightens a function used by several existing tests; it deserves
      a second pair of eyes before the pilot.
- [ ] **Then, and only then, run `npm run pilot:rc` twice on the same SHA** with a clean tree.
      There is still **no release proof for any SHA**.
- [ ] **Do not push or deploy** until the above is done.
