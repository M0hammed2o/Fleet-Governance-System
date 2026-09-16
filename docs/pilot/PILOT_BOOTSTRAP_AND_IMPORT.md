# Pilot Bootstrap and Data Import — First Platform Administrator to Loaded Tenant

| | |
|---|---|
| Prepared | 2026-09-15, against commit `fe19c10` plus the bootstrap change in the same commit as this document |
| Closes | Register R-14 (procedure and first-administrator tooling) |
| Status | **Procedure reviewed against source; never executed against any database.** The bootstrap script and its tests were written but **not run**: Docker was down and free RAM was below 1 GB. ESLint passed on the new files; `tsc` was not run. Run `npx vitest run tests/platform-bootstrap.test.ts` before first use. |
| Audience | GenBridge operator and a second reviewer, each named in the change record |
| Related | `PILOT_DEPLOYMENT_RUNBOOK.md` §4–§4.1, `PILOT_ONBOARDING_CHECKLIST.md`, `PILOT_READINESS_MISMATCH_REGISTER.md` (R-14, R-24, R-25) |

## 0. Rules

1. Target a database that has had `prisma migrate deploy` applied and passes `/api/health/ready`.
2. **Never** run `npm run seed`, `npm run pilot:seed`, `scripts/provision-live-demo.ts` or enable `DEMO_SELF_SERVICE_ENABLED` against a pilot or production database.
3. Take a database snapshot before step 1 and before the bulk imports in step 5, and record both references.
4. Two people: the operator runs each step; the reviewer confirms the target and the evidence before the next step.
5. Invitation links and temporary passwords are credentials. Deliver them only through the approved secure channel, never in tickets, chat, email threads or commits.

## 1. First Platform Administrator (new tooling)

Only needed once per environment, on a database whose `platform` tenant has no users. Uses `scripts/bootstrap-platform-admin.ts` → `src/lib/bootstrap/platform-bootstrap.ts`.

**What it does (Verified by code reading):**
- It seeds the permission catalogue if missing. A migrated database has none, and tenant provisioning silently skips permissions it cannot find.
- It creates the `platform` tenant and the `Platform Administrator` role with exactly the grants `prisma/seed.ts` gives that role: `platformTenant`, `supportAccessSession` and the platform billing permissions.
- It creates the administrator as `INVITED` with **no password**, plus a 24-hour invitation. The administrator sets their own password through the existing `/accept-invitation` page.
- It writes an audit entry `platform.bootstrap.firstAdministratorInvited`.
- It refuses to run if the platform tenant already has any user.

**Steps**

1. Load `DATABASE_URL` and `APP_BASE_URL` for the target environment into the shell from the secret manager. The script does **not** read `.env`.
2. Dry run (read-only):
   ```
   npx tsx scripts/bootstrap-platform-admin.ts --confirm-database <database name> --confirm-host <database host>
   ```
   The script prints the target database, host and `APP_ENV`, then a JSON state. On a fresh database expect `platformTenantExists: false`, `platformUserCount: 0`, and `permissionRowCount: 0` with `expectedPermissionCount` > 0. The reviewer confirms the target matches the change record.
3. Execute:
   ```
   npx tsx scripts/bootstrap-platform-admin.ts --confirm-database <database name> --confirm-host <database host> --email <admin email> --name "<full name>" --execute
   ```
   The one-time link `<APP_BASE_URL>/accept-invitation?token=…` is printed once. Deliver it to the named administrator.
4. The administrator opens the link within 24 hours, sets a password, and is signed in.
5. If the link expires unused, rerun step 3 with `--reissue` in place of `--name`. The old token stops working. This is refused once any platform user is active.
6. Evidence: dry-run output with the link line removed, plus audit entries `platform.bootstrap.firstAdministratorInvited` and `user.invitation.accepted`.

Further platform staff are added in the application, never by rerunning the script.

## 2. Create the Pilot Customer #1 tenant (existing, UI)

Platform Administrator → `/platform/tenants` → create tenant (name, slug). Requires `platformTenant:CREATE`; audited.

## 3. Provision roles and the first Company Administrator (existing, API only)

`POST /api/platform/tenants/<tenantId>/provision` with `{ "email": "...", "name": "..." }`, requiring `platformTenant:CONFIGURE`. It creates the default tenant roles and the first Company Administrator, and returns a **temporary password once**.

There is **no UI control** for this endpoint (register R-25). Call it from the Platform Administrator's own signed-in browser session: the browser console on the application origin, with `fetch(...)` and the same-origin session cookie. Never copy a session cookie into another tool.

**Temporary password handling (register R-24, fixed 2026-09-16):** the provisioned Company
Administrator account is created with `mustChangePassword = true`. That credential authenticates and
nothing else: every other API call is refused with `403 PASSWORD_CHANGE_REQUIRED` until the person
sets their own password on `/change-password`. The temporary password stops working at that moment,
and all other sessions for the account are signed out.

Hand the temporary password over in person or on a channel the customer trusts. Never email or
message it: no email or WhatsApp provider is connected, so nothing sends it for you.

The earlier workaround (invite a second administrator and suspend the provisioned one) is no longer
required. Suspending the provisioning account is still reasonable hygiene if the operator who
received the credential should not retain access.

