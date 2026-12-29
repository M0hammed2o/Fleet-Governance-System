# Demonstration tenant — "GenBridge Logistics & Field Services — Demo"

**Everything in this tenant is simulated.** The company, people, registrations, customers, routes, readings and
history are fictional. The tenant is flagged `demoWorkspace` (the UI shows a "Demonstration tenant" tag), every
seeded audit entry carries `SIMULATED DEMO HISTORY` in its reason, every position is stored with `isSynthetic = true`
(the Fleet Map shows **Simulation mode**), and user emails use the non-deliverable `genbridge-demo.example.test` domain.

## Commands

**Use `npm run client-demo:reset` (30 December 2026 onwards).** It rebuilds both demo tenants, adds inspection photos,
document files, investigation cases and risk indicators, and stores files through the configured storage provider. The
separate commands below still rebuild one tenant without those extras. Hosted use: `docs/RENDER_HANDOVER_2026-12-30.md`.

| Command | What it does |
|---|---|
| `npm run genbridge-demo:reset` | Deletes **only** this tenant (identity-checked) and rebuilds it deterministically, then runs the integrity checks. ~3–5 min on this laptop. |
| `npm run genbridge-demo:verify` | Re-reads the tenant from the database and runs the integrity checks; prints counts. |
| `npm run genbridge-demo:remove` | Deletes this tenant only. |

Safety rails (in `src/lib/fleet-demo/genbridge-demo-dataset.ts` and `prisma/genbridge-demo-seed.ts`):
refuses when `APP_ENV`/`NODE_ENV` is production; refuses any database that is not on localhost or not one of the
two approved local database names; deletes by fixed tenant id + slug + name only; never truncates tables; role
permissions come from the canonical role definitions (`tenant-role-definitions.ts`). A hosted database is accepted only when it is named in `HOSTED_DEMO_DATABASE`, marked `staging`, and holds no real customer. Runs are deterministic (fixed-seed
PRNG, stable ids) and anchored to the time you run it, so history ends "now". Re-run it on the morning of a demo.

## Sign-in (company `genbridge-logistics-demo`)

| Email | Role | Password |
|---|---|---|
| `admin@genbridge-demo.example.test` | Company Administrator (full tenant-level access) | `FLEET_DEMO_ADMIN_PASSWORD` in `.env` (generated locally; change it there and re-run the reset) |
| `dispatch1@…`, `dispatch2@…` | Dispatch and Logistics Officer | `DEMO_SEED_PASSWORD` in `.env` |
| `gate.dbn@…`, `gate.dbnheavy@…`, `gate.jhb@…`, `gate.pmb@…` | Gate Security Officer (on duty at Bayhead Main, Bayhead Heavy, City Deep, Willowton) | `DEMO_SEED_PASSWORD` |
| `supervisor1@…`, `supervisor2@…` | Security Supervisor / Approving Manager | `DEMO_SEED_PASSWORD` |
| `fleet@…` | Fleet and GPS Manager | `DEMO_SEED_PASSWORD` |
| `accounts@…` | Accountant / Finance and Compliance Officer | `DEMO_SEED_PASSWORD` |
| `auditor@…` | Internal Investigator / Auditor | `DEMO_SEED_PASSWORD` |
| `executive@…` | Executive Read-Only Viewer | `DEMO_SEED_PASSWORD` |
| `driver.sipho@…`, `driver.thandi@…` | Driver (Mobile) | `DEMO_SEED_PASSWORD` |

Passwords are never printed by the seed and never stored in source.

## What is generated (verified counts from `genbridge-demo:verify`, run 2026-11-01)

Counts vary by a few trips between runs because history is anchored to the time of day you run the reset; the structure, fleet and rules do not change.

