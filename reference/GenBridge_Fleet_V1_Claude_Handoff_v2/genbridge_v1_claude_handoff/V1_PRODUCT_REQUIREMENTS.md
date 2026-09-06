# GenBridge Fleet Governance — Pilot V1 Product Requirements

This document records the current intended Pilot V1 product scope. It is deliberately separated from the design-system handoff so presentation-layer rules and product rules remain clear.

## 1. Commercial / SaaS metering

Implement pricing and quotas as central configuration, never as scattered hard-coded literals.

### Launch pricing

- Base monthly platform charge: **R3,999 / month**
- Includes **5 users**
- Active vehicle charge: **R129 / active vehicle / month**
- Additional user: **R79 / additional user / month**

This is the intended public launch pricing.

Platform administrators must be able to change pricing/configuration later without a code deployment.

### Included usage / fair-use defaults

Initial plan defaults:
- **25 GB active managed storage included**
- **100 GB monthly data transfer / bandwidth included**
- **18 months standard active-data retention target**, subject to final legal/POPIA category rules
- In-app notifications included
- Normal Fleet Map usage included
- Standard customer-owned backup/export capability included
- OCR/document processing subject to configurable fair-use allowance
- WhatsApp alerts subject to configurable fair-use allowance

Do not market bandwidth as a technical infrastructure bill. Present this to customers as **Included Platform Usage** / **Fair Usage Allowance**.

### Storage add-ons

Support configurable managed-storage tiers, initially:

- Up to 100 GB total: **R199 / month**
- Up to 250 GB total: **R349 / month**
- Up to 500 GB total: **R599 / month**
- Up to 1 TB total: **R999 / month**
- Above 1 TB: custom / enterprise

Do not hard-code these prices into calculation logic. Seed them as current commercial defaults.

### Bandwidth / data-transfer add-ons

Initial configurable overage packs:

- First 100 GB / month: included
- Additional 100 GB: **R149 / month**
- Additional 250 GB: **R299 / month**
- Additional 500 GB: **R499 / month**
- Additional 1 TB: **R799 / month**
- Very high usage: enterprise/custom

Meter usage continuously.

Usage warning levels:
- 70% informational
- 85% warning
- 95% urgent
- 100% allowance reached / overage

Do not silently hard-stop safety-critical gate/return workflows at quota.
Keep critical fleet operations working, record overage, alert administrators, and apply billing/upgrade policy.

### OCR / WhatsApp fair use

Do NOT implement "unlimited OCR" or "unlimited WhatsApp".

Create configurable monthly allowances and metering for:
- OCR pages/documents processed
- WhatsApp outbound notifications/messages

Exact public allowances may be changed once real provider economics are confirmed.

### Usage visibility

Provide a customer-facing Usage/Billing screen showing at least:
- active vehicles
- included/billable users
- active storage usage
- data transfer used this month
- OCR usage
- WhatsApp usage
- managed archive usage
- current plan
- overage state
- projected additional charges where safe/accurate

Provide platform-admin visibility across tenants.

Audit commercial configuration changes.


## 2. Retention, backups and customer-owned archives

Standard GenBridge active-data retention target:
- Up to 18 months for standard operational data, subject to final legal/POPIA retention rules by data category.

Build a provider-neutral backup/export architecture with:
- Tenant-only export package
- Manifest
- SHA-256 integrity hashes
- Encryption
- Backup job status
- Transfer verification
- Restore-verification metadata
- Audit trail

Support customer-owned archive destinations through safe interfaces such as:
- Customer-side backup agent with outbound-only connection
- SFTP
- S3-compatible object storage

Do NOT expose a raw multi-tenant database dump.

Also support optional GenBridge-managed archive storage as a paid add-on.

Retention/deletion must respect:
- legal hold / investigation hold
- failed or unverified backup
- customer archive status
- configured data-category policy

