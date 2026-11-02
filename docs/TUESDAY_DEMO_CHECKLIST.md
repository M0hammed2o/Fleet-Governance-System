# Tuesday 3 November 2026 — client demo checklist

Tenant: **GenBridge Logistics & Field Services — Demo** (company `genbridge-logistics-demo`). All data is simulated and the
UI says so ("Demonstration tenant" tag, "Simulation mode" banner on the map). Accounts: docs/DEMO_DATA.md.

## Tuesday morning (laptop, ~15 minutes before)

- [ ] Close other dev servers, editors and unused Docker containers. This laptop has run out of memory before; builds/seeds then crawl.
- [ ] Start Docker Desktop, wait for "Engine running".
- [ ] `powershell -ExecutionPolicy Bypass -File scripts\start-demo.ps1 -ResetDemo`
      Reloads 12 months of simulated history ending *now* (~4–5 min), builds (~3 min), starts the app and opens the browser.
      The seed prints "Integrity checks: all passed" — if it prints problems, stop and investigate.
- [ ] Chrome or Edge, zoom 100 %. Window A: `admin@` (password `FLEET_DEMO_ADMIN_PASSWORD` in `.env`). Window B (private): `gate.dbn@`.
- [ ] Internet: needed for map tiles only. Without it the map switches to the **Offline basemap** (towns + illustrative corridors); everything else works offline.

## Main walkthrough (≈20 min): Dashboard → Fleet Map → Vehicle → Driver → Dispatch → Inspection → Gate → Trip → Audit → Reports

| # | Step | Account | Show / say |
|---|---|---|---|
| 1 | **Dashboard** `/dashboard` | admin@ | KPIs, 45-vehicle rail across nine types, inspection bay hotspots, exceptions, on-time chart, gate feed. Scroll to **Twelve-month performance**: km per month, utilisation & workshop days, fleet mix, Fleet review. Say: 12 months of simulated history; every number is computed from the stored trips, gate inspections and reconciliations. |
| 2 | **Fleet Map** (pill or Scenario A button) | admin@ | Simulation-mode banner, filters (Trucks / Sales / Company / Available / Active trips / Maintenance), select **GLF-001** → driver, last simulated position + time, Durban → Johannesburg trip, track on the N3 corridor. **Replay active trip** → Play, change speed. Say plainly: positions are simulated on illustrative paths, not live GPS or road-snapped routes. |
| 3 | **Vehicle** | admin@ | From the map: **Vehicle record** (documents, assignments, movements, history), or Vehicles screen → drawer → Compliance tab. |
| 4 | **Driver** | admin@ | Click the driver name → profile (licence, PrDP, documents, assignment history). |
| 5 | **Dispatch** `/dispatch` | `dispatch1@` | New trip: site *Durban: Bayhead Depot*, vehicle **GLF-023** (double cab, kept idle for this), its driver, destination, planned departure now, expected return +3 h → open it → **Submit**. |
| 6 | Approve | `supervisor1@` | Open the trip → **Approve** (the dispatcher cannot approve their own request). |
| 7 | **Gate + inspection** `/gate` | `gate.dbn@` (window B) | Search `GLF-023` → pick the APPROVED trip → Gate *Bayhead Main Gate*, direction defaults to **Exit** → Start → open "Dev-only: simulate with the mock provider" → **Run mock verification** (no live facial provider; say so) → **Begin guided vehicle inspection** → record each item (odometer + fuel readings; seal → **N/A**) → **Clear vehicle** → **Complete gate event**. |
| 8 | **Trip status** | admin@ | Dashboard/Vehicles: GLF-023 **On route**, checkpoint "Gate out" with the real time. Optional return: same search → "ON TRIP — RETURN LEG" → Entry → checks → clear → complete → **Completed**. |
| 9 | **Audit Trail** `/audit` | admin@ or `auditor@` | Filter Record type = MovementAuthorisation / GateEvent: each step with who/when. Search "SIMULATED" to show the seeded history is labelled. `auditor@` can **Export CSV** (admin cannot — role permission). |
| 10 | **Reports** | admin@ | Dashboard → **Monthly report (CSV)**; More → Reports → Executive analytics / Governance summary (PDF/CSV). |

## Scenario segments (pick to suit the audience; buttons on the dashboard)

