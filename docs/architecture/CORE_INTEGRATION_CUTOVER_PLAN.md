# Fleet → GenBridge Core Integration and Cutover Plan

| | |
|---|---|
| Prepared | 2026-09-14. Fleet commit after `d31e1c9`; Core at `7ec6a91` |
| Audience | Engineers who will move Fleet onto Core after the pilot; founder approving the sequence |
| Decision in force | **Pilot Customer #1 runs on Fleet's own identity, tenancy, RBAC and billing. Core adoption happens after the pilot** (founder, 2026-09-14). This follows the decision pack's anti-blocking rule (Part 1.6): the pilot does not wait on Core. |
| Consequence | Pilot exit-gate items 1–3 (Fleet on Core identity, tenancy and RBAC) are **DEFERRED — FOUNDER DECISION**, not failed |
| Built now | The tenant ↔ Core organisation link (§3). Everything else here is a plan. |

## 1. Current state

| Capability | Fleet today (Verified in source) | Core today (Verified in source) | Gap blocking adoption |
|---|---|---|---|
| Identity | bcryptjs password hashes; opaque SHA-256-hashed revocable sessions (cookie on web, bearer on native) | argon2id hashes; opaque `gb_session` cookie sessions; `/v1/auth/me`, sessions, devices, identities, TOTP enrolment | Hash formats differ; **Core has no bearer-token or service-to-service auth** for the Fleet mobile app or Fleet's server |
| Tenancy | `Tenant` (cuid ids), platform tenant slug `platform` | `orgs.organisations` (UUIDs), memberships, invites, `orgs.product_subscriptions` | Id spaces differ → the link in §3 |
| RBAC | resource:action permissions; 9 tenant roles; platform permissions only for platform roles | `rbac` roles/permissions; `/v1/org/roles`; disjoint `platform.*` scope | Permission vocabularies differ; a mapping is needed |
| Audit | Fleet `AuditLog` (tenant-scoped, before/after values) | `audit` module; `/v1/org/audit`, `/v1/platform/audit` | No write API for an external product |
| Billing | Full Fleet invoicing: pricing agreements, billable-vehicle snapshots, invoices, PDFs, VAT | `billing` (products, plans, plan entitlements, subscriptions, dunning), `/v1/org/billing/*` | Core cannot yet receive Fleet's vehicle count |
| Entitlements | Implicit (no plan gating in V1) | `billing.plan_entitlements`, `config.module_entitlements` | **No entitlement-check HTTP route** |
| Usage metering | Billable-vehicle snapshots, storage usage summaries | `metering.meter_definitions` (a billable meter must belong to a product), `usage_events`, rating; `/v1/org/metering/meters` | **No usage-ingest API for an external product** |
| Notifications | In-app, email (noop), WhatsApp channel (not live) | `comms` gateway, WhatsApp webhook | Fleet would call Core comms; no send API exposed to products yet |
| Documents / OCR | `DocumentExtraction`, synthetic provider, human confirmation | `documents` module with provider abstraction | No external ingest API |
| Evidence storage | Own provider layer (`local`/`r2`/`s3`) | Core documents bucket | **Stays Fleet-owned**: separate bucket and KMS key (`fleet.tf`) |

## 2. Principles for the cutover

1. **Extraction, not rewrite** (ADR-028). Fleet's domain (gates, movements, reconciliation, evidence, investigations) stays in Fleet.
2. **Expand, then contract** (ADR-027). Each capability runs Fleet-local and Core-backed side by side behind a seam, is compared, then switched, and only then are Fleet's own tables retired.
3. **The browser never names the tenant.** Fleet resolves tenant and Core organisation server-side from the authenticated session and the link table; request bodies are never trusted for either.
4. **One capability at a time**, each with its own rollback, in the order in §5.
5. **Tenant isolation tests carry over.** Fleet's cross-tenant suite must pass against every Core-backed adapter before its switch.

## 3. Built now: tenant ↔ Core organisation link

