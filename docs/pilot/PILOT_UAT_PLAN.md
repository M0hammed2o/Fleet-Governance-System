# Pilot UAT Plan — Owner, Office, Security and Mobile

| | |
|---|---|
| Prepared | 2026-09-14, against commit `6ae53c5`; reviewed 2026-09-15 against `811daca` (record columns, OFF-04, X-09 to X-12 added) |
| Status | Ready for customer review. **Not yet executed.** |
| Scope | V1 behaviour a pilot customer will actually use, including the Phase 3–11 additions: inspection schedules, 5-minute check, expiry reminders, Driving Risk, stop/dwell, Fleet Map, notifications, backups, retention, usage and billing. |
| Relationship to existing UAT | Complements the existing 45-case synthetic catalogue (`pilot/uat-catalogue.json`, validated by `npm run pilot:uat:validate`; execution pack via `npm run pilot:uat:execution:init`) and root `HUMAN_UAT_EXECUTION_GUIDE.md`. Record defects in root `PILOT_DEFECT_REGISTER.md`. |
| Verification | Expected results state the **intended** V1 behaviour. The core rules (evidence-on-problem, supervisor escalation, no self-approval, document expiry actions, 60 s video limit, upload rate limit, usage never blocking, credential redaction) were cross-checked against code at `6ae53c5`. Other rows (e.g. mobile approval, import duplicate handling, login enumeration) were not individually confirmed by inspection; a fail on those rows may be a defect or a plan error and must be triaged. This plan has not been run against a live environment. |

## 1. Environment, entry and exit criteria

**Environment:** staging (or dedicated pilot environment) at an approved release-candidate commit that has passed two consecutive `npm run pilot:rc` gates. Synthetic or customer-approved pilot data only. Android pilot devices as per root `PILOT_DEVICE_SETUP_GUIDE.md`.

**Entry criteria**
1. Onboarding checklist sections 1–9 at least `Loaded` (`PILOT_ONBOARDING_CHECKLIST.md`).
2. One named user per persona below, each with only their own role.
3. At least one second approver available (separation-of-duty tests need two people).
4. Test vehicles: V-A (all documents valid), V-B (vehicle licence expiring in ≤7 days), V-C (driver licence expired), V-D (no tracker mapping).
5. Known limitations sheet shared with testers: online-only gate flow, synthetic OCR, no live tracker adapter unless activated, no WhatsApp or email delivery (reminders are recorded as not sent, not as delivered), no real backup transfer, automated deletion disabled for the pilot (`PILOT_READINESS_MISMATCH_REGISTER.md` R-07).

**Exit criteria**
1. 100 % of scenarios executed or formally deferred with reason.
2. Zero open **Critical** or **High** defects.
3. Medium defects have an agreed workaround and owner.
4. `FIVE_MINUTE_INSPECTION_UAT.md` acceptance met.
5. Customer's authorised representative signs §8.

**Severity definitions**
- **Critical:** security/tenant-isolation breach, wrong vehicle cleared, data loss, wrong invoice amount.
- **High:** a core workflow cannot be completed with no workaround.
- **Medium:** workflow completes with a workaround or incorrect non-critical data.
- **Low:** cosmetic or wording.

**How to record each row:** tick **Result** P (pass) or F (fail); put the screenshot or file name under **Evidence ref**; the tester's initials under **Tester**; the local date and time the step was completed under **Timestamp** (`YYYY-MM-DD HH:MM`, tenant time zone); anything unexpected, the device used for mobile rows, and the defect ID for every fail under **Notes**. **Preconditions:** each section's preconditions apply to every row in it; a row's own steps state any extra precondition. Screenshots must not show real personal data beyond what the test requires.

---

## 2. Owner (Company Administrator / Executive Viewer, web)

Preconditions: logged in as Company Administrator (OWN-01 to OWN-10) or Executive Viewer (OWN-11 to OWN-12).

