# Render handover: Fleet Governance client demo, 30 December 2026

For whoever configures Render. The application work is done in the repository; this page covers only what the
deployment needs. **Create a new service, a new database and a new bucket. Do not change the existing live Render
service or its database.** The application refuses to seed a database that holds a real customer.

## 0B. Current plan: reuse the existing service (`render-reuse.yaml`)

This replaces section 0. It turns the suspended service `genbridge-fleet-governance` (`srv-da3g6h8jo6nc73eguqog`) into
the demo and points it at the existing database instance `genbridge-fleet-client-demo-db-z75o`. It creates nothing.
**Do not use or sync `render.yaml` as well:** it defines a second web service. If its Blueprint exists, keep its Auto Sync off.

Before approving, on the existing service:

1. **Save every current environment variable** in a password manager, above all `DATABASE_URL` and `DIRECT_DATABASE_URL`.
   They are overwritten and cannot be recovered from Render. Note the branch, pre-deploy command, health check path,
   any Docker command, disk and custom domains too; leaving a setting out of a Blueprint can reset it to a default.
2. Confirm the **region is Frankfurt**, the same as the database. If not, stop: the private address will not connect.
3. Confirm `APP_BASE_URL` is the exact `https://` address people will open, and the four `R2_*` variables are present.
4. Know which bucket `R2_BUCKET_NAME` names. If it holds real customer files, demo files will sit beside them. They are
   kept apart by tenant folder, and a reset deletes only files listed in the staging database, but a separate bucket is safer.

Then:

```
render blueprints validate render-reuse.yaml
render blueprints create --repo https://github.com/M0hammed2o/Fleet-Governance-System.git --branch demo/client-2026-12-30 \
  --path render-reuse.yaml --existing-resources adopt --auto-sync=false
```

5. The plan must show **one updated service and nothing created**. A new or suffixed service means "adopt" was not applied: stop.
   Also stop on a plan-tier, region or domain change.
6. If asked for the two demo passwords, fill in both: a blank answer is saved as blank. If not asked, set
   `FLEET_DEMO_ADMIN_PASSWORD` (14+) and `DEMO_SEED_PASSWORD` (12+, different) on the service's Environment page.
7. Approving starts a deploy even though auto-deploy is off. Render's documentation does not say whether it also resumes
   a suspended service; resume it by hand if needed. Do not let the old version serve in between.
