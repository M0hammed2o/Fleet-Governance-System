# Demonstration tenant — "GenBridge Logistics & Field Services — Demo"

**Everything in this tenant is simulated.** The company, people, registrations, customers, routes, readings and
history are fictional. The tenant is flagged `demoWorkspace` (the UI shows a "Demonstration tenant" tag), every
seeded audit entry carries `SIMULATED DEMO HISTORY` in its reason, every position is stored with `isSynthetic = true`
(the Fleet Map shows **Simulation mode**), and user emails use the non-deliverable `genbridge-demo.example.test` domain.

## Commands

| Command | What it does |
|---|---|
| `npm run genbridge-demo:reset` | Deletes **only** this tenant (identity-checked) and rebuilds it deterministically, then runs the integrity checks. ~3–5 min on this laptop. |
| `npm run genbridge-demo:verify` | Re-reads the tenant from the database and runs the integrity checks; prints counts. |
| `npm run genbridge-demo:remove` | Deletes this tenant only. |

Safety rails (in `src/lib/fleet-demo/genbridge-demo-dataset.ts` and `prisma/genbridge-demo-seed.ts`):
refuses when `APP_ENV`/`NODE_ENV` is production; refuses any database that is not on localhost or not one of the
two approved local database names; deletes by fixed tenant id + slug + name only; never truncates tables; role
permissions are copied from the local role-template tenant without expansion. Runs are deterministic (fixed-seed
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

## Integrity rules (checked from the database after every seed)

No overlapping trips per vehicle; no driver on two trips at once; no overlapping driver assignments; every completed
trip has exactly one cleared departure and one cleared return; return after departure; positive distance and
odometer never decreasing between consecutive trips; fuel never rises during a trip; full checklist on every completed
gate event; no self-approved trips or self-resolved exceptions; no gate event in the future; no non-synthetic positions;
no trips after a recorded licence/roadworthy expiry (those vehicles are parked).

## Not modelled (reported, not invented)

| Requested | Status |
|---|---|
| Fuel transactions / fuel cost | No fuel-transaction model. Fuel appears only as gate fuel-level readings. |
| Maintenance cost / operating cost trends | No cost fields. Workshop visits are trips + service records (document metadata, no amounts). No cost card is shown. |
| Cargo manifests | No manifest model. Cargo is the trip's approved-cargo text (with a fictional manifest number), delivery/PO references and seal. |
| Customer invoices | The Invoice model is GenBridge's subscription billing to the tenant, not the tenant's invoices to its customers; not seeded. |
| CRM for sales visits | None; sales visits are trips of type SALES_VISIT. |
| Road-snapped routes | No routing engine. Paths are straight segments between towns along the named national route and are labelled "illustrative". |
| Live telematics | None. All positions are simulated and labelled. |
