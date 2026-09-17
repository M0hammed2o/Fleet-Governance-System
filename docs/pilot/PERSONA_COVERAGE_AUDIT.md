# Persona and Workflow Coverage Audit — Pilot Customer #1

| | |
|---|---|
| Prepared | 2026-09-17, against commit `e1c41b8` |
| **Updated** | **2026-09-17 (same day), after the gaps below were implemented at `847d964`..`8bb7dc5`. The audit body is left as written — it is the record of what was found. §12 states what has since changed and what has NOT been verified.** |
| Method | **Read-only repository inspection.** Routes, mobile screens, RBAC role definitions, validation schemas and repositories were read directly. No feature code was written, nothing was executed beyond reading files, and no UI was exercised in a browser. |
| Scope | Driver, Security Guard, Dispatch/Logistics, Office/Fleet Administration, Owner/Executive |
| Status key | **COMPLETE** · **PARTIAL** (backend exists, workflow/UI incomplete) · **MISSING** · **WRONG ROLE/IA** (exists, but the intended user cannot reasonably reach it) · **EXTERNAL BLOCKER** · **PILOT-OK** (acceptable with disclosure/control) |
| Severity | For Pilot Customer #1 only: **Critical** (blocks the pilot), **High** (blocks a persona's daily work), **Medium** (workaround exists), **Low** |

## 0. Platform facts this audit rests on

- **60 web pages**, one Next.js app, role-gated. **One mobile app** (`apps/mobile`, ~1,300 lines) containing Login, Home, GuardHome, MovementWorkflow, GateEventWorkflow, Inspection, EvidenceCapture, OwnerHome, OwnerMovement, Notifications, Profile.
- **Mobile capability flags** (`src/lib/mobile/bootstrap.ts`): `guard`, `ownerOverview`, `approvals`, `investigations`, `confidentialInvestigations`. There is **no dispatch or driver capability**, so the Staff App today adapts to Security only.
- **Ten roles are provisioned for a new tenant** (`src/lib/auth/tenant-role-definitions.ts`): Company Administrator, Dispatch and Logistics Officer, Gate Security Officer, Security Supervisor / Approving Manager, Fleet and GPS Manager, Accountant / Finance and Compliance Officer, Internal Investigator / Auditor, External Reviewer, Executive Read-Only Viewer, External Auditor (Case-Scoped).
- **There is no Driver role, and a `Driver` is not a `User`.** The `Driver` model holds `contactEmail`/`contactPhone` as data only, with no account, no password and no permissions. Drivers cannot sign in to either app.

---

## 1. Driver

The V1 design is **guard-led**: the Gate Security Officer performs the inspection with the driver present. Every requirement below is therefore either performed by someone else or absent.

| # | Requirement | Current implementation | Route / surface | RBAC | Status | Severity | Recommended fix |
|---|---|---|---|---|---|---|---|
| D1 | Today's assigned vehicle and movement | `DriverVehicleAssignment` + `MovementAuthorisation` exist and are queryable | none for a driver | n/a — no driver account | **MISSING** | High if drivers are users | Decide the pilot model (§7). If drivers are users: add a `Driver` role, link `Driver.userId`, add a mobile "My day" screen reading existing movement data. |
| D2 | Destination / customer / trip information | Stored on the movement (`destination`, `customerProjectJobReference`, `deliveryOrCollectionReference`, `approvedCargoSummary`, sender/recipient) | office and gate screens only | `movement:VIEW` | **MISSING** for driver | High if drivers are users | Same as D1; data needs no change. |
| D3 | Pre-departure inspection | Full inspection engine, templates, cadence, evidence policy | `/gate/events/[id]`, mobile GateEventWorkflow | `gateEvent:CREATE/EDIT` (guard) | **WRONG ROLE/IA** | Medium | Keep guard-performed for pilot; disclose that the driver does not self-inspect. |
| D4 | Odometer and fuel capture | Inspection items of type `READING` (km, %) | same as D3 | guard | **WRONG ROLE/IA** | Medium | As D3. |
| D5 | Defect / evidence capture | `ON_PROBLEM` evidence policy, photo/video upload | same as D3 | guard | **WRONG ROLE/IA** | Medium | As D3. |
| D6 | Delivery note / trip document capture | Captured as gate evidence (`DELIVERY_DOCUMENT` media category) | same as D3 | guard | **PARTIAL / WRONG ROLE** | Medium | Driver-side upload needs D1's account model. |
| D7 | Return / post-trip inspection | Return-leg gate event + reconciliation | same as D3 | guard | **WRONG ROLE/IA** | Medium | As D3. |
| D8 | "What still needs to be done" before departure / after return | Due-item cadence exists per gate event; no driver-facing checklist | none | n/a | **MISSING** | Medium | Ships with D1. |