| ID | Scenario and steps | Expected result | Evidence to capture | Result | Evidence ref | Tester | Timestamp | Notes |
|---|---|---|---|---|---|---|---|---|
| OWN-01 | Open the dashboard at the start of the day | Current counts for movements, open exceptions, expiring documents and indicators; no other tenant's data | Screenshot | ☐P ☐F | | | | |
| OWN-02 | Admin → Organisation: confirm company details and time zone | Values match onboarding checklist §1; times on screens render in tenant zone | Screenshot | ☐P ☐F | | | | |
| OWN-03 | Admin → Users: invite a new user and assign a role; then suspend a user | Invited user appears as invited; suspended user can no longer log in; audit entries recorded | Screenshots + audit log entry | ☐P ☐F | | | | |
| OWN-04 | Admin → Inspection templates: create/edit the departure template per `PILOT_CONFIGURATION_DEFAULTS.md` §1, including one `TIME_OR_DISTANCE_INTERVAL` tyre item | Template saved as a **new version**; earlier gate events still show the questions they were asked | Screenshot of version list | ☐P ☐F | | | | |
| OWN-05 | Admin → Document rules: set `DRIVER_LICENCE` = `BLOCK_CLEARANCE`, `VEHICLE_LICENCE` = `REQUIRE_SUPERVISOR_APPROVAL`; confirm reminder milestones 30/14/7/1/0 | Rules saved and audited | Screenshot | ☐P ☐F | | | | |
| OWN-06 | Admin → Governance settings: set stop dwell to 20 min and late-return grace to 30 min | Values saved within allowed ranges; out-of-range value rejected with a clear message | Screenshot of save and rejection | ☐P ☐F | | | | |
| OWN-07 | Admin → Usage: review vehicles, users, storage, OCR, WhatsApp | Active vehicle and billable user counts match the fleet; storage shows used vs 25 GiB allowance with warning level; **transfer shows "not available"** (not a fake number) | Screenshot | ☐P ☐F | | | | |
| OWN-08 | Admin → WhatsApp preferences: enter business number, opt in, choose categories | Saved. No WhatsApp message is claimed as delivered while no provider is connected (history empty or not sent). | Screenshot | ☐P ☐F | | | | |
| OWN-09 | Admin → Backup configuration: add an SFTP destination with a credential reference; reload the page | Destination saved; the credential reference is **never displayed back**, only "a credential is configured"; saving again with a blank field keeps the existing reference | Screenshots before/after reload | ☐P ☐F | | | | |
| OWN-10 | Admin → Retention: view policies; place a legal hold on one evidence item with a reason | Hold recorded with reason and audit entry; item cannot be deleted while held | Screenshot + audit entry | ☐P ☐F | | | | |
| OWN-11 | Executive Viewer: open analytics indicators and one indicator's explanation | Indicator shows rule, threshold, occurrences and data quality/provenance; wording is "requires review", not a finding of fault; no edit controls | Screenshot | ☐P ☐F | | | | |
| OWN-12 | Executive Viewer tries an admin URL directly (e.g. `/admin/users`) | Access denied; no data shown | Screenshot | ☐P ☐F | | | | |

## 3. Office (Dispatch, Fleet and GPS Manager, Approving Manager, Finance)

