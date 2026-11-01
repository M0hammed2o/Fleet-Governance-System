# Fleet Governance — System Audit (2026-11-01)

Audit of the existing application before and during the v0.3 UI integration, on branch
`feat/v03-ui-integration` (from `master` @ `dcde242`, clean tree). Evidence is code inspection
(file:line), database queries against the local dev database, and test runs in this session.
"Working" means the UI reaches a permission-checked, tenant-scoped API that persists through
Prisma — not merely that a page exists.

## 1. Architecture

| Area | Finding |
|---|---|
| Framework | Next.js 16.3 App Router, React 19.2, TypeScript (strict). `src/proxy.ts` (Next 16's renamed middleware) does origin/CORS/request-id only — **not** auth. |
| Backend | Route handlers in `src/app/api/**` (266 routes) → repositories in `src/lib/repositories/*` (`server-only`). No server actions. |
| Database | PostgreSQL 16 (Docker, `localhost:55490`), Prisma 7.9 with `@prisma/adapter-pg`. 101 models; 52 migrations (51 pre-existing + 1 added here), all applied; `prisma migrate diff` against the schema is empty. |
| Auth | DB-backed sessions: random token in httpOnly `gfg_session` cookie, HMAC hash stored, 12 h lifetime, revocable (`src/lib/auth/session.ts`). bcrypt cost 12. Login throttling (8/account, 30/IP per 15 min), no hard lockout. Forced password change enforced in `api-guard.ts`. |
| RBAC | resource:action permissions; `hasPermission` checks user REVOKE → user GRANT → role → delegation (`src/lib/auth/authorize.ts`). 11 customer roles (`tenant-role-definitions.ts`) + Platform Administrator / Support Analyst. Every API route starts with `requireApiPermission`. |
| Tenant isolation | Tenant id comes from the session; repositories use `tenantWhere()`. Two defects found and fixed (see §4). |
| Storage | Local disk / S3 / R2 providers; private media served only via short-lived signed URLs, each mint audited. |
| Tests | Vitest (≈1,300 tests, real Postgres test DB `gate_fleet_governance_test`), Playwright e2e (`e2e/`). |
| Deployment | `docker-compose.yml` (Postgres only), Dockerfile + pilot container scripts, readiness scripts. Nothing deployed from this session. |

## 2. Module status

| # | Module | Status | Evidence |
|---|---|---|---|
| 1 | Dashboard Overview | **Working** (now v0.3) | Previous management dashboard (`src/app/dashboard/operations/page.tsx`, unchanged, moved) uses `getManagementDashboard` with tenant-scoped counts. New v0.3 Fleet Overview at `/dashboard` reads `/api/fleet-governance/overview`. |
| 2 | Vehicles and Drivers | **Working, with gaps** | CRUD via `/api/vehicles`, `/api/drivers`, `/api/assignments` (permission-checked). Create forms capture only registration/fleet number and name/employee number; full editing on detail pages. Driver portrait and vehicle photo upload work (`private-profile-upload.tsx` → `/api/media/upload`, ownership checked). **Gap fixed:** no body-type field for the 9 v0.3 categories; edit form omitted `TRUCK_DUAL_REAR_WHEEL`. |
| 3 | Dispatch and Trip Management | **Working, with gaps** | `POST /api/movements` → `createMovement` (tenant ownership checks, audit). Submit/approve/reject/cancel with self-approval guard. **Gaps fixed:** web form never captured planned departure/return, cargo or seal. **Defect fixed:** trip lifecycle wiring (below). |
| 4 | Gate Security | **Was partially broken → fixed** | Start/identity/inspection/clear/deny/complete flow is complete and audited; facial verification fails closed. **Defect:** `clearGateEvent` started a trip only on an ENTRY leg and `completeGateEvent` completed it only on EXIT, while `startGateEvent` refused any non-APPROVED trip. With the documented EXIT-out/ENTRY-back shape (e2e journey, pilot data, dashboard) the trip stayed APPROVED while away, flipped to IN_PROGRESS on return, and never reached COMPLETED; with ENTRY-first the return leg could not start. Fixed direction-agnostically (§4). Liveness defaults to `NOT_REQUIRED` when the client omits it (open item). |
| 5 | Vehicle Inspections | **Working** | Inspections are `GateEventInspectionItem` rows on gate events with optional evidence (`recordInspectionResult`, `gate-event-repository.ts`); templates per category, cadence and direction rules. Gaps: result upsert and its audit write are not in one transaction; re-recording overwrites (history only in audit log). |
| 6 | Cargo Management | **Partial** | No cargo/seal/manifest model; only `approvedCargoSummary` and `sealOrContainerReference` on the movement, plus LOAD_VERIFICATION inspection items feeding reconciliation. Before this change no UI could set them (dispatch form now can). No dedicated Cargo screen. |
| 7 | Audit Trails | **Writes working; viewer was missing → added** | Single writer `recordAudit`; DB triggers block UPDATE/DELETE on `audit_logs`. Previously only 15 entries on the security dashboard; `auditLog:VIEW/EXPORT` permissions existed but nothing used them. Added `/audit` (search, type/date filters, paging) and `/api/audit/export` CSV (requires `auditLog:EXPORT`, itself audited, formula-injection safe). |
| 8 | Reports and Exporting | **Partial** | Governance analytics PDF + CSV, governance summary CSV/PDF, investigation report PDFs, external-auditor access all real. No movement/gate/inspection CSV export (v0.3 Vehicles screen now exports the filtered vehicle list as CSV client-side). |
| 9 | Invoicing | **Partial, one isolation defect fixed** | Invoice generation, PDFs and recurring job work. Payment provider: none/mock; PayFast adapter never exercised; email provider is a stub. **Fixed:** cross-tenant invoice read. **Open (high):** platform-admin void/reissue/manual-payment/resend look invoices up by the caller's own tenant, so they always 404 for platform admins; the Accountant role (customer) holds `payment:CREATE` and can record a manual "payment" on its own invoice through the platform route. |
| 10 | Client Management | **Working** | Platform tenant list/create/suspend/restore gated by `platformTenant:*` and audited; provisioning; demo self-registration (off in production). Caveat: registration throttling only counts failures. |
| 11 | Administration / Super Admin | **Working** | User admin tenant-scoped; no API lets a customer grant itself permissions; support-access sessions expire after 60 min. Platform admin rests on permission grants (no explicit platform-tenant check). |

## 3. Branding

* No Lovable references anywhere in tracked files, `package.json`, the lockfile or `node_modules`
  (`git grep -i lovable` → none). The v0.3 handover ZIP also contains none.
* Old/stock branding found and fixed: page title "Genbridge Fleet Governance", stock
  create-next-app `favicon.ico` (25,931 bytes) and unused template SVGs in `public/`, sidebar
  wordmark "GENBRIDGE", login/register headings.
* Remaining (data, not UI code): seeded platform tenant name "Gate Fleet Governance — Platform"
  and the invoice supplier trading name in `prisma/seed.ts` (prints on invoice PDFs);
  the `acme-logistics` seed tenant; cookie name `gfg_session` (internal, not visible).

## 4. Defects fixed in this branch

| Severity | Defect | Fix | Test |
|---|---|---|---|
| High (isolation) | `GET /api/platform/billing/customers/[tenantId]/invoices` and the PDF download accepted any tenant id from the URL for any holder of `invoice:VIEW` (held by customer roles). | `requireInvoiceTenantAccess`: cross-tenant reads also need `platformTenant:VIEW` (`invoice-repository.ts`). | `tests/invoice-repository.test.ts` new case — **passed** |
| High (isolation) | Vehicle create/update accepted another tenant's `assignedDriverId`, `tyrePositionConfigId`, `attachedToVehicleId` (global ids; vehicle list would then leak the foreign driver's name). | `assertSameTenantReferences` in `vehicle-repository.ts`; routes return 404. | `tests/vehicle-cross-tenant-references.test.ts` 4/4 — **passed** |
| High (workflow) | Trip lifecycle inverted / never completes (§2 row 4). | First cleared leg starts the trip; an IN_PROGRESS trip may open a return leg in the opposite direction; completing that cleared leg completes the trip. Gate page offers the return check-in and defaults direction. | 3 new + 2 existing lifecycle tests — **passed** |