**If a password is lost or a credential is exposed:** a user with `user:CONFIGURE` calls
`POST /api/admin/users/<userId>/reset-password` with `{ "reason": "..." }` in their own tenant. It
returns a new one-time temporary password, forces a change at next sign-in, signs out every session
that user had, and writes a `password.admin_reset` audit entry with the reason. There is **no
self-service forgot-password flow** (it needs an email provider); the administrator reset is the
pilot's recovery path.

**Password policy** (the existing invitation policy, now applied to every change): at least 10
characters, with an uppercase letter, a lowercase letter and a number; the new password may not be
the current one. Failed attempts feed the same rate limiter as failed logins.

## 4. Users (existing, UI; one invitation per user)

Company Administrator → Admin → Users → invite: name, email, role, optional employee number and assigned site/gate. The UI shows an acceptance link, because no email provider exists. Deliver each link securely.

- Gate Security Officers are created with approval **pending**; an approver must approve them before gate duty.
- There is **no bulk user import**. The `users.csv` and `role_assignments.csv` templates in `pilot/import-templates/` feed only the loopback-only pilot seeder, not a hosted database.
- Keep billable seats in mind: `ACTIVE` users count; 5 are included.

## 5. Master data (existing, UI: Admin → Import)

Each file is uploaded as CSV (≤ 5 MB), shown as a **preview** (per-row CREATE / SKIP_DUPLICATE / ERROR), and only written on **commit**. Every row is scoped to the signed-in user's tenant: `tenant_slug` and `tenant_id` columns are ignored with a warning. Each type needs its own permission.

Import **in this order** (later types reference earlier ones):

| # | Type | Required columns | Optional columns | Permission |
|---|---|---|---|---|
| 1 | `departments` | `department_name` | — | `tenant:CONFIGURE` |
| 2 | `sites` | `name` | `address`, `timezone_override` | `site:CREATE` |
| 3 | `gates` | `site_name`, `name` | `direction` (`ENTRY`/`EXIT`/`BOTH`) | `gate:CREATE` |
| 4 | `vehicles` | `registration_number` | `fleet_number`, `vin`, `make`, `model`, `year`, `category`, `fuel_type`, `tank_capacity_litres`, `fuel_consumption_l_per_100km`, `odometer_reading`, `service_interval_km` | `vehicle:CREATE` |
| 5 | `drivers` | `name` | `employee_number`, `contact_phone`, `contact_email`, `licence_number`, `licence_class`, `licence_expiry`, `pdp_number`, `pdp_expiry`, `identity_reference` | `driver:CREATE` |
| 6 | `tracker_vehicle_mappings` | `registration_number`, `provider`, `provider_asset_reference` | — | `telematics:CONFIGURE` |
| 7 | `tracker_driver_mappings` | `employee_number`, `provider`, `provider_driver_reference` | — | `telematics:CONFIGURE` |
| 8 | `governance_settings` | `key`, `value`, `reason` | — | `analyticsRule:CONFIGURE` |

Vehicle `category` values: `PASSENGER`, `LIGHT_COMMERCIAL`, `TRUCK`, `TRUCK_DUAL_REAR_WHEEL`, `TRAILER`, `BAKKIE_PICKUP`, `VAN`, `SALES_REPRESENTATIVE`, `PLANT_EQUIPMENT`, `OTHER`, `CUSTOM`. Fuel types: `PETROL`, `DIESEL`, `ELECTRIC`, `HYBRID`, `OTHER`.

**The `pilot/import-templates/*.csv` files use different headers** (for example `site_code` and `tenant_slug`, a `gates.csv` keyed by `site_code`, and no `site_name`). Convert customer data to the columns above; do not upload those templates unchanged. Tracker mappings need a real provider selector and asset references, and are only meaningful once `TRACKER_ACTIVATION_CHECKLIST.md` is complete.

**Not covered by CSV import — configure in the product:** operating hours, geofences, inspection templates, document expiry rules, WhatsApp preferences, backup destination, and compliance document uploads (licences, PrDPs, discs, insurance) through Document Centre per driver or vehicle.

For each type: upload → review the preview → the reviewer checks the ERROR rows → fix the CSV → preview again until clean → commit → keep the preview and commit summaries as evidence.

## 6. Verification before go-live

1. Row counts in the product match the source CSVs (vehicles, drivers, sites, gates, mappings).
2. Spot-check 10 vehicles and 10 drivers against source documents.
3. Every user in the onboarding list has an `ACTIVE` account with the agreed role; the provisioned temporary-password account is suspended (§3).
4. Read-only pricing check on this database (register R-16; deployment runbook §3.5).
5. Audit log contains the bootstrap, provisioning, invitation and import entries.

## 7. Rollback

| Situation | Action |
|---|---|
| Wrong target or failed bootstrap before go-live | Restore the pre-bootstrap snapshot into the environment (incident approval), then repeat from §1 |
| Wrong bulk import before go-live | Restore the pre-import snapshot, fix the CSV, re-import |
| Wrong records after go-live | Correct or archive them in the product; there is no bulk undo. Never edit rows by hand. |
| Leaked invitation link or temporary password | Before acceptance: `--reissue` for the platform link; otherwise suspend the account and invite a new one |

## 8. Known gaps

| Gap | Register |
|---|---|
| Bootstrap script and tests never executed | R-14 (pending verification) |
| No password change or reset; provisioned temporary passwords are permanent | R-24 |
| Tenant provisioning has no UI | R-25 |
| No bulk user import; no CSV import for operating hours or documents | Accepted for pilot scale (manual) |
