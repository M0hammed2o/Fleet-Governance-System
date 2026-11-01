# Tuesday 3 November 2026 — client demo checklist

Tenant: **Kopano Freight (Fictional Demo)**, all data fictional and labelled "Demonstration tenant" in the UI.
Password for every demo account = `DEMO_SEED_PASSWORD` in `.env` (see docs/LOCAL_SETUP.md).

## Monday evening / Tuesday morning (laptop)

- [ ] Close other dev servers, editors and Docker containers you don't need (this laptop has run out of memory before; builds and tests then fail or crawl).
- [ ] Start Docker Desktop and wait for "Engine running".
- [ ] `powershell -ExecutionPolicy Bypass -File scripts\start-demo.ps1 -ResetDemo` (reloads the demo data so "on route" trips and times are current — do this **on the morning of the demo**, trips are seeded relative to the time you run it).
- [ ] Browser opens `http://localhost:3000/login`. Use Chrome or Edge; zoom 100 %.
- [ ] Open two windows (or a normal + private window) so you can switch roles without signing out: window A = admin/dispatch/manager, window B = gate officer.
- [ ] Wi-Fi not required after the build (fonts are bundled at build time).

## The walkthrough (≈15 minutes)

| # | Step | Account | What to show / say |
|---|---|---|---|
| 1 | **Dashboard** `/dashboard` | admin@ | KPI cards, vehicle rail (all nine body types), inspection bay with numbered hotspots (click one → popover → "Open record"), Cab/Full/Trailer focus, exceptions list (KF-102 seal mismatch), on-time chart range menu, gate activity feed. Say: speed/axle/tyre telemetry shows "not available" because no tracker/weighbridge is connected; nothing is invented. |
| 2 | **Vehicles** `/admin/vehicles` | admin@ | Type filter chips with counts, status filters, search ("Hilux"), sort, grid ↔ table, open a vehicle drawer → Compliance tab (KF-103 roadworthy expired), driver profile (portraits are illustrations attached as uploaded photos), Export CSV. |
| 3 | **Dispatch** `/dispatch` | dispatch@ | Create a trip: site Durban: Bayhead Depot, vehicle **KF-109 (Ford Ranger)**, driver **Nomvula Khumalo**, destination, cargo, seal `SL-900001`, planned departure now, expected return +3 h. Open it → **Submit**. |
| 4 | Approve | manager@ | Open the trip from Dispatch → **Approve** (self-approval is blocked, which is why a second user approves). |
| 5 | **Gate check-out + inspection** `/gate` | gate@ (window B) | Search `KF-109` (fleet number, registration, driver name or trip reference all work) → select the new trip → Gate "Bayhead Main Gate", direction defaults to **Exit — leaving site** → Start → identity: open **"Dev-only: simulate with the mock provider"** → **Run mock verification** (say plainly: facial verification has no live provider yet; this local simulator is labelled dev-only) → **Begin guided vehicle inspection** → mark each checklist item PASS → **Clear vehicle** → **Complete gate event**. |
| 6 | **Trip status** | admin@ | `/dashboard?vehicle=…` or pick KF-109 in the rail: status "On route", checkpoints show Approved ✓, Gate out ✓ with real times. Dispatch list shows IN_PROGRESS. |
| 7 | Return (optional) | gate@ | Same search (`KF-109`) → status "ON TRIP — RETURN LEG" → direction defaults to **Entry** → checks → Clear → Complete → trip becomes COMPLETED and reconciliation builds. |
| 8 | **Audit Trail** `/audit` | admin@ or auditor@ | Filter "Record type = MovementAuthorisation" / "GateEvent": every step above appears with who/when. auditor@ can **Export CSV** (admin cannot — role permission). |
| 9 | **Reports** | admin@ (More → Reports) | Executive analytics / Governance summary: PDF and CSV exports. |

## Pre-flight checks (5 minutes before)

- [ ] Sign in as admin@ → dashboard loads with "Demonstration tenant" tag and 18 vehicles.
- [ ] Driver photos appear (not just initials) on the dashboard driver card.
- [ ] gate@ can open `/gate` and sees "Bayhead Main Gate" in the gate list.
- [ ] KF-109 is Idle (no active trip) — if not, re-run `npm run fleet-demo:reset`.

## Things to avoid / answer honestly

- Platform billing action buttons (void/reissue/manual payment) are a known defect (REMAINING_WORK H1).
- Live GPS map, axle weights, tyre pressures: require integrations not yet configured.
- Facial recognition: no live provider; the demo uses the clearly labelled dev-only mock verification. In production it fails closed.
- There is no separate Cargo module yet; cargo and seal are captured on the trip and verified at the gate.

## If something goes wrong

| Problem | Recovery |
|---|---|
| Page shows "Fleet data could not be loaded" | session expired → sign in again |
| Trip won't start at the gate ("not APPROVED") | it hasn't been approved yet (step 4), or it was already completed |
| Data looks stale / a trip got stuck mid-demo | `npm run fleet-demo:reset` (≈1 min), refresh |
| App won't start: port in use | `scripts\start-demo.ps1 -SkipBuild -Port 3100` |
