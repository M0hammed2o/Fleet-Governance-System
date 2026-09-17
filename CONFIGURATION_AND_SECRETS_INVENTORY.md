# Redacted configuration and secrets inventory

No values belong in this document. `D/T/S/P` mean development/test/staging/production. `R`, `O` and `F` mean required, optional and fail-closed/defaulted. Staging and production values come from an approved secret/configuration manager; rotation owner is `MANUAL_CONFIRMATION_REQUIRED` until assigned.

| Name | Purpose | D/T/S/P | Class/source | Rotation/validation | Safe absence and readiness |
|---|---|---|---|---|---|
| APP_ENV | Deployment policy boundary | R/R/R/R | Non-secret deploy config | Release owner; enum | Defaults dev only when absent; staging/production check blocked |
| APP_BASE_URL | Canonical origin | O/O/R/R | Non-secret deploy config | Release owner; absolute, hosted HTTPS for S/P | S/P blocked |
| AUTH_TRUSTED_ORIGINS | Additional approved origins | O/O/O/O | Non-secret deploy config | Security; exact origins | Same-origin only |
| GIT_COMMIT | Release commit for `/api/health/version` | O/O/R/R | Non-secret release evidence (CI/task definition) | Release owner; 40-hex SHA | Route reports `null`; Render sets `RENDER_GIT_COMMIT` itself, other hosts must set this |
| MOBILE_TRUSTED_ORIGINS | Exact origins allowed to call `/api/mobile` | O/O/R/R | Non-secret deploy config | Security/mobile; comma-separated exact origins | Mobile API fail-closed until supplied |
| MOBILE_PASSWORD_AUTH_ENABLED | Enables mobile password sign-in in production | O/O/O/R* | Non-secret approval config | Product/security; exactly `true` | With `APP_ENV=production` and not `true`, mobile login returns `AUTH_UNCONFIGURED`. `R*` when the pilot uses the mobile app. |
| PILOT_MODE | Internal-pilot biometric posture | O/O/O/O | Non-secret config | Product/privacy; `true` or unset | `true` refuses real facial verification and permits only the synthetic simulator/enrolment (simulator still refused in production). Engineering confirms the value per environment. |
| DATABASE_URL | Pooled runtime database | R/R/R/R | Secret store | DB owner; PostgreSQL; test/staging name isolation, nonlocal TLS S/P | App/db readiness blocked |
| DIRECT_DATABASE_URL | Migration database | O/O/R/R | Secret store | DB owner; same isolation | Migration blocked |
| DATABASE_SSL_MODE | TLS policy | O/O/R/R | Non-secret config | DB owner; enum, require/verify-full S/P | S/P blocked |
| DATABASE_MAX_CONNECTIONS | Pool bound | O/O/O/O | Non-secret config | Technical; 1–50 | Safe default 10 |
| DATABASE_CONNECTION_TIMEOUT_MS | Connect bound | O/O/O/O | Non-secret config | Technical; 500–30000 | Safe default 5000 |
| DATABASE_QUERY_TIMEOUT_MS | Query bound | O/O/O/O | Non-secret config | Technical; 1000–120000 | Safe default 15000 |
| DATABASE_TRANSACTION_TIMEOUT_MS | Transaction bound | O/O/O/O | Non-secret config | Technical; 1000–300000 | Safe default 30000 |
| SESSION_SECRET / _PREVIOUS | Session integrity/rotation | O/O/R/R | Secret store | Security; ≥32, no placeholder | S/P blocked; previous optional |
| MEDIA_URL_SIGNING_SECRET / _PREVIOUS | Signed evidence URLs | O/O/R/R | Secret store | Security/storage; ≥32 | S/P blocked; reads unavailable |
| BIOMETRIC_TEMPLATE_ENCRYPTION_KEY | Template encryption | O/R/R/R | Secret store | Security/privacy; validated key material | S/P blocked; biometric feature unavailable |
| BIOMETRIC_SIMULATOR_APPROVED_TEST_ONLY / BIOMETRIC_SIMULATOR_ISOLATED | Test-only biometric simulator approvals | O/O/—/— | Non-secret test approval | Engineering; must be unset in S/P | Simulator refused |
| BACKUP_MANIFEST_ENCRYPTION_KEY | AES-256-GCM encryption of customer backup manifests | O/O/O*/O* | Secret store | Security/DB owner; base64 decoding to exactly 32 bytes; dedicated key; rotation plan required | Manifests recorded as unencrypted. `O*`: required before any real backup delivery provider is enabled. |
| JOB_SCHEDULER_TOKEN / _PREVIOUS | Job authentication | O/O/R/R | Secret store | Operations/security; ≥32 S/P | Jobs fail closed |
| STORAGE_PROVIDER | Evidence adapter | O/R/R/R | Non-secret config | Technical; local/r2 | Defaults local; forbidden S/P |
| STORAGE_LOCAL_PATH | Dev/test private path | O/O/—/— | Local config | Developer; contained path | Local adapter unavailable if invalid |
| R2_ACCOUNT_ID | S3-compatible account | O/O/R*/R* | Secret/config manager | Storage owner; nonempty when r2 | Storage blocked |
| R2_ACCESS_KEY_ID | Storage credential ID | O/O/R*/R* | Secret store | Storage owner; rotate/revoke | Storage blocked |
| R2_SECRET_ACCESS_KEY | Storage credential | O/O/R*/R* | Secret store | Storage owner; rotate/revoke | Storage blocked |
| R2_BUCKET_NAME | Private bucket | O/O/R*/R* | Config manager | Storage owner; approved private bucket | Storage blocked |
| S3_BUCKET | AWS S3 evidence bucket | O/O/R†/R† | Config manager | Storage owner; approved private bucket | Storage blocked |
| S3_REGION | S3 region (falls back to `AWS_REGION`, then `af-south-1`) | O/O/O/O | Non-secret config | Storage owner | Defaults to `af-south-1` |
| S3_KMS_KEY_ID | Customer-managed KMS key for evidence objects | O/O/O/R† | Config manager | Security/storage; key ARN or ID | Production blocked; SSE-S3 used outside production |
| S3_ENDPOINT / S3_ACCESS_KEY_ID / S3_SECRET_ACCESS_KEY | S3-compatible local test target only (MinIO/LocalStack) | O/O/—/— | Local config / local secret | Engineering; **must be empty** in S/P (validation rejects them) | Credentials come from the IAM task role |
| PAYMENT_PROVIDER | Billing adapter | O/R/R/R | Non-secret config | Finance/technical; enum | Defaults noop; external staging rejected; mock production rejected |
| PAYFAST_MERCHANT_ID / PAYFAST_MERCHANT_KEY | PayFast merchant identity | —/O/R/R | **Secret** — never in the repo | Finance; provider-issued | Absent = honest no-op; sandbox values are not live credentials |
| PAYFAST_PASSPHRASE | PayFast signature passphrase | —/O/R/R | **Secret** — never in the repo | Finance; provider-issued | Required for live and for the API; signs every request |
| PAYFAST_MODE | sandbox / live | —/O/R/R | Non-secret config | Finance; enum | `live` refused unless APP_ENV=production |
| BILLING_EMAIL_PROVIDER | Invoice email | O/R/R/R | Non-secret config | Product/privacy; enum | Defaults noop; no delivery |
| PASSWORD_RESET_DELIVERY | Password-reset links | O/O/R/R | Non-secret config | Security; enum | Defaults noop; `dev-console` refused in production; no-op reports non-delivery, never fakes it |
| INVESTIGATION_NOTIFICATION_PROVIDER | Case notification | O/O/R/R | Non-secret config | Product/privacy; enum | Defaults noop; no delivery |
| AUDITOR_INVITATION_PROVIDER | Auditor invitations | O/O/R/R | Non-secret config | Security/privacy; enum | Defaults noop; no delivery |
| RETENTION_NOTIFICATION_PROVIDER | Retention notices | O/O/R/R | Non-secret config | Privacy/ops; enum | Defaults noop; no delivery |
| DOCUMENT_EXPIRY_NOTIFICATION_PROVIDER | Document expiry reminders | O/O/O/O | Non-secret config | Product/ops; `dev-console` (non-production) or unset | No-op: records not sent, never marked delivered |
| WHATSAPP_NOTIFICATION_PROVIDER | WhatsApp notifications | O/O/O/O | Non-secret config | Product/privacy; `dev-console` (non-production) or unset | No-op: records not sent, not metered |
| BACKUP_DESTINATION_PROVIDER | Customer-owned backup delivery | O/O/O/O | Non-secret config | DB owner; `dev-console` (non-production) or unset | No-op: transfers recorded FAILED |
| DOCUMENT_INTELLIGENCE_PROVIDER | Document classification/extraction (OCR) | O/O/O/O | Non-secret config | Product; `synthetic` or unset | Synthetic outside production; production and any other value use the no-op provider (extracts nothing). No real adapter exists. |
| TELEMATICS_PROVIDER | Tracker adapter | O/R/R/R | Non-secret config | Technical/product; enum | Defaults disabled; synthetic/mock production rejected |
| TRACKER_CTRACK_API_KEY / TRACKER_NETSTAR_API_KEY / TRACKER_MIX_POWERFLEET_API_KEY / TRACKER_CARTRACK_API_KEY / TRACKER_TRACKER_API_KEY / TRACKER_CUSTOM_API_KEY | Presence marks a real tracker provider's credentials as configured | O/O/O/O | Secret store | Technical/security; per provider; never read client-side | Provider shown as not configured. No real adapter consumes these yet. |
| MONITORING_PROVIDER | Observability adapter | O/O/R/R | Non-secret config | Security/ops; enum | Defaults disabled; staging readiness blocked |
| EMAIL_REQUIRED | Production feature gate | O/O/O/O | Non-secret approval config | Product; boolean | False keeps no-op acceptable |
| PAYMENTS_REQUIRED | Production feature gate | O/O/O/O | Non-secret approval config | Finance; boolean | False keeps billing disabled |
| TRACKER_REQUIRED | Production feature gate | O/O/O/O | Non-secret approval config | Product; boolean | False keeps tracking disabled |
| DEPLOYMENT_TARGET | Approved target reference | O/O/R/R | Non-secret evidence ref | Release owner; nonempty | Readiness blocked/manual |
| BACKUP_STRATEGY | Approved backup reference | O/O/R/R | Non-secret evidence ref | DB owner | Readiness blocked/manual |
| BACKUP_LAST_RESTORE_TEST_AT | Restore evidence time | O/O/R/R | Non-secret evidence ref | DB owner; approved timestamp/ref | Readiness blocked/manual |
| INFORMATION_OFFICER_CONFIRMED | IO decision flag | O/O/O/R | Non-secret approval | IO; boolean + external evidence | Production manual blocker |
| PAIA_MANUAL_CONFIRMED | PAIA decision flag | O/O/O/R | Non-secret approval | IO/legal | Production manual blocker |
| PILOT_APPROVED | Pilot approval flag | O/O/O/R | Non-secret approval | Pilot owner | Pilot readiness blocked |
| PILOT_SUPPORT_OWNER | Support owner reference | O/O/R/R | Non-secret config | Operations | Pilot/staging blocked |
| DEMO_SELF_SERVICE_ENABLED | Self-service demonstration registration | O/O/O/— | Non-secret approval config | Product; boolean | Default `false`; must not be enabled in production |
| DEMO_ENVIRONMENT_APPROVED | Approves a staging environment as a demonstration environment | O/O/O/— | Non-secret approval config | Product/release owner; boolean | Default `false` |
| DEMO_SEED_PASSWORD | Password for synthetic pilot seed users | O/O/—/— | Local secret | Developer; ≥ 12 characters when supplied; never reused | Seeder assigns an unrevealed random credential; never set on a pilot/production service |
| STAGING_APPROVED_COMMIT | Reviewed commit hash | —/—/R/— | Non-secret release evidence | Release owner; 7–40 hex | Staging blocked |
| STAGING_RELEASE_APPROVED | Release approval | —/—/R/— | Non-secret approval | Release owner; boolean + external evidence | Staging blocked |
| STAGING_ROLLBACK_OWNER | Named/controlled owner ref | —/—/R/— | Non-secret config | Operations | Staging blocked |
| STAGING_SYNTHETIC_DATA_CONFIRMED | Synthetic-only assertion | —/—/R/— | Non-secret approval | Privacy/UAT | Staging blocked |
| STAGING_EXTERNAL_EMAIL_DISABLED | No external delivery assertion | —/—/R/— | Non-secret approval | Product/privacy | Staging blocked |
| STAGING_PAYMENT_DISABLED_OR_SANDBOX | Billing isolation assertion | —/—/R/— | Non-secret approval | Finance | Staging blocked |
| STAGING_TRACKER_SANDBOX_ISOLATED | Tracker isolation assertion | —/—/R/— | Non-secret approval | Technical/security | Staging blocked |