| ID | Persona | Scenario and steps | Expected result | Evidence to capture | Result | Evidence ref | Tester | Timestamp | Notes |
|---|---|---|---|---|---|---|---|---|---|
| OFF-01 | Dispatch | Create a movement for V-A with driver, planned departure/return and cargo summary; submit | Movement in `SUBMITTED`; approvers see "awaiting approval" notice | Screenshot | ☐P ☐F | | | | |
| OFF-02 | Dispatch | Try to approve own movement | Blocked (self-approval disabled) | Screenshot of error | ☐P ☐F | | | | |
| OFF-03 | Approving Manager | Approve OFF-01 movement; reject a second movement with a reason | Approved movement available to the gate; rejection reason visible to requester; both audited | Screenshots + audit | ☐P ☐F | | | | |
| OFF-04 | Fleet & GPS | Import vehicles/drivers via Admin → Import using the pilot CSV templates (dry run first) | Preview reports row-level results (create / skip duplicate / error) without writing; commit re-validates and creates only valid rows; re-running the same file reports every row as a skipped duplicate and creates nothing; a `tenant_id`/`tenant_slug` column is ignored with a warning | Dry-run output + screenshot | ☐P ☐F | | | | |
| OFF-05 | Fleet & GPS | Upload a driver licence in Documents; review OCR-extracted fields and confirm | Extracted fields clearly marked for human confirmation; confirmed values update the driver record; source file retained | Screenshots | ☐P ☐F | | | | |
| OFF-06 | Fleet & GPS | View V-B (licence expiring ≤7 days) | Expiring warning on vehicle and in notices; reminder milestone visible | Screenshot | ☐P ☐F | | | | |
| OFF-07 | Fleet & GPS | Set V-A to `WORKSHOP_LOCKOUT` | Vehicle cannot be cleared at the gate; still counts as an active billable vehicle | Screenshot | ☐P ☐F | | | | |
| OFF-08 | Fleet & GPS | Admin → Fleet Map | Mapped vehicles show last position, speed, ignition, last update and stop duration where data exists. V-D shows **tracking unavailable**, never a guessed position. | Screenshot | ☐P ☐F | | | | |
| OFF-09 | Fleet & GPS | Admin → Tracker configuration: map V-D to a provider asset reference, then end the mapping | One active mapping at a time; ended mapping kept in history; audited | Screenshots | ☐P ☐F | | | | |
| OFF-10 | Approving Manager | Resolve a HIGH exception escalated to supervisor review (raised by a guard in SEC-06) | Resolution requires notes; the raising guard cannot resolve it; gate event proceeds only after resolution | Screenshots | ☐P ☐F | | | | |
| OFF-11 | Approving Manager | Reconciliations: open the return reconciliation for a completed movement with odometer and fuel differences | Discrepancies listed against configured tolerances; resolving each requires explanation; reconciliation stays open until all are resolved | Screenshots | ☐P ☐F | | | | |
| OFF-12 | Finance | Billing: view current invoice for the period | Line items: base fee, vehicle fee × active vehicles, and user fee only if active users exceed included users; amounts match `PILOT_CONFIGURATION_DEFAULTS.md` §11 or the negotiated agreement; VAT only if platform VAT registration is configured | Screenshot + manual recalculation | ☐P ☐F | | | | |
| OFF-13 | Finance | Try to open gate evidence or edit a vehicle | Denied (finance role has no such permission) | Screenshot | ☐P ☐F | | | | |
| OFF-14 | Investigator | Create an investigation case from a gate exception; attach evidence; confirm source exception unchanged | Case created once (duplicate referral prevented); original exception record not altered | Screenshots | ☐P ☐F | | | | |

## 4. Security (Gate Security Officer and Security Supervisor, web gate workspace)

Preconditions: approved movements exist for V-A (routine), V-B, V-C and one vehicle with a known defect. Gate officer logged in on the gate device or browser.