## 4b. Found in the second pass (2026-11-01, later)

| Severity | Finding | Fix |
|---|---|---|
| Medium | The Content-Security-Policy (`img-src 'self'`) blocked all OpenStreetMap tiles, so the Phase 7 fleet map never showed a basemap; that page also labelled any fresh tracker point "Live", which would have mislabelled synthetic data. | `img-src` also allows `https://tile.openstreetmap.org`; the map page was replaced by the v0.3 Fleet Map with a Simulation-mode indicator. |
| Medium (demo) | `scripts/start-demo.ps1` reported "Docker is not running" on this laptop: a zero-byte `C:\Windows\System32\docker` file shadows `docker.exe` in Windows PowerShell. | Script resolves `docker.exe` explicitly. |

Fleet Map module status: **Working (simulation)** — markers, filters, details, history, playback and offline basemap verified in a browser; positions come only from stored tracker events, and all demo positions are synthetic and labelled.

## 5. Known limitations relevant to a demo

* No live telematics, weighbridge or TPMS integration is configured: speed, axle loads and tyre
  pressures are not available and the UI says so rather than showing invented values.
* Facial verification, OCR and tracker are fail-closed abstractions without provider credentials.
* Test suites run very slowly on this machine (memory commit charge near its limit, many other
  dev servers); several unrelated tests time out at 5–30 s under that load. See
  `docs/UI_INTEGRATION_REPORT.md` for exactly what was and was not run.