| Item | Detail |
|---|---|
| Table | `tenant_platform_links` (migration `20260914200000_tenant_platform_links`, additive only) |
| Shape | `tenantId` unique → `tenants.id` (cascade); `coreOrganisationId` unique UUID; `linkedByUserId`; `linkedAt` |
| Repository | `src/lib/repositories/tenant-platform-link-repository.ts`: `getTenantPlatformLink` (`platformTenant:VIEW`), `linkTenantToCoreOrganisation` and `unlinkTenantFromCoreOrganisation` (`platformTenant:CONFIGURE`; unlink needs a reason) |
| Guarantees (tested, 8 DB tests) | Platform permission required (a customer tenant's own administrator is refused); unknown tenant and the platform tenant refused; UUID only; one link per tenant and per organisation, including under two concurrent link attempts; link and unlink audited, the unlink with the removed organisation id |
| Used by | Nothing yet. No UI or API route exposes it. Nothing authorises through it. |

## 4. Seams to introduce at cutover (design, not built)

Fleet code calls these interfaces. Each has a Fleet-local implementation that wraps today's code, and a Core-backed implementation added when Core exposes the matching API. Kept as design until then, so no dead code ships.

```ts
// src/lib/platform/ports.ts (future)
export interface PlatformIdentity {
  /** Resolves the acting user from the request. Local: Fleet session. Core: validates a Core session or short-lived token. */
  authenticate(request: Request): Promise<{ fleetUserId: string; tenantId: string } | null>;
  revokeSessions(fleetUserId: string): Promise<void>;
}
export interface PlatformTenancy {
  /** Server-side only; never from request input. */
  coreOrganisationIdFor(tenantId: string): Promise<string | null>; // reads tenant_platform_links
}
export interface PlatformAuthorization {
  can(session: { fleetUserId: string; tenantId: string }, resource: string, action: string): Promise<boolean>;
}
export interface PlatformAudit {
  record(event: { tenantId: string; actorUserId: string | null; action: string; entityType: string; entityId: string; before?: unknown; after?: unknown }): Promise<void>;
}
export interface PlatformEntitlements {
  isEnabled(tenantId: string, feature: string): Promise<boolean>; // fail-open only for safety-critical gate workflows
}
export interface PlatformUsageMeter {
  /** Idempotent per (tenant, meter, period). */
  report(input: { tenantId: string; meter: "fleet.active_vehicles" | "fleet.active_users" | "fleet.storage_bytes"; periodStart: Date; quantity: number; idempotencyKey: string }): Promise<void>;
}
export interface PlatformNotifications {
  send(input: { tenantId: string; recipientUserId: string; template: string; variables: Record<string, string> }): Promise<void>;
}
```

## 5. Sequence

| Phase | What | Needs from Core | Fleet change | Switch criterion | Rollback |
|---|---|---|---|---|---|
| 0 (done) | Tenant ↔ organisation link | — | Table and repository (§3) | — | Drop the unused table |
| 1 | Register the Fleet product in Core | `billing.products` row for Fleet; meters `fleet.active_vehicles` (billable), `fleet.active_users`, `fleet.storage_bytes` bound to it (a billable meter must belong to a product); plan at R3,999 base incl. 5 users, R129/vehicle, R79/extra user | none | Plan visible in Core | Deactivate plan |
| 2 | **Service-to-service auth** | A Core credential for Fleet's server: scoped to product `fleet`, rotatable, hashed at rest, short-lived tokens (ADR-007, ADR-030) | Secret in Secrets Manager | Token exchange works in staging | Revoke credential |
| 3 | Usage reporting (shadow) | Usage-ingest API: idempotent, product-scoped; organisation taken from the credential plus link, never from the payload alone | `PlatformUsageMeter` Core implementation; report monthly vehicle snapshots | Core-rated amounts equal Fleet invoices for 2 consecutive months | Stop reporting; Fleet invoices unchanged |
| 4 | Identity | Bearer-token support for native clients; bcrypt verify-and-rehash import (or a forced password reset); user id mapping | `PlatformIdentity` Core implementation; `user_platform_links`; dual-run in staging | Fleet cross-tenant and session-revocation suites pass on Core identity | Switch the seam back to local; Fleet sessions and hashes are untouched until contract |
| 5 | Tenancy and RBAC | Membership and role APIs; Fleet permission set as Core permission strings | Role mapping table (9 Fleet roles → Core roles); `PlatformAuthorization` Core implementation | Permission matrix tests identical on both implementations | Seam back to local |
| 6 | Entitlements | Entitlement-check API | `PlatformEntitlements`; gate only non-safety features | Entitlements match the plan | Seam back to local (everything enabled) |
| 7 | Billing switch | Core issues invoices from rated usage; dunning | Fleet stops issuing invoices; historical Fleet invoices stay read-only | One full cycle billed by Core, reconciled with Fleet's shadow calculation | Re-enable Fleet invoicing for the next cycle |
| 8 | Notifications, documents | Product-facing send and ingest APIs | Core implementations of the seams | Delivery and extraction parity in staging | Seam back to local |
| 9 | Contract | — | Remove Fleet password, session and role tables with expand-contract migrations, **after** a verified backup and a retention decision on historical audit rows | Nothing reads the old tables for 30 days | Restore from backup (planned, tested) |

Core work in phases 2, 3, 4 and 6 is new Core scope. Under the decision pack's scope freeze it must be scheduled as Wave 5 (Fleet first consumer) items, not added ad hoc.

## 6. Data-mapping decisions to make before phase 4

| # | Question | Options | Recommendation |
|---|---|---|---|
| C1 | Passwords | Import bcrypt hashes and rehash to argon2id on next login; or force a reset for everyone | Verify-and-rehash: no user disruption; needs a small, well-tested Core identity change |
| C2 | User ids in Fleet history | Rewrite Fleet foreign keys to Core ids; or keep Fleet user ids plus a mapping table | Keep ids plus mapping: no rewrite of audit and evidence history |
| C3 | Fleet `AuditLog` | Move to Core audit; or keep as the domain audit and send identity and organisation events to Core | Keep in Fleet: it is domain evidence, and moving it risks chain-of-custody questions |
| C4 | Platform administrators | Fleet platform tenant users → Core `platform.*` operators | Map explicitly; never auto-grant |
| C5 | Mobile sessions | Core bearer tokens; or Fleet keeps issuing native tokens backed by Core identity | Core bearer tokens once Core supports them (phase 4 prerequisite) |

## 7. Status against the Fleet V1 brief

| Brief item | Status |
|---|---|
| Identity adapter to Core | DEFERRED — FOUNDER DECISION (post-pilot; phase 4) |
| Tenancy adapter / tenant ↔ organisation mapping | Link COMPLETE (§3); adapter DEFERRED (phase 5) |
| RBAC adapter | DEFERRED — FOUNDER DECISION (phase 5) |
| Audit adapter | DEFERRED; recommendation C3 keeps Fleet audit |
| Documents / OCR adapter | DEFERRED (phase 8); Core lacks a product-facing ingest API |
| Notifications adapter | DEFERRED (phase 8); Core lacks a product-facing send API |
| Billing / entitlements / vehicle meter | DEFERRED (phases 1, 3, 6, 7); Core lacks usage-ingest and entitlement-check APIs |