| ID | Scenario and steps | Expected result | Evidence to capture | Result | Evidence ref | Tester | Timestamp | Notes |
|---|---|---|---|---|---|---|---|---|
| SEC-01 | Open the gate queue; select V-A's expected departure | Only approved movements for this site/gate appear | Screenshot | ☐P ☐F | | | | |
| SEC-02 | Verify driver identity (normal capture or manual fallback as configured) | Identity step recorded with method and time; fallback requires supervisor where configured | Screenshot | ☐P ☐F | | | | |
| SEC-03 | **Routine departure:** answer every due item OK, enter odometer and fuel, clear the vehicle | Only **due** items shown (interval items not yet due are hidden); no photo requested for OK answers; vehicle cleared; time recorded for the 5-minute measurement | Screen recording or stopwatch + gate event ID | ☐P ☐F | | | | |
| SEC-04 | Answer "Problem" on "No new visible body damage" without a photo | Submission blocked: evidence required on problem | Screenshot of message | ☐P ☐F | | | | |
| SEC-05 | Attach a photo to SEC-04 and submit | Photo accepted and compressed; MEDIUM exception raised; vehicle can proceed with observation per rule | Screenshot | ☐P ☐F | | | | |
| SEC-06 | Answer "Problem" on "Tyres visually safe" (HIGH) | Exception raised and **escalated to supervisor review**; officer cannot clear the vehicle directly | Screenshot | ☐P ☐F | | | | |
| SEC-07 | Same officer attempts to resolve the SEC-06 exception | Blocked (no self-approval) | Screenshot | ☐P ☐F | | | | |
| SEC-08 | Supervisor resolves SEC-06 with `WORKSHOP_LOCKOUT` | Vehicle denied/held; vehicle status reflects lockout; notice raised | Screenshot | ☐P ☐F | | | | |
| SEC-09 | V-C departure (driver licence expired, rule `BLOCK_CLEARANCE`) | Clearance blocked with the document reason shown | Screenshot | ☐P ☐F | | | | |
| SEC-10 | V-B departure (vehicle licence expired, rule `REQUIRE_SUPERVISOR_APPROVAL`) | Supervisor approval required before clearance | Screenshot | ☐P ☐F | | | | |
| SEC-11 | Capture delivery note photo for a departure | Stored as delivery document evidence linked to the gate event | Screenshot | ☐P ☐F | | | | |
| SEC-12 | Record a 70-second video as evidence | Rejected or stopped at the 60-second limit with a clear message | Screenshot | ☐P ☐F | | | | |
| SEC-13 | **Routine return** for V-A: due items OK, odometer and fuel | Return completed within target time; return reconciliation created | Timing + gate event ID | ☐P ☐F | | | | |
| SEC-14 | Try to process a vehicle with no approved movement | Not possible to clear; clear message to contact dispatch/supervisor | Screenshot | ☐P ☐F | | | | |

## 5. Mobile (Android app: owner view and security view)

Preconditions: pilot Android devices enrolled, app installed per root `MOBILE_RELEASE_CHECKLIST.md`; test users for Owner and Gate Security Officer.

| ID | Persona | Scenario and steps | Expected result | Evidence to capture | Result | Evidence ref | Tester | Timestamp | Notes |
|---|---|---|---|---|---|---|---|---|---|
| MOB-01 | Owner | Log in on the Android app | Owner home shows notices and key counts for own tenant only | Screenshot | ☐P ☐F | | | | |
| MOB-02 | Owner | Open a notice deep link (e.g. vehicle, indicator) | Opens the correct record; requires authenticated session | Screenshot | ☐P ☐F | | | | |
| MOB-03 | Owner | Approve a waiting movement from the app (if the role permits) | Same rules as web: no self-approval, audited | Screenshot | ☐P ☐F | | | | |
| MOB-04 | Security | Log in on the guard device; open today's expected movements | Only this tenant's approved movements | Screenshot | ☐P ☐F | | | | |
| MOB-05 | Security | Perform SEC-03 routine departure fully on the device | Completed with large OK/Problem controls; no typing except readings | Timing + gate event ID | ☐P ☐F | | | | |
| MOB-06 | Security | Take a photo with the device camera for a Problem answer | Camera opens in-app; photo uploads; retry on transient failure; no duplicate upload | Screenshot | ☐P ☐F | | | | |
| MOB-07 | Security | Turn on flight mode mid-inspection, attempt to submit, then reconnect | App shows a clear failure. It does **not** claim success offline, and after reconnecting it reloads authoritative server state without duplicate results. | Screen recording | ☐P ☐F | | | | |
| MOB-08 | Security | Lock and unlock device / background the app during an inspection | Session handled securely; inspection state recovered from server | Screenshot | ☐P ☐F | | | | |
| MOB-09 | Security | Log out; press back | No cached sensitive screens accessible after logout | Screenshot | ☐P ☐F | | | | |
| MOB-10 | Any | Rotate device / use in low light and bright sunlight at the gate | Controls readable and usable; photos legible | Photos of screen | ☐P ☐F | | | | |

## 6. Cross-cutting security and truthfulness checks