Operational DR backups must have their own bounded lifecycle and must not become an undeclared indefinite retention mechanism.

## 3. Inspections / walk-around workflow

Businesses must be able to configure:
- Which checks are required
- Which roles may perform each check
- Departure vs return checklists
- Tyre check frequency by time, mileage or movement cadence where supported
- General vehicle check frequency
- Required evidence rules
- Escalation/blocking behaviour

Routine departure/return flow target:
- under 5 minutes

Design the mobile/tablet experience for minimal typing:
1. identify/select vehicle
2. front
3. left side
4. rear
5. right side
6. cabin
7. submit

Default interaction:
- OK
- Problem

Only require photo/video/description when:
- a problem is reported
- policy specifically requires evidence
- high-risk/random-audit policy requires it

Avoid mandatory routine video capture by default.

## 4. Expiring documents

Default warning window:
- 30 days before expiry

Support configurable reminder cadence such as:
- 30 days
- 14 days
- 7 days
- 1 day
- expired

Channels:
- in-app
- WhatsApp when enabled
- optional email where existing infrastructure supports it

Use the existing document/compliance engine rather than building a parallel expiry system.

## 5. Driving Risk

Do not label a driver as legally "negligent" automatically.

Use:
- Driving Risk
- Potential unsafe-driving event
- Review Required
- Serious Attention

Provider-neutral events may include, where the selected tracker exposes them:
- speeding
- harsh braking
- harsh acceleration
- harsh cornering
- excessive idling
- after-hours driving
- unauthorised movement
- unexpected stop
- repeated high-risk events

Never fabricate an unsupported telematics measurement.

Risk findings must have provenance:
- provider
- event/reference
- timestamp
- thresholds/rules used
- review status

## 6. Stop / ignition notifications

Support configurable rules such as:
- ignition off
- vehicle stopped
- stopped longer than X minutes
- unexpected stop
- stopped outside approved location
- stopped during active delivery
- engine off during active dispatch

Do not fire noisy alerts on a single speed=0 GPS sample.

Use a configurable dwell threshold (for example 2–5 minutes) and provider event data when available.

## 7. Three role-oriented dashboard experiences

These are three home experiences within the same SaaS, not three separate products.

### Security / Driver / Delivery Capture
Focus:
- vehicles due out/in
- assigned movements
- quick walk-around
- delivery note capture
- document capture
- today's tasks
- clear/block/escalate
- minimal typing
- touch-first

### Office / Operations
For dispatch, accounts, fleet staff, compliance and operations.
Focus:
- approvals
- availability
- documents
- deliveries
- service/fuel
- expiries
- exceptions
- investigations
- usage/admin actions appropriate to permission

### Owner / Executive Command Centre
Focus:
- live fleet status
- map
- overdue/out/available
- risk/compliance
- driver risk
- tracker health
- major exceptions
- investigations
- reports
- storage/usage where appropriate

Server-side RBAC remains authoritative.

## 8. Fleet map

Build a customer-facing Fleet Map using a provider-neutral map abstraction where practical.

Map data should come from normalized tracker state:
- current/latest position
- driver
- registration
- speed if available
- ignition if available
- last update
- movement status
- stop duration
- tracker health

Do not store every raw GPS ping forever merely to draw the map.

GenBridge should retain normalized latest state, relevant trip/governance events, exceptions and bounded history appropriate to the retention policy.

## 9. Notifications

In-app notifications remain first-class.

Add WhatsApp as an optional configured channel.

Every alert type should have channel preferences.

High-value WhatsApp events include:
- document expiring
- vehicle overdue
- approval required
- serious tracker/gate discrepancy
- tracker unavailable
- serious driving-risk event
- vehicle defect/block
- investigation escalation
- unexpected stop when configured

Respect opt-in/template/provider rules.

Do not expose "unlimited" WhatsApp or OCR internally. Meter both.

## 10. Documents / OCR

