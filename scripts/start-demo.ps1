<#
.SYNOPSIS
  Starts Fleet Governance by GenBridge locally for a demonstration.

.DESCRIPTION
  1. Checks Docker and starts the local PostgreSQL container (port 55490).
  2. Applies any pending database migrations (non-destructive; never resets data).
  3. Optionally reloads the simulated demo tenant "GenBridge Logistics & Field Services — Demo" (-ResetDemo, ~4–5 min).
  4. Starts the web app (production build by default; -Dev for hot reload) and opens the browser.

  Everything runs on this laptop. No production system or credential is touched.
  Demo admin signs in with FLEET_DEMO_ADMIN_PASSWORD, other demo users with DEMO_SEED_PASSWORD (both in .env; never printed here).

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File scripts\start-demo.ps1 -ResetDemo
.EXAMPLE
  powershell -ExecutionPolicy Bypass -File scripts\start-demo.ps1 -Dev -Port 3100
#>
param(
  [int]$Port = 3000,
  [switch]$ResetDemo,
  [switch]$Dev,
  [switch]$SkipBuild,
  [switch]$NoBrowser
)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root

function Step($msg) { Write-Host "`n==> $msg" -ForegroundColor DarkYellow }
function Fail($msg) { Write-Host "`nERROR: $msg" -ForegroundColor Red; exit 1 }

Step 'Checking prerequisites'
if (-not (Get-Command node -ErrorAction SilentlyContinue)) { Fail 'Node.js is not installed or not on PATH.' }
# Resolve docker.exe explicitly: a stray extension-less file named 'docker' in System32
# can shadow it in Windows PowerShell (seen on this laptop, 2026-11-01).
$docker = (Get-Command docker.exe -ErrorAction SilentlyContinue | Select-Object -First 1).Source
if (-not $docker) { $docker = Join-Path $env:ProgramFiles 'Docker\Docker\resources\bin\docker.exe' }
if (-not (Test-Path $docker)) { Fail 'Docker Desktop is not installed (docker.exe not found).' }
if (-not (Test-Path '.env')) { Fail '.env is missing. Copy .env.example to .env and fill it in (see docs/LOCAL_SETUP.md).' }
$envText = Get-Content '.env' -Raw
foreach ($key in 'DATABASE_URL', 'SESSION_SECRET', 'MEDIA_URL_SIGNING_SECRET', 'DEMO_SEED_PASSWORD', 'FLEET_DEMO_ADMIN_PASSWORD') {
  if ($envText -notmatch "(?m)^$key=.+") { Fail "$key is not set in .env." }
}
if (-not (Test-Path 'node_modules')) { Step 'Installing dependencies (first run only)'; npm ci; if ($LASTEXITCODE) { Fail 'npm ci failed.' } }

& $docker info *> $null
if ($LASTEXITCODE -ne 0) { Fail 'Docker is not running. Start Docker Desktop, wait for it to say "running", then re-run this script.' }

Step 'Starting PostgreSQL (container gate-fleet-governance-postgres, port 55490)'
$exists = & $docker ps -a --filter 'name=^gate-fleet-governance-postgres$' --format '{{.Names}}'
if ($exists) { & $docker start gate-fleet-governance-postgres | Out-Null } else { & $docker compose up -d postgres | Out-Null }
$ready = $false
for ($i = 0; $i -lt 30; $i++) {
  & $docker exec gate-fleet-governance-postgres pg_isready -U gatefleet -d gate_fleet_governance *> $null
  if ($LASTEXITCODE -eq 0) { $ready = $true; break }
  Start-Sleep -Seconds 2
}
if (-not $ready) { Fail 'PostgreSQL did not become ready within 60 seconds. Check Docker Desktop.' }
Write-Host 'PostgreSQL is accepting connections.'

Step 'Applying pending migrations (safe: never drops or resets data)'
npx prisma migrate deploy
if ($LASTEXITCODE) { Fail 'prisma migrate deploy failed.' }

if ($ResetDemo) {
  Step 'Reloading the simulated demo tenant "GenBridge Logistics & Field Services — Demo" (12 months of history, ~4–5 minutes)'
  npm run client-demo:reset -- genbridge
  if ($LASTEXITCODE -eq 2) { Fail 'Demo seed finished but its integrity checks reported problems (see output above).' }
  if ($LASTEXITCODE) { Fail 'Demo seed failed. If it says the role template is missing, run: npm run seed' }
}

Step "Checking port $Port"
$busy = Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue
if ($busy) {
  $owner = Get-Process -Id ($busy | Select-Object -First 1).OwningProcess -ErrorAction SilentlyContinue
  Fail "Port $Port is already in use by $($owner.ProcessName) (PID $($owner.Id)). Close it or re-run with -Port 3100."
}

$url = "http://localhost:$Port/login"
# A laptop demo is a *local* deployment: without APP_ENV, `next start` would be
# treated as hosted production and (correctly) refuse the loopback database and
# local media storage. This marks the run as local; it does not relax any
# access control, tenant isolation or audit behaviour.
$env:APP_ENV = 'development'
# Opening a burst of DB connections through Docker's port forwarding can exceed the
# default 5 s connect timeout on a busy laptop (observed 2026-11-01). Local runs wait longer.
if (-not $env:DATABASE_CONNECTION_TIMEOUT_MS) { $env:DATABASE_CONNECTION_TIMEOUT_MS = '20000' }
if ($Dev) {
  Step "Starting the development server on $url"
  if (-not $NoBrowser) { Start-Job -ScriptBlock { param($u) Start-Sleep 15; Start-Process $u } -ArgumentList $url | Out-Null }
  npx next dev -p $Port
} else {
  if (-not $SkipBuild) {
    Step 'Building the production bundle (a few minutes; use -SkipBuild if nothing changed)'
    $env:NODE_OPTIONS = '--max-old-space-size=4096'
    npm run build
    if ($LASTEXITCODE) { Fail 'Build failed. Try -Dev to run without a build, or see docs/LOCAL_SETUP.md.' }
  }
  Step "Starting Fleet Governance on $url  (Ctrl+C to stop)"
  if (-not $NoBrowser) { Start-Job -ScriptBlock { param($u) Start-Sleep 6; Start-Process $u } -ArgumentList $url | Out-Null }
  npx next start -p $Port
}
