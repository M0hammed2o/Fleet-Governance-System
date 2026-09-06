# Claude Code Prompt — Autonomous GenBridge Pilot V1 Completion + UI Implementation

Continue autonomously in the CURRENT local GenBridge Fleet Governance repository.

Before changing anything, inspect:
- current HEAD
- origin/master
- ahead/behind
- worktree
- migrations
- current test/release status
- current UI architecture
- current role/permission model
- existing Document Centre/OCR, tracker, inspections, billing, retention and notification code

DO NOT assume any previously reported SHA is still current.

## AUTONOMOUS MANDATE

Work independently until all reasonably achievable Pilot V1 engineering in this mandate is complete.

Use this loop continuously:

Investigate
→ design against existing architecture
→ implement
→ focused tests
→ fix
→ logical local commit
→ continue

Do not stop after each workstream to ask normal preference questions.

Use sound engineering judgement. If one area is externally blocked, record it and continue all independent work.

## HARD BOUNDARIES

DO NOT:
- push
- deploy
- force-push
- rewrite existing history unnecessarily
- destructively modify hosted production databases
- create paid external services/accounts
- use real customer data
- fabricate tracker APIs
- fabricate OCR capabilities
- fabricate WhatsApp delivery
- enable production biometrics
- weaken tenant isolation/RBAC
- bypass release gates

Local commits are allowed.

## AUTHORITATIVE DESIGN HANDOFF

Read FIRST:

`START_HERE.md`

Then read the complete:

`design_handoff_genbridge_design_system/README.md`

and:

`design_handoff_genbridge_design_system/tokens.css`

Use:

`design_handoff_genbridge_design_system/reference/GenBridge Design System.dc.html`

and:

`reference_images/control_room_design_system_reference.png`

as visual references.

### Critical design rules

This design is APPROVED.

Do not reinterpret it into a generic SaaS theme.

The intended direction is:
- industrial, premium, operational
- cool control-room
- light content surfaces as primary
- charcoal/slate navigation
- petrol-teal brand/accent
- neutral structure
- semantic status colours only

Brand:
- petrol teal, not generic blue

Primary action:
- `#0F7178`

Brand:
- `#0E4A4F`

Chrome:
- `#14181B`

Canvas:
- `#F4F5F4`

Panels:
- `#FFFFFF`

Status colours:
- green only for healthy/compliant/cleared
- amber only for warning/expiry
- red only for critical/blocked/failure
- navy/violet only where the design-system status table defines them

Do not use green as a normal action button.

Fonts:
- Archivo
- IBM Plex Mono for registrations/VIN/odometer/litres/seal/container/delivery-note/PO/times

Spacing:
- 4 / 8 / 12 / 16 / 24 / 32 only

Radius:
- restrained 3 / 6 / 8 / 10 / pill

Avoid:
- rounded-3xl everywhere
- large soft shadows
- neon/futuristic styling
- generic blue enterprise dashboard feel
- overly dense KPI walls

Use the approved status system consistently.

## IMPORTANT — DESIGN REFERENCE IS NOT PRODUCTION MARKUP

The `.dc.html` reference is a visual/behaviour prototype.

Do NOT copy its runtime or markup structure into production.

Recreate it using the existing Next.js / React / Tailwind architecture.

`tokens.css` is intended to be adapted into `src/app/globals.css`.

Preserve all existing server-side functionality and permission checks.

## PHASE 1 — SHARED DESIGN SYSTEM FOUNDATION

Implement/reconcile shared production components, reusing existing components where practical:

- App shell
- Role-aware navigation
- StatusBadge
- buttons
- form controls
- search/filter controls
- tabs
- tables
- KPI/signal cards
- charts
- timeline/audit trail
- alerts
- drawers
- modals
- confirmation UI
- toasts
- empty states
- loading states
- error states
- responsive shell
- bottom navigation where appropriate

Centralise status labels/styles.

Remove ad-hoc duplicated status colour maps as screens are migrated.

Preserve accessibility.

## PHASE 2 — THREE PURPOSE-BUILT WORKSPACES

The same SaaS must present three coherent experiences.

### A. Owner Command Centre

Desktop-first executive fleet command centre.

Prioritise:
- Needs Attention
- Fleet Today
- Current Movements
- Live Fleet Map
- Compliance
- Driving Risk
- Tracker Health
- Open Exceptions
- Investigations
- Governance Summary
- Usage/Storage where appropriate

The owner should understand in seconds:
- what is happening
- what is wrong
- what needs action

### B. Office / Staff Operations Workspace

Task-focused.

Prioritise:
- dispatch
- approvals
- deliveries
- vehicle/driver availability
- documents/OCR review
- service/fuel
- compliance expiries
- exceptions
- investigations
- reporting appropriate to role

### C. Security / Gatehouse Terminal

Tablet/mobile-first.