**Driver verdict: the persona does not exist as a user today.** This is a product decision, not a defect: see §7.

## 2. Security Guard

| # | Requirement | Current implementation | Route / surface | RBAC | Status | Severity | Recommended fix |
|---|---|---|---|---|---|---|---|
| S1 | Expected departures and returns | Gate queue and event list with status filter | `/gate`, `/gate/events`, mobile GuardHome (`/api/mobile/gate/queue`) | `gateEvent:VIEW` | **COMPLETE** | — | — |
| S2 | Vehicle / driver lookup | Movement search | `/gate` → `/api/gate/movements/search` | `movement:VIEW` | **COMPLETE** | — | — |
| S3 | Identity / facial verification | Provider interface, mock/simulator, manual fallback with supervisor approval | `/api/gate/gate-events/[id]/facial-verification`, mobile facial-verification.tsx | `facialVerificationAttempt:CREATE`, fallback `:CREATE` | **EXTERNAL BLOCKER** | High if promised | No production provider exists; simulator is refused in production and `PILOT_MODE=true` refuses real verification. Either contract a provider or disclose that identity is checked manually. |
| S4 | Departure inspection | Template-driven, direction- and cadence-aware | `/gate/events/[id]`, mobile Inspection | `gateEvent:EDIT` | **COMPLETE** | — | — |
| S5 | Return inspection | Same engine, return direction + reconciliation | same | `gateEvent:EDIT`, `reconciliation:CREATE` | **COMPLETE** | — | — |
| S6 | Photo / video / evidence capture | Upload with type/size validation, 60 s video cap, compression | mobile EvidenceCapture, web upload | `mediaAsset:CREATE` | **COMPLETE** | — | — |
| S7 | Clear / warn / block / supervisor escalation | Exception severities, `requiresSupervisorApprovalOnFail`, HIGH/CRITICAL force supervisor review, outcomes incl. `WORKSHOP_LOCKOUT`, `SECURITY_HOLD`, `DENIED`; officer cannot self-approve | `/gate/events/[id]`, mobile GateEventWorkflow | `exception:CREATE`; approval needs supervisor | **COMPLETE** | — | — |
| S8 | Gate-out and gate-in completion | Gate event state machine through `CLEARED`/`COMPLETED` | same | `gateEvent:EDIT` | **COMPLETE** | — | — |
| S9 | Unapproved vehicle handling | No approved movement ⇒ no gate event can be started | `/gate` | — | **COMPLETE** | — | — |
| S10 | Wrong-driver handling | Identity mismatch is recorded as an inspection failure/exception; depends on S3 for automated matching | `/gate/events/[id]` | guard | **PARTIAL** | Medium | Add an explicit "driver does not match" action with a CRITICAL default, instead of relying on a generic item. |
| S11 | Overdue handling at the gate | Overdue appears in notices and dashboards; the **gate queue itself does not flag overdue returns** | `/gate` queue | — | **PARTIAL** | Medium | Add an overdue badge to the queue rows from `expectedReturnAt`. |

**Guard verdict: demonstrable end-to-end today**, except identity verification (external) and the two gaps above.

## 3. Dispatch / Logistics