8. Check `/api/health/ready` (200) and `/api/health/version` (this branch's SHA), then load the data once. The plan ID is
   essential here: without it the job gets this service's 512 MB and crashes.

   ```
   render jobs create srv-da3g6h8jo6nc73eguqog --plan-id plan-srv-008 --start-command "npm run client-demo:provision"
   ```

**Undo:** suspend the service, then restore the saved variables, branch and pre-deploy command. The old database is never
touched. Do not use Render's Rollback to a version from before this change: it has the vulnerable Next.js described in section 9.

## 0. Earlier option: a new service (`render.yaml`)

`render.yaml` in the repository root defines the web service `genbridge-fleet-client-demo` and the PostgreSQL 16 instance
`genbridge-fleet-client-demo-db`, both in Frankfurt, with every variable in section 3. Sections 1 to 3 explain what it sets.

1. In Cloudflare, create the private R2 bucket `fleet-demo-evidence` and an access key limited to object read and write on it.
2. In Render: New, Blueprint, this repository, branch `demo/client-2026-12-30`, file `render.yaml`. Check that the plan
   **creates two new resources and changes none**. If it offers to adopt an existing resource, stop.
3. Enter the five values it asks for: `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`,
   `FLEET_DEMO_ADMIN_PASSWORD` (14+ characters) and `DEMO_SEED_PASSWORD` (12+, different). Render asks only once; change
   them later on the service's Environment page.
4. Approve, then set the Blueprint's **Auto Sync to No** (Blueprint, Settings). It is on by default and separate from the
   service's auto-deploy, which `render.yaml` already turns off.
5. When the service is live, load the demo data once (section 4, step 3).

**Check the database name** on the new database's Info page. If Render made it anything other than exactly
`fleet_demo_staging`, the pre-deploy step refuses to run; stop and report it rather than changing the safety variables.

If Render adds a suffix to the service name, that name was taken. `APP_BASE_URL` still follows the real address.
Moving to a custom domain needs `APP_BASE_URL` changed by hand, and a later Blueprint sync would change it back.

## 1. Source

| Item | Value |
|---|---|
| Repository | `https://github.com/M0hammed2o/Fleet-Governance-System.git` |
| Branch | `demo/client-2026-12-30` |
| Commit | The full SHA is given in the message that accompanies this file. Turn auto-deploy **off** and deploy that SHA. |
| Runtime | Docker, Dockerfile path `./Dockerfile`, build context `.` (repository root) |
| Build command | None (Docker). The Dockerfile runs `npm ci`, `prisma generate`, `next build`. Its build sets a 6 GB Node heap. |
| Start command | None (leave the override empty). The image runs `node server.js` and listens on `$PORT`, default 3000. |
| Pre-deploy command | `npm run client-demo:migrate` (applies migrations only after confirming the target is the approved demo database; do not use the raw Prisma command) |
| Health check path | `/api/health/ready` (checks database and configuration; `/api/health/live` only shows the process is up) |

## 2. Resources to create

1. **PostgreSQL 16**, database name exactly `fleet_demo_staging`. The word `staging` is mandatory: migrations, the app
   and the seed all refuse any other name. The demo uses about 110 MB. A superuser is not needed.
2. **Cloudflare R2 bucket**, private, new and empty (for example `fleet-demo-evidence`), with an access key limited to
   object read and write on that bucket. Local disk storage is refused for hosted environments.
3. **Web service** from section 1. The running app used 310 MB in rehearsal under a 512 MB limit.

## 3. Environment variables

Required. Names only; generate secrets in Render or a password manager, never in the repository.

| Variable | Value or rule |
|---|---|
| `APP_ENV` | `staging` (not `production`: production refuses the simulated identity check and the demo seed) |
| `APP_BASE_URL` | The public `https://` address of the new service. It must match the address in the browser exactly, or sign-in and saves are rejected (403). |
| `DATABASE_URL`, `DIRECT_DATABASE_URL` | Connection string of `fleet_demo_staging`. See TLS note below. |
| `DATABASE_SSL_MODE` | `require` |
| `PGSSLMODE` | `no-verify`, for Render's internal database address: encrypted, self-signed certificate accepted. See TLS note. |
| `SESSION_SECRET`, `MEDIA_URL_SIGNING_SECRET`, `BIOMETRIC_TEMPLATE_ENCRYPTION_KEY`, `JOB_SCHEDULER_TOKEN` | Four different random values, each `openssl rand -base64 32`. The Blueprint generates them. The biometric key must be base64 of exactly 32 bytes; an earlier version of this page wrongly suggested hex. |
| `STORAGE_PROVIDER` | `r2` |
| `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET_NAME` | From step 2.2 |
| `DEMO_ENVIRONMENT_APPROVED` | `true` |
| `HOSTED_DEMO_DATABASE` | `fleet_demo_staging` (must equal the database name; this is the seed's safety check) |
| `FLEET_DEMO_ADMIN_PASSWORD` | Demo administrator password, 14+ characters |
| `DEMO_SEED_PASSWORD` | Password for all other demo users, 12+ characters, different from the above |
| `BIOMETRIC_SIMULATOR_APPROVED_TEST_ONLY`, `BIOMETRIC_SIMULATOR_ISOLATED` | `true`, `true` |

Leave unset: `PAYMENT_PROVIDER`, `TELEMATICS_PROVIDER`, all `*_NOTIFICATION_PROVIDER` / email variables, `S3_*`,
`DEMO_SELF_SERVICE_ENABLED` (keep public sign-up off). `RENDER_GIT_COMMIT` is supplied by Render.
Add `AUTH_TRUSTED_ORIGINS` only if a second address, such as a custom domain, must also work.

**Database TLS.** Render's internal connection string has no `sslmode`, and `DATABASE_SSL_MODE` is only a configuration
check, so without `PGSSLMODE` the app would connect unencrypted. `PGSSLMODE=no-verify` makes the driver insist on
encryption while accepting Render's self-signed certificate. An `sslmode` inside the URL overrides it.
The migration step uses its own engine, which connects encrypted when the server offers it but does not insist.
For any other host, plain `?sslmode=require` makes this driver verify the certificate chain. If the provider's
certificate is not publicly trusted, the app starts but `/api/health/ready` returns 503. In that case end both URLs with
`?uselibpqcompat=true&sslmode=require` (encrypted, chain not verified). Both forms were tested, with migrations.

## 4. Deploy, then load the demo data

1. Deploy the SHA. The pre-deploy command applies 52 migrations (latest `20261101120000_vehicle_body_type`).
2. `GET /api/health/ready` must return 200 with `database: ok` and `configuration: ok`.
   `GET /api/health/version` must return the deployed SHA.
3. Load the data as a **one-off job with at least 2 GB of memory**:

   | Command | Effect |
   |---|---|
   | `npm run client-demo:provision` | **First load.** Creates each demo tenant that is missing. If one is already there it changes nothing and only checks it. |
   | `npm run client-demo:reset` | Deletes and rebuilds only the two fictional demo tenants, then checks them. About 4 minutes. |
   | `npm run client-demo:verify` | Read-only check with record counts |
   | `npm run client-demo:remove` | Deletes only the two demo tenants |

   Nothing runs these automatically: deploys and restarts only apply migrations. Start the job from the Render CLI or API:

   ```
   render jobs create <service id, srv-...> --plan-id plan-srv-008 --start-command "npm run client-demo:provision"
   ```

   `plan-srv-008` is 1 CPU and 2 GB. Progress and logs are on the service's One-Off Jobs page; wait for `succeeded`.
   Wait for one job to finish before starting another, and do not deploy while one runs. The CLI needs
   only `render login` in a browser, not an API key. Do not use the service's Shell tab: it shares memory with the app.

   **If the first load fails** (for example, wrong R2 keys, which the health check does not test), correct the cause,
   redeploy so the job sees the new values, then run `npm run client-demo:reset` as the job. `provision` never repairs
   a half-loaded tenant.

   Add `-- genbridge` or `-- kopano` for one tenant. It peaked at 1.48 GB and **crashed at 512 MB**, so do not use the
   shell of a small web instance. Success ends with `Integrity checks: all passed` for each tenant.
4. **Run `client-demo:reset` as a job on the morning of the demo.** History is anchored to the time it runs, so expiry alerts and
   "today" figures drift otherwise. It also clears anything entered during rehearsal.
   The reset deletes first and then rebuilds: users are signed out and the demo is unusable for about 5 minutes. If it
   stops part-way, run it again. Leave time for two runs, then sign in.

The database holds only the demo tenants. There is no platform administrator, by design.

## 5. Smoke test

Company `genbridge-logistics-demo` (45 vehicles, 12 months of history). The second, smaller one is `kopano-freight-demo`.
User names are in `docs/DEMO_DATA.md`.

1. Sign in as `admin@genbridge-demo.example.test`. The dashboard shows 45 vehicles across nine types.
2. Vehicles: driver portraits load. If they are blank, the R2 settings are wrong.
3. Cargo, then a "View photo" link: the image opens.
4. As `dispatch1`, create and submit a trip. As `supervisor1`, approve it. As `gate.dbn`, check it out with a photo.

## 6. What is real and what is simulated

| Working and saved to the database | Simulated, and labelled so on screen | Not connected |
|---|---|---|
| Sign-in, roles, tenant separation | Driver identity check at the gate | Facial recognition provider |
| Trips, approvals, gate entry and exit | Vehicle positions on the Fleet Map | GPS trackers, road routing |
| Inspections, photo and video evidence | Fuel litres and rand estimates | Fuel cards |
| Exceptions, investigations, supervisor decisions | All companies, people, documents and history | Email, WhatsApp, card payments |
| Documents, expiry alerts, cargo and seal checks | Evidence images created by the seed; document text reading (OCR) | Weighbridge |
| Audit trail, analytics, CSV and PDF exports | | Maintenance costs |

## 7. Rollback

- **Bad deploy:** in Render, roll back to the previous successful deploy of the *new* service. There are no new
  migrations on this branch relative to the last frozen demo, so the database does not need to change.
- **Bad data:** run `npm run client-demo:reset`.
- **Abandon:** suspend the new service. The existing live service is unaffected because nothing is shared.
- **Code checkpoint before this work:** `5aed900`. Avoid deploying it publicly: it has the vulnerable Next.js
  version described below, and hosted driver portraits do not display.

## 8. Test evidence (29 December 2026, developer laptop)

| Check | Result |
|---|---|
| Hosted rehearsal: production image, `APP_ENV=staging`, TLS PostgreSQL 16 with a non-superuser owner, S3-compatible storage in place of R2 | Migrations from empty, provisioning, sign-in, full trip and gate workflow, photo upload and viewing, and data after a restart all passed |
| Wrong database name | Migration refused with nothing created; the app answers 500 and never becomes healthy |
| Every menu link as 9 roles; 13 main screens at 390, 820 and 1440 px | No broken page, no sideways scrolling; the few refusals were correct permission denials |
| Playwright browser suite | All 37 tests outside the mobile-shell file passed, over several runs: 8 first failed, exposing 3 small defects (fixed) and outdated selectors (corrected) |
| Unit and integration suite, type check, lint | See the message that accompanies this file for the run on the final commit |
| `render.yaml` | Valid against Render's published schema. `render blueprints validate render.yaml` needs a Render login and **has not been run: run it first** |
| Rehearsal with exactly the variables in `render.yaml`: database accepting only encrypted connections, self-signed certificate, plain URL | Migrations, health check and first load at 2 GB passed (about 5 minutes). A second `provision`, a repeat migration and an app restart wrote nothing to the database |
| **Not tested** | Render itself, a real R2 bucket, the mobile app and its 6 browser tests, physical phones, load |

## 9. Known issues

- **Sign in before the meeting.** Eight wrong passwords lock an account for 15 minutes, and the demo user names are in
  this public repository, so a stranger could lock one. Existing sessions keep working for up to 12 hours. If Render's
  plan allows it, restrict the service to known IP addresses.
- Trip and gate responses include staff email addresses and status (fictional here), without credentials.
- This branch moves Next.js 16.3.4 to 16.4.6 because 16.3.4 has published critical advisories, including remote code
  execution. **Any live service still on 16.3.4 or earlier 16.x needs the same upgrade.**
- Remaining `npm audit` findings are in the mobile shell, the Prisma command line and build tools, not the web server.
- Avoid the platform billing action buttons (`docs/REMAINING_WORK.md`, H1 and H2).
- The map needs the viewer's browser to reach OpenStreetMap. "Offline basemap" is the fallback.