| ID | Scenario and steps | Expected result | Evidence | Result | Evidence ref | Tester | Timestamp | Notes |
|---|---|---|---|---|---|---|---|---|
| X-01 | Log in as a user of a second test tenant; guess a Customer #1 record URL/ID | Not found / denied; no data leak | Screenshot | ☐P ☐F | | | | |
| X-02 | Open a media/evidence download link after it expires or from another tenant session | Denied | Screenshot | ☐P ☐F | | | | |
| X-03 | Repeated failed logins for one account | Rate limited with a generic message; no account enumeration | Screenshot | ☐P ☐F | | | | |
| X-04 | Storage usage above 100 % in a test tenant, then capture gate evidence | Gate workflow and evidence upload **continue**; usage page shows overage | Screenshot | ☐P ☐F | | | | |
| X-05 | Rapid repeated uploads (script or tester) beyond 200 in 5 minutes by one user | Further uploads rejected with "too many uploads" (HTTP 429); normal use unaffected | Log/screenshot | ☐P ☐F | | | | |
| X-06 | Review audit log for the actions performed in §2–§5 | Every configuration change, approval, resolution, hold and deletion request has actor, time, before/after | Export | ☐P ☐F | | | | |
| X-07 | Deletion request raised by Company Administrator, then approved by same user | Blocked; a different authorised user can approve | Screenshots | ☐P ☐F | | | | |
| X-08 | Vehicle without tracker (V-D) in reports and analytics | Labelled as data unavailable; never counted as a violation | Screenshot | ☐P ☐F | | | | |
| X-09 | Admin → Retention: create an export. Then, **through the API** (no UI button exists yet: `POST /api/retention/export-requests/:id/assets/:mediaAssetId/download-url` with the tester's session), request a download link for one file; wait 6 minutes and open the same link; request a new link | The export stays available for 24 hours, but each download link works for **5 minutes** only; a new link can be requested within the 24 hours; the export record itself contains no link | API responses + times | ☐P ☐F | | | | |
| X-10 | Through the API, request a download link for X-09's export as a second tenant's user, and as a user without retention export permission | Not found (other tenant) / forbidden (no permission); no link issued | API responses | ☐P ☐F | | | | |
| X-11 | Through the API (`POST /api/retention/export-requests/:id/revoke` with a reason), revoke X-09's export, then request a download link | Revocation recorded in the audit log; no new link can be issued (HTTP 410, "no longer available") | API responses + audit entry | ☐P ☐F | | | | |
| X-12 | Upload a video file larger than 200 MB (web or mobile) | Rejected with a size message (HTTP 413) before upload processing; the gate workflow is otherwise unaffected | Screenshot | ☐P ☐F | | | | |
| X-13 | Provision a test tenant administrator (or have one reset by an administrator), then sign in with the temporary password | Sign-in succeeds but lands on "Choose a new password"; opening any other page returns to it; no data is reachable | Screenshots | ☐P ☐F | | | | |
| X-14 | Complete the change, then try the old temporary password in a new private window | The new password works; the temporary one is rejected | Screenshots | ☐P ☐F | | | | |
| X-15 | Sign in as the same user on a second device, then change the password on the first | The second device is signed out on its next action; the device that made the change stays signed in | Screenshots | ☐P ☐F | | | | |
| X-16 | Administrator resets another user's password with a reason, while that user is signed in | The user is signed out immediately; the new temporary password forces a change at next sign-in; the audit log shows `password.admin_reset` with the reason and no password value | Screenshots + audit entry | ☐P ☐F | | | | |
| X-17 | A user without user-management permission, and a user from another tenant, attempt the same reset | Refused (forbidden / not found); the target's password is unchanged | Screenshots | ☐P ☐F | | | | |

## 7. Defect log summary (fill during execution)

| Defect ID | UAT ID | Severity | Summary | Owner | Status | Retest result |
|---|---|---|---|---|---|---|
| | | | | | | |

## 8. Sign-off

| Role | Name | Decision (Accept / Accept with conditions / Reject) | Conditions | Signature | Date |
|---|---|---|---|---|---|
| Customer authorised representative | | | | | |
| Customer operations lead | | | | | |
| Customer security lead | | | | | |
| GenBridge product owner | | | | | |
| GenBridge engineering lead | | | | | |