| # | Requirement | Current implementation | Route / surface | RBAC | Status | Severity | Recommended fix |
|---|---|---|---|---|---|---|---|
| L1 | Create movement | Create form + API | `/admin/movements`, `POST /api/movements` | `movement:CREATE` | **COMPLETE** (see L9 for IA) | — | — |
| L2 | Choose vehicle | Candidate lookup | `/api/movements/candidates` | `vehicle:VIEW` | **COMPLETE** | — | — |
| L3 | Choose driver | Same | same | `driver:VIEW` | **COMPLETE** | — | — |
| L4 | Destination / customer / cargo / delivery details | `destination`, `purpose`, `customerProjectJobReference`, `deliveryOrCollectionReference`, `purchaseOrderReference`, `approvedCargoSummary`, `sealOrContainerReference`, sender/recipient, expected departure/return/distance | `/admin/movements` | `movement:CREATE` | **COMPLETE** | — | — |
| L5 | Submit for approval | `POST /api/movements/[id]/submit`; requester cannot approve own | same | `movement:EDIT` | **COMPLETE** | — | — |
| L6 | Approval visibility | Status on the list; approvers get in-app notices | `/admin/movements`, `/notifications` | `movement:VIEW` | **PARTIAL** | Low | Show decision, decider and reason inline on the dispatch list. |
| L7 | Approved / pending / in-progress / returned views | All eight statuses filterable | `/admin/movements` | `movement:VIEW` | **COMPLETE** | — | — |
| L8 | **Overdue view** | Overdue is computed for notices/dashboard, but there is **no overdue filter for dispatch** | — | — | **PARTIAL** | Medium | Add an "Overdue" filter to the movements list using the existing cutoff logic. |
| L9 | Dispatch information architecture | Dispatch's primary workspace sits under `/admin/*`, alongside administration | `/admin/movements` | permission-gated, so it is safe | **WRONG ROLE/IA** | Medium | Expose `/movements` (or a Dispatch home) so dispatch does not work inside an "admin" area. |
| L10 | Reassignment / cancellation rules | `POST /api/movements/[id]/cancel`; edits via `movement:EDIT` before approval | `/admin/movements/[id]` | `movement:EDIT` | **PARTIAL** | Medium | Confirm and document which fields may change after approval, and whether re-approval is forced. Not verified in this audit. |
| L11 | Dispatch documents | Trip documents are captured at the gate as evidence; dispatch cannot attach a document to a movement | — | — | **MISSING** | Medium | Allow document attachment on the movement record, reusing the media pipeline. |
| L12 | Dispatch on mobile | No dispatch capability in the Staff App | — | — | **MISSING** | Medium (High if dispatch is mobile-first) | Add a dispatch capability and a create/track screen to the existing app. |

## 4. Office / Fleet Administration

| # | Requirement | Route / surface | RBAC | Status | Severity | Note / fix |
|---|---|---|---|---|---|---|
| O1 | Vehicles | `/admin/vehicles`, `/admin/vehicles/[id]` | `vehicle:*` | **COMPLETE** | — | — |
| O2 | Drivers | `/admin/drivers`, `/admin/drivers/[id]` | `driver:*` | **COMPLETE** | — | — |
| O3 | Assignments | `/admin/assignments` | `driver`/`vehicle` | **COMPLETE** | — | — |
| O4 | Licences / PrDP / insurance / roadworthy / other documents | `/admin/documents` | `complianceDocument:*` | **COMPLETE** | — | Types: driver licence, PDP, vehicle licence, roadworthy, insurance, service invoice, fuel receipt, other. |
| O5 | Document expiry management | `/admin/document-rules` + reminder milestones + block/warn/approval actions | `complianceDocument`, `tenant:CONFIGURE` | **COMPLETE** | — | Delivery of reminders is no-op (see §6). |
| O6 | Tyres | `/admin/tyre-configs` | `vehicle:CONFIGURE` | **PARTIAL** | Medium | Layouts and tyre inspection items exist; there is **no tyre history/rotation/replacement record**. |
| O7 | Maintenance / service | — | — | **MISSING** | Medium | No service module: no schedules, work orders or service history. Only a `SERVICE_INVOICE` document type. Pilot workaround: store invoices as documents. |
| O8 | Fuel | — | — | **MISSING** | Medium | Fuel **level** is captured per gate event; there is no fuel transaction log, cost or consumption reporting. `FUEL_RECEIPT` documents only. |
| O9 | Tracker mappings | `/admin/tracker-configuration`, CSV import | `telematics:CONFIGURE` | **COMPLETE** (config) / **EXTERNAL BLOCKER** (data) | High | No live provider adapter. |
| O10 | Inspection configuration and history | `/admin/inspection-templates`, versioned; history via gate events | `inspectionTemplate:*` | **COMPLETE** | — | — |
| O11 | Reconciliations and discrepancies | `/admin/reconciliations`, `/admin/reconciliations/[id]` | `reconciliation:*` | **COMPLETE** | — | — |
| O12 | Investigations | `/investigations`, `/investigations/[id]`, external access | `investigationCase:*` | **COMPLETE** | — | — |
| O13 | Compliance overview | Expiry lists, exceptions, analytics | `/admin/documents`, `/analytics` | **PARTIAL** | Medium | No single compliance summary with a percentage; see W3. |
| O14 | Reports | Analytics CSV/PDF, pilot governance summary PDF, investigation reports | `/analytics`, `/admin/pilot-governance-summary` | **PARTIAL** | Medium | Fixed report set only; no report builder, no scheduled delivery (no email provider). |
| O15 | Staff / users / roles | `/admin/users` (invite, suspend, reactivate, reset) | `user:*` | **COMPLETE** | — | Bulk user import is absent (register R-14). |
| O16 | Billing / usage | `/admin/billing`, `/admin/usage` | `tenantBilling:VIEW`, `invoice:VIEW` | **COMPLETE** | — | Transfer is not metered (register R-03); no payment provider yet. |
| O17 | Imports | `/admin/import` (7 entity types) | per-type | **COMPLETE** | — | — |