Framework and operator-only process variables are also inventoried: `NODE_ENV` and `NEXT_RUNTIME` are
set/managed by Next.js; `PORT` and `HOSTNAME` are non-secret container runtime bindings; `CI` is a
non-secret test-runner switch; `ComSpec` is the Windows shell path inherited by the local seed wrapper;
`JOB_CLI_BASE_URL` is an optional local/controlled job-runner target (loopback default); and
`SEED_SUPPRESS_CREDENTIAL_OUTPUT` is a non-secret automation safety flag. None is an application secret,
none should be prefixed `NEXT_PUBLIC_`, and operator tooling must not use them to weaken `APP_ENV` policy.

Also operator/host-only, never set on a deployed service (added 2026-09-15 after a full scan of `src`, `scripts`, `prisma` and `apps/mobile` for variables read by code):
- `ALLOW_SEED_NON_LOCALHOST`: seed-guard override; **never** for pilot or production databases.
- `INTERNAL_PILOT_EVIDENCE_DIR`: internal pilot readiness evidence folder.
- `PHASE17A_GATE_RUN`: set internally by the Phase 17A gate script.
- Live synthetic demo tooling, demo environment only:
  - targets and run inputs: `LIVE_DEMO_BASE_URL`, `LIVE_DEMO_APP_URL`, `LIVE_DEMO_RUN_ID`, `LIVE_DEMO_CREDENTIAL_FILE`;
  - confirmations: `LIVE_DEMO_MEDIA_CONFIRMATION`, `LIVE_SYNTHETIC_DEMO_CONFIRMATION`, `LIVE_SYNTHETIC_DEMO_CLEANUP_CONFIRMATION`, `LIVE_SYNTHETIC_DEMO_CREDENTIAL_ROTATION_CONFIRMATION`.