Extremely simple.

Touch targets minimum 56px on gate workflows.

A routine departure/return must target under 5 minutes.

No unnecessary technical language.

Primary flow:
vehicle
→ driver
→ required quick checks
→ evidence only when policy/problem requires it
→ clear/block/escalate
→ submit

Do not make guards complete long office-style forms.


## PHASE 2B — OWNER + STAFF MOBILE APPLICATIONS

Pilot V1 must include mobile app experiences for BOTH Owners and Staff.

Use the existing React / Vite / Capacitor mobile architecture and extend it cleanly.

Prefer a single maintainable role-aware mobile application/codebase unless there is a strong documented reason separate binaries are required.

### Owner app experience

Build an executive mobile command centre:
- fleet status
- live map
- vehicles out / overdue / available
- serious alerts
- compliance expiry
- tracker health
- Driving Risk
- investigations
- exceptions
- notifications
- approvals where permitted
- concise usage/storage visibility where appropriate

Do not simply shrink the desktop dashboard.

### Staff app experience

Adapt the mobile workspace to staff role:
- Security/gate
- Driver
- Dispatch/logistics
- Delivery capture
- Fleet/GPS
- Compliance/admin where appropriate

The Security/Driver flow must support the complete quick inspection and departure/return lifecycle.

Target routine walk-around completion under 5 minutes.

Support:
- OK / Problem
- conditional evidence
- delivery note/document capture
- OCR review where role permits
- odometer/fuel
- clear/block/escalate
- notifications

Do not invent offline capability.
If V1 is online-only, document it honestly.

Run mobile TypeScript/lint/tests, Capacitor sync and Android build verification.

## PHASE 3 — CONFIGURABLE INSPECTION SCHEDULES

Read `V1_PRODUCT_REQUIREMENTS.md`.

Implement customer-configurable:
- tyre checks
- general vehicle checks
- departure checks
- return checks
- time/mileage/movement-based cadence where existing data supports it
- required evidence rules
- blocking/escalation rules

Reuse existing inspection templates and tyre structures instead of creating a parallel subsystem.

Routine flow:
OK / Problem

Only ask for detailed evidence/description when necessary.

Add measurement/UAT coverage demonstrating the routine flow is realistically designed to complete in under five minutes.

## PHASE 4 — DOCUMENT EXPIRY ALERTS

Default:
30 days before expiry.

Support configurable reminders:
30 / 14 / 7 / 1 / expired

Reuse existing compliance/document engine.

Notifications:
- in-app
- WhatsApp when configured
- other existing supported channels where appropriate

## PHASE 5 — DRIVING RISK

Do NOT call the driver legally negligent.

Build/extend a Driving Risk engine using normalized tracker events only when supported.

Possible signals:
- speeding
- harsh braking
- harsh acceleration
- harsh cornering
- excessive idling
- after-hours use
- unauthorised movement
- unexpected stop
- repeated high-risk events

Every finding requires provenance.

Unsupported provider capabilities must render as unavailable/not comparable, never inferred.

## PHASE 6 — STOP / IGNITION EVENTS

Add configurable event rules:
- ignition off
- stopped
- stopped > X minutes
- unexpected stop
- stopped outside approved location
- stopped during active delivery
- engine off during active dispatch

Avoid alert spam.

Do not fire from a single speed=0 sample unless the provider emits a trusted explicit event.

Use configurable dwell rules.

## PHASE 7 — LIVE FLEET MAP

Implement a customer-facing Fleet Map using normalized tracker data.

Show, where available:
- vehicle
- driver
- last position
- movement state
- speed
- ignition
- last update
- stop duration
- tracker health

Do not create a second raw tracker data warehouse merely for the map.

Use bounded history and normalized current state.

Keep map-provider integration replaceable.

## PHASE 8 — NOTIFICATION CHANNELS + WHATSAPP

Preserve in-app notifications.

Add a provider-neutral WhatsApp notification boundary and customer notification preferences.

Do not fabricate a real send if credentials/provider are unavailable.

Support:
- document expiry
- overdue vehicle
- approval required
- serious tracker/gate mismatch
- tracker unavailable
- serious driving-risk event
- defect/block
- investigation escalation
- unexpected stop

Meter WhatsApp usage.

Respect opt-in/template status.

## PHASE 9 — BACKUP / RETENTION / ARCHIVE

Implement the backup/export architecture described in `V1_PRODUCT_REQUIREMENTS.md`.

Requirements:
- tenant-only archive
- manifest
- integrity hash
- encryption
- status
- audit
- transfer verification
- bounded retry
- restore-verification metadata

Destination architecture:
- customer backup agent/outbound model
- SFTP
- S3-compatible

Do not create a raw multi-tenant DB dump export.

Build customer-facing backup status/configuration UX and platform support visibility.