## 5. Owner / Executive

Executive Read-Only Viewer holds: `site`, `gate`, `driver`, `vehicle`, `movement`, `gateEvent`, `reconciliation`, `telematics`, `vehicleUsePolicy`, `investigationCase`, `governanceAnalytics`, `analyticsIndicator`, `tenantBilling`, `invoice`, `tenantSubscription` — all VIEW.

| # | Requirement | Route / surface | Status | Severity | Note / fix |
|---|---|---|---|---|---|
| E1 | Executive overview | `/dashboard`; mobile OwnerHome | **COMPLETE** | — | — |
| E2 | Live fleet map | `/admin/fleet-map` (`telematics:VIEW`) | **EXTERNAL BLOCKER** + **WRONG ROLE/IA** | High | No tracker adapter, so the map has no live data. The map also lives under `/admin`; give the executive a non-admin route. **No map on mobile.** |
| E3 | Vehicles out / overdue | Dashboard `vehiclesOut`; mobile overview counts out, overdue, pending approvals, open exceptions, high-risk indicators | **COMPLETE** | — | — |
| E4 | Vehicles **in / available** | Not computed as explicit states | **PARTIAL** | Medium | Derive "available" = active, not out, not locked out, and show all four states together. |
| E5 | Compliance percentage and expiries | Expiring-document notices and lists; dashboard shows expiry warnings | **PARTIAL** | Medium | No compliance percentage anywhere. Add one derived figure (documents valid ÷ required). |
| E6 | Driving Risk | Indicators with rule, threshold, occurrences, data quality | `/analytics/indicators` | **COMPLETE** (engine) / **EXTERNAL BLOCKER** (tracker-derived rules) | High | Speeding, idling and after-hours need tracker data. |
| E7 | Tracker health | Vehicle `gpsStatus`/last communication; stale-tracker rule; fleet map health column | **PARTIAL** + **EXTERNAL BLOCKER** | Medium | No real-time offline threshold (register), and no data without a provider. |
| E8 | Serious alerts and defects | Failed inspections and defects are **exceptions**, and the Executive role has **no `exception:VIEW`** | `/dashboard`, `/notifications` | **WRONG ROLE/IA** | **High** | An owner cannot open the exception list that represents defects and serious alerts. Add `exception:VIEW` to Executive Read-Only Viewer, or give the role a read-only alerts view. |
| E9 | Evidence linked to alerts | Executive has **no `mediaAsset:VIEW`** | — | **WRONG ROLE/IA** | Medium | An owner cannot open inspection photos. Decide deliberately: add the permission, or disclose that evidence review is a manager function. |
| E10 | Unresolved discrepancies / investigations | `/admin/reconciliations`, `/investigations` | **COMPLETE** | — | Reconciliation and case visibility are both granted. |
| E11 | Selected approvals | Executive deliberately lacks `movement:APPROVE`; mobile `approvals` capability requires it | **WRONG ROLE/IA** (by design) | Medium | If the owner should approve, grant `movement:APPROVE` to that person's role, or give the owner the Approving Manager role. Decide per customer. |
| E12 | Storage / usage visibility | `/admin/usage` (`tenantBilling:VIEW`) | **COMPLETE** | — | Transfer shows as unavailable (R-03). |
| E13 | Subscription / invoice visibility | `/admin/billing` | **COMPLETE** | — | — |
| E14 | Useful mobile executive experience | Mobile OwnerHome + OwnerMovement + Notifications | **PARTIAL** | Medium | Counts and approvals only: no map, no evidence, no compliance detail (E2, E8, E9). |