| Scenario | Where | What to show |
|---|---|---|
| **A — Logistics** | Fleet Map → GLF-001 | Approved transfer with cargo manifest text + seal, cleared departure gate, simulated position on the N3, Trip history → an earlier completed Durban→JHB leg → playback to arrival; Audit Trail for that trip reference. |
| **B — Sales rep** | Fleet Map → GLF-034 | Today's client-visit route (Westville, Pinetown, Umhlanga, Ballito); Trip history for the last 14–30 days shows daily visits and total km; dashboard "Highest utilisation". There is no CRM integration — visits are trips. |
| **C — Service team** | Fleet Map → GLF-022 | Pietermaritzburg call-out in progress, assigned driver, inspections; vehicle record → service records (workshop visits) and documents. Costs are not modelled (no cost fields) — say so if asked. |
| **Fuel + licences: Example A — Truck** | Dashboard → **Fuel overview** → *Unusual consumption* → **GLF-001**; then More → Drivers → **Sipho Ndlovu** | GLF-001 (Volvo FH 440 articulated) flagged at ~48 vs 38 L/100 km (+27 %). Say: this is a labelled simulated scenario (demo assumption), the kind of variance that prompts a check for fuel loss, idling or a fault. Sipho holds code **EC**, PrDP **expires in 16 days** (amber "renew" warning on his profile; also under Documents → Expiring soon). |
| **Fuel + licences: Example B — Sales rep** | Fuel overview → *Demonstration examples* → **GLF-034**; driver **Gareth Pillay** | ~1 700 km in 30 days, ~120 L, estimated spend in rands (financial roles only), 7.0 L/100 km; Gareth's code B licence is valid to 2028 (no warning). |
| **Fuel + licences: Example C — Company vehicle** | Dashboard rail → **GLF-022** (Ford Ranger double cab) | Licence disc check **amber: expires 12 Nov** ("Renew before expiry"); inspected today at the gate; vehicle record → Documents shows the VEHICLE LICENCE with its expiry. |
| **Compliance overview** | More → Documents → **Expiring soon** | Expired: Ruan Pretorius' PrDP (stood down, no trips since April), Nhlanhla Cele's licence, GLF-041's roadworthy and licence disc (vehicle parked). Expiring within 30 days: GLF-009 / GLF-022 / GLF-027 discs, GLF-014 roadworthy, GLF-033 insurance, Sipho's and Thandi's PrDPs, Nomvula's licence (12 items in total). Reminder schedule: More → Document rules (30/14/7/1/0 days). |
| **D — Manager review** | Dashboard → Twelve-month performance | Fleet review: maintenance due (incl. 2 vehicles in workshop lockout), overdue inspections (parked vehicles, one with an expired roadworthy, one unassigned after its driver's licence expired), documents expiring, highest-utilisation vehicles; workshop downtime by month. |

## Pre-flight (5 minutes before)

- [ ] admin@ dashboard shows "Demonstration tenant", 45 vehicles, the Twelve-month section and the **Fuel overview (Estimated / Simulated)** with GLF-001 under *Unusual consumption*.
- [ ] Fleet Map shows map tiles (or switch to Offline basemap deliberately) and the Simulation-mode banner.
- [ ] GLF-023 shows **Idle** (if not, it was used in a rehearsal: re-run `npm run genbridge-demo:reset`, ~4 min).

## Answer honestly if asked

- Live GPS / road routing: not connected; the map is in simulation mode with illustrative paths.
- Fuel: the dashboard's Fuel overview is **Estimated / Simulated** — litres from the fuel-gauge readings recorded at the gates × tank size, rands from fictional South African prices. It is not actual fuel purchases; there are no fuel-card or receipt imports yet. Rand figures are shown only to administrator, accountant, auditor and executive roles; operational roles see litres and consumption only.
- Maintenance and operating costs: not modelled in this version.
- Facial recognition: no live provider; the gate uses a labelled dev-only mock in this local environment and fails closed in production.
- Platform billing actions (void/reissue/manual payment) have a known defect (REMAINING_WORK H1) — not part of this demo.
- After the live trip, GLF-023's odometer on its vehicle card does not update from the gate readings (existing behaviour; the trip's reconciliation has the correct km).

## Recovery

| Problem | Fix |
|---|---|
| "Fleet data could not be loaded" / page error after a long idle | sign in again; if it persists, stop the app (Ctrl+C) and `scripts\start-demo.ps1 -SkipBuild` |
| Map tiles blank | click **Offline basemap** |
| Many vehicles stacked at a depot on the map | close the details panel and pick from the vehicle list |
| Port 3000 in use | `scripts\start-demo.ps1 -SkipBuild -Port 3100` |