Implement retention policy structure around the 18-month target but do not claim legal compliance.

Legal hold/investigation hold must prevent automated deletion where appropriate.

## PHASE 10 — BILLING + USAGE METERING

Implement plan/usage configuration centrally.

Current public launch defaults:
- R3,999 base monthly
- 5 included users
- R129 per active vehicle
- R79 per additional user

These MUST be configurable so Mohammed can change pricing before launch.

Meter:
- active vehicles
- billable users
- storage
- monthly transfer
- OCR
- WhatsApp
- managed archive usage

Suggested initial allowances:
- 25 GB active storage
- 100 GB monthly transfer

Current configurable managed-storage add-ons:
- 100 GB total: R199/month
- 250 GB total: R349/month
- 500 GB total: R599/month
- 1 TB total: R999/month
- >1 TB: enterprise/custom

Current configurable transfer add-ons:
- additional 100 GB: R149/month
- additional 250 GB: R299/month
- additional 500 GB: R499/month
- additional 1 TB: R799/month
- very high usage: enterprise/custom

OCR and WhatsApp must be metered with configurable fair-use allowances.
Do not implement unlimited usage.

Do not hard-stop safety-critical workflows at 100%.

Build:
- customer Usage page
- warnings at 70/85/95/100
- overage state
- platform admin visibility
- audit of commercial configuration changes

Do not build a broad accounting ERP.

## PHASE 11 — STORAGE DISCIPLINE

Routine inspections should primarily produce structured records.

Default media policy:
- no mandatory routine video
- compress/resize images
- bound video duration/file size
- problem/incident/policy evidence only
- meter storage and transfer per tenant
- prevent oversized/repeated media abuse
- enforce plan-aware usage thresholds without breaking safety-critical operations

Maintain secure upload validation and tenant isolation.

## PHASE 12 — CLOUD PORTABILITY

DO NOT migrate from the current stack to AWS/Azure in this phase.

Instead verify new architecture remains portable:
- Docker
- PostgreSQL
- object-storage abstraction
- provider-neutral tracker
- provider-neutral document intelligence
- provider-neutral notification channels

Avoid unnecessary Supabase/Render lock-in in new code.

## UX ACCEPTANCE CRITERIA

A first-time customer must be able to understand the product without Mohammed explaining every screen.

Every important screen should answer:
- what is this?
- what needs attention?
- what can I do?
- what happens next?

Audit:
- navigation
- forms
- tables
- empty states
- loading
- errors
- statuses
- responsive behaviour
- accessibility
- role-specific information density

Responsive checks:
- 390px
- 820px
- 1440px
- 1920px

## SECURITY / PRIVACY

Review all new work for:
- tenant isolation
- horizontal ID escalation
- uploads
- backup destinations
- signed access
- archive encryption
- secrets
- usage/billing tampering
- tracker PII
- document PII
- WhatsApp recipient data
- audit redaction
- retention/deletion safety

Fix legitimate Critical/High issues before release gates.

## TESTING LOOP

For each phase:
- focused unit tests
- relevant repository/integration tests
- Playwright for high-value customer paths
- no weakening tests to force green
- no leaving main knowingly broken

Make logical LOCAL commits.

## FINAL RELEASE

After all local engineering work is exhausted:

Run the repository's authoritative release gate.

Require two consecutive complete passes on the SAME commit.

No waived failures.

If the machine is resource-starved, diagnose environment vs code before changing assertions.

Do not push.
Do not deploy.

## FINAL REPORT

Report:
- starting HEAD
- final HEAD
- origin/master
- commits added
- ahead/behind
- clean worktree
- migrations
- exact test counts
- Playwright
- Customer #1 journey
- Android/mobile
- Docker
- security
- Gate A
- Gate B

Feature matrix:
- Design system
- Owner web workspace
- Office web workspace
- Security web/gate workspace
- Owner mobile app experience
- Staff mobile app experience
- Inspection schedules
- 5-minute quick check
- Expiry notifications
- Driving Risk
- stop/ignition alerts
- Fleet Map
- in-app notifications
- WhatsApp boundary
- backups
- retention
- billing
- usage metering
- storage quotas
- OCR/documents
- tracker
- reports
- Android

Mark each:
- COMPLETE
- EXTERNAL ACTIVATION BLOCKER

Remaining items should ideally be external only:
- real tracker credentials/provider approval
- real WhatsApp provider credentials/templates
- real map/provider credentials if required
- real OCR provider credentials if required
- production storage credentials
- production backup destination/customer server
- real customer data
- human UAT
- physical Android device
- POPIA/legal
- push/deployment approval

Final decision:

`V1 ENGINEERING COMPLETE — READY FOR CUSTOMER #1 ACTIVATION`

or

`V1 ENGINEERING NOT COMPLETE`

DO NOT PUSH.
DO NOT DEPLOY.
