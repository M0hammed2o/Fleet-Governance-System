# v0.3 UI integration report (2026-11-01)

Branch `feat/v03-ui-integration` from `master` @ `dcde242` (clean tree at start). Nothing pushed, merged or deployed.
Source: `%USERPROFILE%\Downloads\fleet-governance-handover-v0.3.zip` (HANDOVER.md, DESIGN-SPEC.md, index.html,
css/styles.css, js/app.js, js/api.js, js/icons.js, js/demo-data.js, 20 vehicle renders + 20 thumbnails, 18 portraits + unassigned).

> Note: the ZIP's HANDOVER.md header still reads "review build v0.2 — not yet approved". The design was integrated on the
> client's explicit statement that v0.3 is final and approved.

## 1. Approach

The prototype is ~900 lines of string-templated vanilla JS plus one stylesheet. Rewriting it by hand in JSX would have
risked visual drift from an approved design, so the **actual source** was ported:

| Prototype file | Integrated as |
|---|---|
| `js/app.js` (screens, state, interactions) | `src/components/fleet-ui/fleet-engine.ts` — same markup/classes/interactions, typed, mounted by a React client component, event listeners scoped and removed on unmount |
| `js/api.js` (`FleetAPI`, demo switch) | `src/components/fleet-ui/fleet-ui-view.tsx` → `/api/fleet-governance/overview` and `/performance` |
| `js/demo-data.js` (fictional data) | **removed**; replaced by `src/lib/repositories/fleet-overview-repository.ts`, the mapping layer HANDOVER §2.4 describes (tenant's real records → the §3 data contract) |
| `css/styles.css` | `src/components/fleet-ui/fleet-ui.css` — tokens and component styles unchanged; bare-element rules scoped to `.fg-root`; additions marked "integration" |
| `js/icons.js` | `src/components/fleet-ui/icons.ts` (paths unchanged) |
| `assets/vehicles/manifest.js` | `src/components/fleet-ui/vehicle-render-anchors.ts` (values unchanged) |
| `assets/vehicles/*.webp`, `thumbs/` | `public/fleet-ui/vehicles/` (byte copies) |
| `assets/drivers/unassigned.svg` | `public/fleet-ui/drivers/unassigned.svg` |
| `assets/drivers/D01–D18.svg` | `prisma/demo-assets/driver-portraits/` — used **only** by the fictional demo seed, rasterised to PNG and attached as the demo drivers' uploaded photos (never shown for real tenants) |
| `header()` | `src/components/app-header.tsx`, the app-wide header on every signed-in page (replaces the old 214px sidebar) |

## 2. What was integrated

* **Header/navigation**: brand "Fleet Governance by GenBridge", pill nav (Dashboard, Vehicles, Dispatch, Gate Security,
  Inspections, Audit Trail), **More** menu with every other permitted module (grouped as before), global search
  (→ Vehicles search), organisation chip, notifications, account menu (change password, sign out). Items are filtered
  server-side by `hasPermission`, as before. v0.3 breakpoints: secondary pills icon-only ≤1600px, nav wraps ≤1240px.
* **Dashboard Overview** (`/dashboard`): KPI cards, vehicle rail, vehicle stage with photoreal render, numbered
  governance hotspots + popovers, Cab/Full/Trailer focus, floating chips, trip panel, checkpoints, driver card with
  photo, load/roadworthiness card, exceptions list, on-time chart with range menu + tooltips, gate activity feed.
* **Vehicles** (`/admin/vehicles`): KPI filter buttons, nine-category type chips with counts, search, status filters,
  sort menu, grid/table toggle, pagination (8/page), vehicle drawer (Overview / Compliance / Trip), driver profile
  drawer, CSV export of the filtered list.
* **Nine categories** via a new nullable `Vehicle.bodyType` (migration `20261101120000_vehicle_body_type`, additive);
  editable on the vehicle page. When unset, it is derived only from categories that imply a body shape; otherwise the
  UI shows "Body type not set" instead of guessing a silhouette. Render colour = closest available render to the
  vehicle's recorded colour. An uploaded vehicle photo (existing `imageMediaAssetId`) replaces the render.
* **Driver photos**: the driver's uploaded portrait via signed URL; initials when none; `unassigned.svg` when no driver.
* **Design system extended app-wide** (Priority 6, lightweight): the existing theme tokens (`--gb-brand`, `--gb-accent`,
  canvas, font) now point at the v0.3 palette (orange/white/light grey/black, Inter, accent text `#B83A00` for AA), so
  Dispatch, Gate, Inspections, Admin etc. adopt the colours without rewriting those pages.

## 3. Deliberate differences from the prototype (data honesty)

| Prototype | Integrated | Why |
|---|---|---|
| KPI deltas (↑2.5% …) | removed | no historical baseline is stored |
| Speed, fuel, driving hours, safety score, rating | speed only from a fresh non-synthetic tracker event; fuel only if recorded; others not shown | no tracker/HOS data configured; brief: never present telemetry as live without an integration |
| Axle-load bars / tyre pressures | "Load & roadworthiness" card (rated payload, cargo, licence disc, roadworthy, insurance, service) + "needs a weighbridge/TPMS integration" note | no weighbridge/TPMS data |
| Checkpoints "Toll plaza / Weighbridge / Rest stop" | Approved → Gate out → On trip → Gate in, with real timestamps | invented checkpoints removed |
| Trip progress | share of the **planned** window elapsed, labelled as such | no GPS position |
| "Acknowledge" exception | "Review" → the real gate event / exceptions page | exceptions are resolved in the existing supervised flow, not by a one-click ack |
| Call/message toasts | `tel:` link when a phone is recorded; message removed | no messaging integration |
| Site switcher | static organisation chip | sites are not a tenant switch in this app |
| Status labels Loading / Delayed | "Preparing" (submitted/approved, not yet out) / "Overdue" (past expected return + tolerance) | match what the data means |
| "Demo data" tag | "Demonstration tenant" tag, shown only when the tenant is flagged `demoWorkspace` | real tenants are never tagged as demo |

## 4. Other changes (functional)

* Dispatch form now captures approved cargo, seal/container reference, planned departure and expected return.
* `/audit` Audit Trail (search, record type, dates, paging; `auditLog:VIEW`) and `/api/audit/export` CSV (`auditLog:EXPORT`, audited).
* Gate page: return-leg check-in for trips already under way; direction defaults to Exit for approved trips, Entry for returns.
* Previous management dashboard kept unchanged at `/dashboard/operations` (also rendered at `/dashboard` for roles without fleet access); old vehicle list + add form at `/admin/vehicles/register`.
* Fixes: two tenant-isolation defects and the trip-lifecycle defect (see FLEET_GOVERNANCE_AUDIT.md §4).
* Branding: title/OpenGraph "Fleet Governance by GenBridge", GenBridge icon replaces the stock Next.js favicon, stock template SVGs removed, login/register headings.
* Fictional demo tenant seed (`npm run fleet-demo:reset`), `scripts/start-demo.ps1`.

## 5. Lovable references

`git grep -i lovable` over all tracked files: **none**. `package.json`, lockfile and `node_modules`: **none**. The v0.3 ZIP: **none**.
No Lovable SDK, tagger, script, link or asset exists, so there was nothing to remove and no licence notice to preserve.
The only third-party request the prototype made (Google Fonts CSS) is replaced by `next/font`, which self-hosts Inter at build time.

## 6. Verification (all on this laptop, local Docker Postgres, 2026-11-01)

| Check | Result |
|---|---|
| `npm run build` (includes full TypeScript check) | **passed** (exit 0, 171 pages) after fixing 7+4 type errors found by it |
| ESLint on all new/changed files | **passed** after 1 fix |
| Migration applied; `prisma migrate diff` DB vs schema | applied; **empty diff** |
| New tests: vehicle cross-tenant refs (4), invoice cross-tenant read (1), trip lifecycle (3) + 2 existing lifecycle assertions | **passed** |
| End-to-end workflow script (real routes, real sessions per role, real DB): overview data, dispatch create+submit, dispatcher cannot approve, manager approves, gate EXIT with identity + 7 inspection items + clear + complete, trip IN_PROGRESS, dashboard shows on-route + gate-out checkpoint + feed, gate ENTRY, trip COMPLETED, audit page lists the trip, auditor CSV export, admin export denied (403), gate officer redirected from audit, analytics 200, foreign vehicle 404, foreign invoices 403 | **40/40 passed** (twice; on the final build after reset) |
| Real-browser QA (Chromium, Playwright) at 1440×900, 1024×1366, 390×844: renders, demo tag, uploaded photos, hotspot popover, focus, rail selection, chart range, More menu, type filter, search, table, drawer, compliance tab, CSV download, no horizontal overflow on Dashboard/Vehicles/Dispatch/Audit/Drivers/Operations, no console errors, no failed images, gate search | **52/52 passed** |
| Visual comparison with `previews/dashboard-desktop.png` | layout/components match; differences are §3 only (screenshots in `docs/screenshots/v03-integration/`) |
| Related regression suites (reconciliation, billing isolation, tenant isolation ×3, movements, dispatch, vehicle uniqueness) | see §7 |

**Not run:** the full Vitest suite (≈1,300 tests) and the Playwright e2e suite. The machine's memory commit charge was
at its limit for much of the session (other VS Code/Claude/Docker processes); single test files took minutes and many
unrelated tests timed out at 5–30 s. The three updated e2e specs (`navigation`, `phase18a-demo-workflow`,
`customer-onboarding-journey`) were edited for the new header/routes but **not executed**.

## 7. Regression suites

Run one file at a time (`--maxWorkers=1`) against the test database after all changes:

| Suite | Result |
|---|---|
| `reconciliation-repository` | 24/24 passed |
| `billing-tenant-isolation` | 5/5 passed |
| `phase2-tenant-isolation` | 4/4 passed |
| `tenant-isolation` | 4/4 passed |
| `movement-repository` | 15/15 passed |
| `dispatch-enhancements` | 11/11 passed |
| `gate-event-tenant-isolation` | 2/2 passed |
| `vehicle-uniqueness` | 5/5 passed |
| `invoice-repository` | 16/16 passed |
| `vehicle-cross-tenant-references` (new) | 4/4 passed |
| `gate-event-repository` | 35/37 in the full-file run; the 2 failures were `timeout exceeded when trying to connect` (DB connection, not assertions) and both passed on re-run with `DATABASE_CONNECTION_TIMEOUT_MS=20000`. Not yet green in a single uninterrupted run. |

Earlier in the session, while memory was exhausted, the reconciliation and gate suites showed many 5–30 s timeouts;
the same suites pass when the machine has headroom, so those were environmental.

---

## 8. Second pass (2026-11-01, later): demo environment, Fleet Map, twelve-month dashboard

### Added
* **Simulated demo tenant** "GenBridge Logistics & Field Services — Demo": 45 vehicles in the requested mix, 58 people, 12 months / 5 424 trips with gate events, checklists, exceptions, reconciliations, documents, positions and audit history. Deterministic, tenant-scoped, integrity-checked. Details, accounts and definitions: **docs/DEMO_DATA.md**.
* **Fleet Map** (`/admin/fleet-map`, new "Fleet Map" pill; `telematics:VIEW`): Leaflet + OpenStreetMap tiles (attribution shown, greyscaled to the v0.3 palette), category markers, filters (trucks / sales / company / available / active trips / maintenance), vehicle details panel (driver photo, last position + time, origin → destination, due back), active-trip track, trip history by vehicle and date (km from reconciliations), playback with play/pause, scrubber and speed, **Simulation mode** banner whenever any position is synthetic, and an **offline basemap** (reference towns + illustrative corridors; automatic if tiles fail). Routes are labelled "illustrative" — straight segments between towns, not road-snapped. Replaces the earlier Phase 7 map page (which labelled any fresh point "Live").
* **Twelve-month performance** on the dashboard: km per month, utilisation & workshop downtime per month, fleet mix (30 days), Fleet review (maintenance due, overdue inspections, expiring documents, highest utilisation), monthly management report CSV, and (demo tenants only) a scenario launcher for A–D.
* APIs: `/api/fleet-map/state|history|track`, `/api/fleet-governance/trends` (all tenant-scoped; history range limited to 400 days).

### Fixed (found while testing)
* **CSP blocked all map tiles** (`img-src 'self'`): the Phase 7 map could never have shown tiles. `img-src` now also allows `https://tile.openstreetmap.org` (images only).
* **Start script failed on this laptop**: a zero-byte `C:\Windows\System32\docker` file shadows `docker.exe` in Windows PowerShell, so the script reported "Docker is not running". The script now resolves `docker.exe` explicitly. The stray file itself was left untouched (system folder).
* Moved-file path in `tests/phase18a-guard-and-ui.test.ts` (the management dashboard's rating UI now lives at `src/app/dashboard/operations/page.tsx`); assertions unchanged.

### Verification (this laptop, local Docker Postgres)
| Check | Result |
|---|---|
| **Full Vitest suite**, single worker, one uninterrupted run (before the map/trends code) | **1 321 / 1 322 passed** (140 files, 38.6 min). The 1 failure was the moved-file path above; after the fix that file passes 3/3. |
| New tests: map/trends tenant isolation | 3/3 passed |
| `npm run build` (full TypeScript check) on the final code | passed (175 pages) |
| ESLint on new files | 0 errors (2 `<img>` warnings for signed-URL/static images, deliberate) |
| Demo seed + database integrity checks | passed (no overlaps, odometer/fuel/timestamp rules, full checklists, no self-approval) |
| Independent SQL cross-check | trend totals and vehicle odometers reconcile with the trips/reconciliations; 0 expired-licence drivers or expired-roadworthy vehicles on trips; every workshop lockout has an open workshop trip |
| GenBridge end-to-end script (real routes/sessions/DB): dashboard, trends, CSV, map state, Scenarios A/B/C, history, playback track, vehicle + driver records, dispatch → submit → approve (accountant/executive denied) → gate EXIT with 8-item inspection → IN_PROGRESS → dashboard on-route → gate ENTRY → COMPLETED, audit trail (+ simulated label), auditor CSV, analytics, governance CSV, cross-tenant denials, driver role denied the map | **42/42 passed** |
| Browser QA (Chromium) at 1440 / 1024 / 390 px: dashboard (45-vehicle rail, scenario launcher, 12-month section), map (45 markers, simulation banner, OSM attribution, filters), Scenario A/B/C panels + polylines, history summary, playback advancing, illustrative-path note, offline basemap labels, fleet manager access, driver role redirected; no horizontal overflow; **no console errors** (tile errors included); no failed images; tiles loaded 15/15 | **45/45 passed** |
| `scripts/start-demo.ps1 -SkipBuild -NoBrowser -Port 3100` | ran to completion; login page 200 |

**Not run:** Playwright e2e suite (`npm run e2e`); the earlier small demo tenant was not re-tested.