| Item | Count / detail |
|---|---|
| Sites / gates | 3 sites (Durban Bayhead, Johannesburg City Deep, Pietermaritzburg Willowton), 4 gates |
| Vehicles | 45: 8 articulated, 5 box trucks, 3 tankers, 5 single-cab bakkies, 5 double cabs, 4 panel vans, 3 minibuses, 6 sedans (sales), 6 SUVs; SA-format registrations (ND/NP/GP), all fictional |
| People | 58: 45 drivers (18 with illustrated portraits as their uploaded photo, others initials) + 13 staff accounts; 2 drivers also have the Driver (Mobile) login |
| Driver assignments | 42 permanent, 3 pool vehicles driven by 3 relief drivers; 4 effective-dated driver changes; 1 vehicle unassigned after its driver's licence expired |
| Trips (12 months) | 5 424: 5 359 completed, plus current state (in progress, approved, submitted, at gate, held at return, workshop) and 58 cancelled after a failed pre-trip inspection |
| Trip types | delivery 1 795 · service call-outs 1 088 · sales visits 896 · company/staff travel 713 · Durban↔Johannesburg transfers 700 · workshop 183 · collection 50 |
| Gate events / checklist results | 10 782 / 86 251 (8 items per event: licence, registration, body, lights, tyres, odometer, fuel, seal) |
| Exceptions | 146 (failed inspection items), 1 open (vehicle held at return for supervisor review), the rest resolved by a different supervisor |
| Reconciliations | one per completed trip, with odometer/fuel deltas; condition discrepancies linked to their exception |
| Compliance documents | 380: licence disc, roadworthy, insurance per vehicle; licence (+PrDP) per driver; 181 service records |
| Simulated positions | 25 098: tracks for trips in the last 45 days + one parked ping per idle vehicle |
| Audit entries | 86 610, using the app's own action names (movement.created/submitted/approved/started/completed, gateEvent.*, reconciliation.built) |

### Demonstration scenarios (in progress at seed time)

| Scenario | Vehicle | What it shows |
|---|---|---|
| A — logistics | GLF-001 Volvo FH 440 articulated | Durban → Johannesburg transfer (cargo manifest text, seal, cleared gate-out, track on the N3 corridor, history of completed legs with arrivals) |
| B — sales | GLF-034 sedan | client-visit day around Durban (Westville, Pinetown, Umhlanga, Ballito); months of daily sales-visit history with km |
| C — service | GLF-022 double-cab bakkie | service call-out from Pietermaritzburg; driver assignment, inspections, workshop history |
| D — manager review | whole fleet | dashboard "Twelve-month performance" + "Fleet review": maintenance due, overdue inspections, expiring documents, highest utilisation |
| Live walk-through | GLF-023 double cab, GLF-035 sedan (kept idle at Durban) | create → approve → gate out → gate in during the meeting |

## How the numbers are defined

All dashboard and report figures are computed from the stored records (`src/lib/repositories/fleet-overview-repository.ts`,
`fleet-trends-repository.ts`):

* **Completed trips / km per month** — completed trips by month of their return gate event; km = Σ reconciliation
  `kmTravelled` (return − departure odometer readings recorded at the gate).
* **Utilisation** — vehicle-days with ≥1 cleared departure ÷ (fleet size × weekdays in the month). Current month = month to date.
* **Workshop downtime** — gate-out to gate-in time of completed MAINTENANCE trips (plus vehicles currently in workshop lockout).
* **Inspection compliance / overdue** — every departure and return has a full 8-item checklist; a vehicle is "overdue" with no completed gate inspection in 14 days.
* **Compliance score** — per vehicle, average of its checks (passed = 1, attention/not recorded = ½, failed = 0).
* **Monthly management report** — `GET /api/fleet-governance/trends?format=csv` (same numbers as the dashboard, with these definitions appended).

## Fuel overview — Estimated / Simulated (dashboard, this tenant only)

`GET /api/fleet-governance/fuel` (`src/lib/repositories/fleet-fuel-estimate-repository.ts`, assumptions in
`src/lib/fleet-demo/demo-fuel-assumptions.ts`). Produced only for this demonstration tenant; nothing is stored.