Preserve and extend the existing Document Centre / Document Intelligence architecture.

OCR-extracted values remain derived data until human confirmation where the value changes authoritative fleet/compliance records.

Continue supporting:
- licences
- PDP
- vehicle documents
- roadworthy/compliance
- delivery notes
- service invoices
- fuel receipts
- generic/unknown documents

The original uploaded document remains authoritative evidence.

## 11. Storage, bandwidth and media discipline

Default:
- structured data for routine inspections
- media only when it adds governance evidence
- routine video is NOT mandatory
- exception/damage/cargo/policy evidence may require media

Compress and resize oversized images before long-term storage where technically safe.

For routine inspection evidence:
- prefer compressed still images
- require video only for exceptions/incidents or explicit customer policy
- enforce configurable per-file size limits
- enforce configurable video duration limits
- prevent unbounded upload abuse
- meter upload/download transfer against tenant usage

Do not let one tenant abuse shared infrastructure through:
- extremely large videos
- excessive repeated downloads
- unbounded OCR
- unbounded WhatsApp
- automated bulk media transfer outside plan limits

At quota thresholds, alert and meter rather than breaking safety-critical operations.

Provide quota/usage visibility before customers reach limits.

## 12. Mobile applications

Pilot V1 must include mobile application experiences for **Owners** and **Staff**.

Use the existing React / Vite / Capacitor mobile architecture unless there is a strong technical reason to change it.

Prefer one maintainable mobile codebase with role-aware experiences over duplicated apps, unless separate binaries are genuinely required.

### Owner mobile experience

The Owner / Executive mobile experience should provide:
- executive overview
- live fleet map
- vehicles out / overdue / available
- serious alerts
- compliance expiry warnings
- tracker health
- Driving Risk summary
- major exceptions
- investigations
- approvals where the owner's role permits them
- notifications
- high-level usage/storage visibility where appropriate

It must feel like a concise mobile command centre, not a shrunk desktop dashboard.

### Staff mobile experience

Staff mobile must adapt to the logged-in role.

Relevant staff experiences include:
- Security / gate officer
- Driver
- Dispatch / logistics
- Delivery capture
- Fleet / GPS staff
- Compliance/admin staff where appropriate

The Security / Driver / Delivery flow must be touch-first and optimised for speed.

Routine departure/return inspection target:
- **under 5 minutes**

The app should allow:
- vehicle selection / assignment
- driver verification
- quick walk-around
- OK / Problem workflow
- photo evidence only when required
- short exception video where policy permits
- delivery-note capture
- document/OCR capture
- odometer/fuel entry
- clear / block / escalate
- departure
- return
- notifications
- degraded tracker state awareness

Do not invent offline capability.
If the application is online-only in V1, state that clearly in UI/docs where relevant.

Production biometric functionality remains fail-closed unless explicitly approved and configured.

### App UX

Owner and Staff mobile experiences must use the same approved GenBridge design system:
- petrol-teal brand
- charcoal/slate chrome
- neutral surfaces
- semantic status colours
- touch-friendly controls
- clear hierarchy
- no raw developer terminology

Test core mobile workflows at phone and tablet sizes and through Android build verification.

## 13. Cloud architecture

Do NOT migrate the Pilot V1 to AWS/Azure merely for theoretical cost savings.

Keep the application portable:
- Docker
- PostgreSQL
- provider-neutral object storage
- provider-neutral tracker adapters
- provider-neutral document intelligence
- provider-neutral notification interfaces where practical

Current early-customer architecture may remain Render + Supabase PostgreSQL + R2 until real usage justifies migration.

Do not hard-couple new features to Render/Supabase-specific APIs if a portable abstraction is reasonable.

## 14. Release rule

After all local V1 engineering changes:
- focused tests
- complete authoritative release gate
- two consecutive complete passing gates on the same commit

Do not push.
Do not deploy.
Wait for Mohammed's review.