- `MOBILE_APP_ID` and `MOBILE_NATIVE_ENV`: Capacitor native build inputs on the build machine.
- `ANDROID_HOME` and `LOCALAPPDATA`: Android/Windows toolchain locations.
- `AWS_REGION`: set by the AWS runtime; used only as the S3 region fallback.
- `RENDER_GIT_COMMIT`: set by Render.
- `DATABASE_URL` and `APP_BASE_URL`: also read from the operator shell by `scripts/bootstrap-platform-admin.ts`, which deliberately does not load `.env` (`docs/pilot/PILOT_BOOTSTRAP_AND_IMPORT.md`).

The Core Terraform job-runner task (outside this repository) additionally uses `FLEET_BASE_URL`, `JOB_NAME` and `JOB_PATH`. Those live only in the runner task, not the application.

`R*` applies when `STORAGE_PROVIDER=r2`; `R†` applies when `STORAGE_PROVIDER=s3`. `MOBILE_PASSWORD_AUTH_ENABLED` is `R*` when the pilot uses the mobile app, and `BACKUP_MANIFEST_ENCRYPTION_KEY` is `O*` until a real backup delivery provider is enabled. Provider-specific credentials are intentionally absent until an adapter is approved; add their names/classification/rotation rules only from official adapter requirements, never by guessing.

Checks: `.env.example` contains names only; `.env*` is ignored except the committed blank/test example policy; `npm run security:scan` detects staged environment/secrets; runtime validation rejects placeholder secrets and development providers/targets in staging/production; pilot mutation commands accept only named loopback dev/test databases; email and payment default no-op; tracking defaults disabled outside local dev/test; structured logs are redacted. Run `npm run staging:check` and `npm run production:check`; non-zero is expected until approvals/providers exist.
