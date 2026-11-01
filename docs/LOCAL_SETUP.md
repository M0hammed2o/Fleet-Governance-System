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
| `DEMO_SEED_PASSWORD` | password for the fictional demo accounts (12+ characters) |
| `BIOMETRIC_TEMPLATE_ENCRYPTION_KEY`, `JOB_SCHEDULER_TOKEN` | present for completeness; not exercised in the demo |

External services: **none required**. Payment, email, tracker, facial-verification and OCR
providers are not configured; those features show their unavailable/fail-closed state.

## One command

```powershell
cd "$env:USERPROFILE\Downloads\Enterprise Governance Platform"
powershell -ExecutionPolicy Bypass -File scripts\start-demo.ps1 -ResetDemo
```

The script checks prerequisites, starts the `gate-fleet-governance-postgres` container, applies
pending migrations (`prisma migrate deploy` — never resets data), reloads the fictional demo
tenant (`-ResetDemo`), builds, starts the app with `APP_ENV=development` (a local run; without it
`next start` would treat the laptop as hosted production and refuse the local database), and
opens `http://localhost:3000/login`.

Options: `-Dev` (hot-reload dev server, no build), `-SkipBuild` (reuse the last build),
`-Port 3100`, `-NoBrowser`.

## Manual steps (same thing)

```powershell
docker start gate-fleet-governance-postgres      # or: docker compose up -d postgres
npx prisma migrate deploy
npm run seed                                      # first time only: role templates + platform tenant
npm run fleet-demo:reset                          # fictional demo tenant (re-run on demo morning)
$env:APP_ENV = "development"
npm run build
npx next start -p 3000
```

## Demo accounts (tenant "Kopano Freight (Fictional Demo)")

Password for all: the value of `DEMO_SEED_PASSWORD` in `.env`.

| Email | Role | Use in the demo |
|---|---|---|
| `admin@fleet-demo.example.test` | Company Administrator | Dashboard, Vehicles, Audit Trail |
| `dispatch@fleet-demo.example.test` | Dispatch and Logistics Officer | create and submit a trip |
| `manager@fleet-demo.example.test` | Security Supervisor / Approving Manager | approve the trip |
| `gate@fleet-demo.example.test` | Gate Security Officer (on duty at Bayhead Main Gate) | gate check-out / check-in |
| `fleet@fleet-demo.example.test` | Fleet and GPS Manager | vehicle edits, body type |
| `auditor@fleet-demo.example.test` | Internal Investigator / Auditor | Audit Trail + CSV export |
| `executive@fleet-demo.example.test` | Executive Read-Only Viewer | read-only view |

All `@fleet-demo.example.test` addresses are non-deliverable. All people, registrations,
customers and routes in this tenant are fictional.

## Troubleshooting

| Symptom | Cause / fix |
|---|---|
| `Docker is not running` | start Docker Desktop, wait for "Engine running" |
| `Port 3000 is already in use` | another dev server (a stray app has squatted 3000 before) — close it or use `-Port 3100` |
| build or `tsc` exits 134 with no `error TS` lines | out of memory, not a code error — close editors/dev servers and retry |
| `Run npm run seed first` from the demo seed | the local role template tenant is missing: run `npm run seed` once |
| Fleet Overview says "Fleet data could not be loaded" | signed out or session expired (12 h) — sign in again |
| Driver photos show initials | the signed-in role lacks `mediaAsset:VIEW`, or `.data/media` was deleted — re-run `npm run fleet-demo:reset` |
