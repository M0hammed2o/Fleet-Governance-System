# Local setup — Fleet Governance by GenBridge (Windows laptop)

Everything runs locally: a PostgreSQL container in Docker Desktop and the Next.js app.
No production system, hosted database or real credential is used.

## Prerequisites

| Need | Check |
|---|---|
| Windows 10/11, PowerShell 5.1+ | `$PSVersionTable.PSVersion` |
| Node.js 20+ and npm | `node -v` |
| Docker Desktop, running | `docker info` |
| Free port 3000 (or pass `-Port 3100`) | `Get-NetTCPConnection -LocalPort 3000 -State Listen` |
| ~4 GB free memory for the build | close unused dev servers / editors first |
| Internet on first build | `next/font` downloads Inter and Archivo once |

## Environment (`.env`, never committed)

Copy `.env.example` to `.env`. Required keys (values are local development secrets only):

| Key | Purpose |
|---|---|
| `DATABASE_URL` | `postgresql://…@localhost:55490/gate_fleet_governance` (the Docker container) |
| `SESSION_SECRET` | signs session tokens |
| `MEDIA_URL_SIGNING_SECRET` | signs private media URLs (driver photos, evidence) |
| `STORAGE_PROVIDER=local`, `STORAGE_LOCAL_PATH=./.data/media` | private media on disk |
| `FLEET_DEMO_ADMIN_PASSWORD` | password for the demo administrator `admin@genbridge-demo.example.test` (14+ characters; a random one was generated into your local `.env` on 2026-11-01 — open `.env` to read or change it, then re-run the demo reset) |
| `DEMO_SEED_PASSWORD` | password for the other demo accounts (12+ characters) |
| `BIOMETRIC_TEMPLATE_ENCRYPTION_KEY`, `JOB_SCHEDULER_TOKEN` | present for completeness; not exercised in the demo |

External services: **none required**. Payment, email, tracker, facial-verification and OCR
providers are not configured; those features show their unavailable/fail-closed state.

## One command

```powershell
cd "$env:USERPROFILE\Downloads\Enterprise Governance Platform"
powershell -ExecutionPolicy Bypass -File scripts\start-demo.ps1 -ResetDemo
```

The script checks prerequisites, starts the `gate-fleet-governance-postgres` container, applies
pending migrations (`prisma migrate deploy` — never resets data), reloads the simulated demo
tenant with 12 months of history (`-ResetDemo`, ~4–5 min), builds, starts the app with `APP_ENV=development` (a local run; without it
`next start` would treat the laptop as hosted production and refuse the local database), and
opens `http://localhost:3000/login`.

Options: `-Dev` (hot-reload dev server, no build), `-SkipBuild` (reuse the last build),
`-Port 3100`, `-NoBrowser`.

## Manual steps (same thing)

```powershell
docker start gate-fleet-governance-postgres      # or: docker compose up -d postgres
npx prisma migrate deploy
npm run seed                                      # first time only: role templates + platform tenant
npm run genbridge-demo:reset                      # simulated demo tenant, 12 months (re-run on demo morning, ~4–5 min)
npm run genbridge-demo:verify                     # optional: integrity checks + counts
$env:APP_ENV = "development"
$env:DATABASE_CONNECTION_TIMEOUT_MS = "20000"   # busy laptop: allow slower DB connects
npm run build
npx next start -p 3000
```

## Demo accounts

Tenant **GenBridge Logistics & Field Services — Demo**, company `genbridge-logistics-demo`. Full account list,
dataset contents and metric definitions: **docs/DEMO_DATA.md**. Quick reference:

| Email | Role | Password |
|---|---|---|
| `admin@genbridge-demo.example.test` | Company Administrator | `FLEET_DEMO_ADMIN_PASSWORD` |
| `dispatch1@genbridge-demo.example.test` | Dispatch and Logistics Officer | `DEMO_SEED_PASSWORD` |
| `supervisor1@genbridge-demo.example.test` | Security Supervisor / Approving Manager | `DEMO_SEED_PASSWORD` |
| `gate.dbn@genbridge-demo.example.test` | Gate Security Officer (Bayhead Main Gate) | `DEMO_SEED_PASSWORD` |
| `fleet@` / `accounts@` / `auditor@` / `executive@` / `driver.sipho@` … | other roles | `DEMO_SEED_PASSWORD` |

The earlier small demo tenant "Kopano Freight (Fictional Demo)" may still exist in your local database; it is
independent and can be removed with `npm run fleet-demo:remove`.

## Troubleshooting

| Symptom | Cause / fix |
|---|---|
| `Docker is not running` | start Docker Desktop, wait for "Engine running" |
| `Port 3000 is already in use` | another dev server (a stray app has squatted 3000 before) — close it or use `-Port 3100` |
| build or `tsc` exits 134 with no `error TS` lines | out of memory, not a code error — close editors/dev servers and retry |
| `Run npm run seed first` from the demo seed | the local role template tenant is missing: run `npm run seed` once |
| Fleet Overview says "Fleet data could not be loaded" | signed out or session expired (12 h) — sign in again |
| Driver photos show initials | most demo drivers have no uploaded photo (18 do); otherwise the role lacks `mediaAsset:VIEW` or `.data/media` was deleted — re-run `npm run genbridge-demo:reset` |
| Map tiles do not load | no internet, or the network blocks tile.openstreetmap.org — use **Offline basemap** on the Fleet Map |
| `docker` reports not running although Docker Desktop is up | a stray `C:\Windows\System32\docker` file shadows `docker.exe` in Windows PowerShell; the start script calls `docker.exe` directly, so use the script |