---

## 6. Cross-cutting findings

1. **The Staff App is a Security app.** It adapts to `guard` and `ownerOverview` only. Dispatch has no mobile surface and Driver has no account, so "Staff adapts to Driver/Security/Dispatch" is **not true today**.
2. **Dispatch and executive work happens inside `/admin/*`.** Permissions are enforced correctly, so this is an information-architecture problem, not a security one.
3. **Notification delivery is honest but silent.** No email, WhatsApp or push provider exists; reminders and alerts appear in-app only.
4. **Tracker-dependent features degrade honestly** (map, Driving Risk, stop/dwell, tracker health), but there is no live data until a provider is activated.

## 7. The Driver decision (needed before the pilot)

Three options, in increasing cost:

| Option | What the driver gets | Work required | Pilot risk |
|---|---|---|---|
| **A. Guard-led (current)** | Nothing; the guard inspects with the driver present | none | Acceptable **only if disclosed**. Customer expectations must be set in writing. |
| **B. Read-only driver view** | Today's vehicle, movement, destination, and what is outstanding | `Driver.userId` link, a Driver role, one mobile screen reusing existing APIs | Low; no new governance surface |
| **C. Driver-performed pre-trip** | Driver completes their own pre-trip inspection | Everything in B, plus inspection submission as a driver, evidence upload, and a governance decision about self-inspection versus guard verification | Changes the control model; needs customer and governance sign-off |

**Recommendation: A for Pilot Customer #1, with written disclosure, and B immediately after**, unless the customer has said drivers must have the app. Do not attempt C during the pilot.

## 8. Can each experience be demonstrated end-to-end today?

| Persona | Demonstrable today? |
|---|---|
| **Security Guard** | **Yes** — queue, lookup, inspection, evidence, exception, supervisor escalation, clearance, return and reconciliation, on web and mobile. Identity verification is simulated. |
| **Dispatch** | **Yes, with caveats** — create, submit, approve, track by status. No overdue filter, no movement documents, no mobile. |
| **Office / Fleet Admin** | **Yes** — the broadest coverage in the product. Maintenance and fuel are absent; tracker config has no live data. |
| **Owner / Executive** | **Partly** — overview, analytics, usage and billing work. The map is empty without a tracker, and the role cannot open exceptions or evidence. |
| **Driver** | **No** — there is no driver login. |

## 9. Recommended implementation order