* **Estimated litres** per completed trip = (departure − return fuel-gauge % recorded at the gates) × tank capacity; by month of the return gate event.
* **Expected** = the vehicle's rated L/100 km. A vehicle is flagged when its 30-day estimate is more than 15 % above expected (≥ 200 km).
* **Simulated rands** = estimated litres × fictional monthly South African pump prices (diesel ≈ R20–21.50, petrol ≈ R21–22 per litre). Not official prices, not actual spending.
* **High-consumption example**: a separate demo assumption raises GLF-001's estimate by 27 % for the last 45 days (labelled on screen). The recorded trips and gate readings are unchanged.
* **Current month**: a month with no completed (returned) trips yet shows "No completed trips this month yet" instead of zeros.
* **Who sees rands**: roles holding `invoice:VIEW` — Company Administrator, Accountant / Finance, Internal Investigator / Auditor, Executive Read-Only Viewer. Other roles with `vehicle:VIEW` (dispatch, gate, supervisor, fleet manager) get litres and consumption only; the rand fields are removed by the server, not hidden in the browser.

## Licence and PrDP examples

| Record | State |
|---|---|
| GLF-D001 Sipho Ndlovu (drives GLF-001) | code EC, PrDP expires in 16 days |
| GLF-D013 Ruan Pretorius | PrDP expired 48 days ago (status EXPIRED); has not driven since April |
| GLF-D004 Thandi Mokoena | PrDP expires in 18 days |
| GLF-D024 Nhlanhla Cele | driver's licence expired 9 days ago; vehicle unassigned |
| GLF-D008 Nomvula Khumalo | driver's licence expires in 21 days |
| Articulated-truck drivers and relief drivers | code EC (box/tanker drivers C1 or EC; light vehicles B) |
| GLF-022 Ford Ranger double cab | licence disc expires in 10 days |
| GLF-009, GLF-027 | licence discs expire in 12 and 25 days |
| GLF-041 SUV (parked) | roadworthy expired 6 days ago, licence disc expired 3 days ago; no trips since it was parked |

Days are relative to the time of the last reset. The 2026-11-02 changes were applied in place to the existing tenant
(14 rows, tenant-guarded; originals saved for rollback). The seed contains the same changes. Rehearsed 2026-11-02 on
an isolated copy of the database (separate container, port 55495): `start-demo.ps1 -ResetDemo` completed in 332 s,
integrity checks all passed, and the licence/PrDP states, fuel examples and Fleet Map scenarios above were reproduced.

## Integrity rules (checked from the database after every seed)

No overlapping trips per vehicle; no driver on two trips at once; no overlapping driver assignments; every completed
trip has exactly one cleared departure and one cleared return; return after departure; positive distance and
odometer never decreasing between consecutive trips; fuel never rises during a trip; full checklist on every completed
gate event; no self-approved trips or self-resolved exceptions; no gate event in the future; no non-synthetic positions;
no trips after a recorded licence/roadworthy expiry (those vehicles are parked); no trip departing after the
vehicle's licence-disc or roadworthy expiry, or after the driver's licence or PrDP expiry (both checks added 2026-11-02).

## Not modelled (reported, not invented)

| Requested | Status |
|---|---|
| Fuel transactions / fuel cost | No fuel-transaction model. The dashboard **Fuel overview** is an *estimate* (see below), not purchases. |
| Maintenance cost / operating cost trends | No cost fields. Workshop visits are trips + service records (document metadata, no amounts). No cost card is shown. |
| Cargo manifests | No manifest model. Cargo is the trip's approved-cargo text (with a fictional manifest number), delivery/PO references and seal. |
| Customer invoices | The Invoice model is GenBridge's subscription billing to the tenant, not the tenant's invoices to its customers; not seeded. |
| CRM for sales visits | None; sales visits are trips of type SALES_VISIT. |
| Road-snapped routes | No routing engine. Paths are straight segments between towns along the named national route and are labelled "illustrative". |
| Live telematics | None. All positions are simulated and labelled. |