**Pilot-critical (before Customer #1)**
1. **E8** — give the owner sight of serious alerts and defects (`exception:VIEW` on the Executive role, or a read-only alerts view). One-line RBAC change plus a test.
2. **Driver decision (§7)** — choose A, B or C and record it. If B, implement it now; it is small.
3. **S3 / O9 / E2 / E6 / E7** — confirm in writing what identity verification and tracker features the customer is being promised, since all are external blockers.

**Should fix before the pilot (usability/IA, not safety)**
4. **L9 + L12** — a dispatch home outside `/admin`, then a dispatch mobile surface.
5. **L8 + S11** — overdue visibility for dispatch and at the gate.
6. **E4 + E5** — vehicles in/available, and one compliance percentage.
7. **S10** — explicit wrong-driver action.
8. **E9 / E11** — decide the owner's evidence and approval rights per customer.
9. **L11** — attach documents to a movement.

**Post-pilot / V2**
10. **O7 maintenance/service**, **O8 fuel**, **O6 tyre history** — real modules, each non-trivial.
11. **O14** — report builder and scheduled delivery (needs an email provider).
12. **E14** — full mobile executive experience (map, evidence, compliance detail).
13. **Driver option C**, if the customer wants driver-performed inspections.

**External dependencies**
- Tracker provider API and customer authorisation — blocks E2, E6, E7, O9 and the stop/dwell rules.
- Facial-verification provider — blocks S3 in production.
- Email/WhatsApp provider — blocks reminder delivery and scheduled reports.
- Payment provider — separate commercial workstream.


---

## 12. What changed after this audit (same day, commits `847d964`..`8bb7dc5`)

The audit above is deliberately unedited: it records the state at `e1c41b8`. This section records
what was then built, and — as important — what has not been verified.

| Audit finding | What was done | Verified? |
|---|---|---|
| **E8/E9** Executive could see defect counts but not open the defect or its evidence | `exception:VIEW` and `mediaAsset:VIEW` granted to Executive Read-Only Viewer, read-only, with a 24-entry forbidden matrix proving no create/edit/delete/configure/approve and no cross-tenant read | Tests written (`tests/owner-executive-visibility.test.ts`), **NOT RUN** |
| **D1** No Driver role; a Driver was not a User | `Driver.userId` (optional, unique, ON DELETE SET NULL), a `Driver (Mobile)` role holding exactly one permission (`driverSelfService:VIEW`), one endpoint with no id parameter, and a read-only "My day" screen in the existing Staff app | Schema accepted by `prisma generate`; **migration not applied**; 12 tests written, **NOT RUN** |
| **G3/G4** No explicit wrong-driver action; no overdue indicator in the gate queue | Wrong-driver action files a CRITICAL supervisor-required exception and escalates in one step; overdue badge added to the queue from one shared definition of overdue | 9 tests written, **NOT RUN**. A real silent-override hole was found and closed while implementing it — see below |
| **L9/D3** Dispatch's workspace sat under `/admin/*`; no overdue filter | `/dispatch` is the new home with server-side `movement:VIEW`; `/admin/movements` redirects; OVERDUE is a derived view over IN_PROGRESS, not a ninth status | 11 tests written (7 pure, 4 DB-backed), **NOT RUN** |
| **E1/E2** Owner numbers disagreed between web and mobile | One fleet status summary (out / on site / available / overdue + compliance %), used by both, with the definitions shown next to the figures | 8 tests written, **NOT RUN** |
| **R-24** No self-service password reset | `/forgot-password`, `/reset-password`, single-use hashed tokens, all sessions revoked on completion, honest no-op delivery | 20 tests written, **NOT RUN**; **migration not applied** |

### Security defect found and fixed during this work

`beginVehicleChecks()` had no from-state precondition, and the gate state table permits
`EXCEPTION_RAISED → VEHICLE_CHECKS_IN_PROGRESS` and `SUPERVISOR_REVIEW → VEHICLE_CHECKS_IN_PROGRESS`.
An officer who raised a serious exception could therefore call "start checks" again, return to
checks, and clear the vehicle — with no supervisor ever seeing the escalation. Those two edges
belong to `resolveException()` alone, which is where the self-approval and escalation rules live.
`beginVehicleChecks()` now accepts `IDENTITY_VERIFIED` only. The mobile "Clear movement" button is
likewise no longer offered during `SUPERVISOR_REVIEW`, where the server has always refused it.

This was a pre-existing hole, not one introduced by the wrong-driver work.

### Still open from this audit

- **E2** live fleet map — EXTERNAL BLOCKER, no tracker adapter (unchanged).
- **E11** Executive approvals — deliberate role design, unchanged.
- **E14** mobile executive depth — partially improved (fleet status + compliance); no map, no evidence viewer on mobile.
- Maintenance, fuel and tyre rotation history — deliberately not built before the pilot, see `INFORMATION_ARCHITECTURE_AND_SCOPE.md` §3.
- Light mobile dispatch capability — deferred; the dispatcher's web home is now outside `/admin/*`, which was the pilot-blocking half.
- Movement document attachment — **already existed** (Phase 5C, `MOVEMENT_DOCUMENT`): upload on the movement detail page, listed by `GET /api/movements/[id]`, with tests. No work needed.

### Verification status, stated plainly

Every test named above is written and committed. **None has been executed**, because the machine
had 0.6–1.0 GB of free RAM throughout and Postgres was not running. The three migrations added
this day have **not been applied to any database**. ESLint passed on every file changed, and
`prisma generate` accepted the schema — those are the only tools that actually ran.
