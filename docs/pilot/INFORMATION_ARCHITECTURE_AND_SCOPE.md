# Information architecture and pre-pilot scope

**Date:** 2026-09-17

Two questions this answers: where does each person go, and what are we deliberately not
building before the pilot.

---

## 1. One platform, one mobile codebase

There is **one web application** and **one mobile codebase**. "Owner App" and "Staff App" are
presentations of the same build, selected by capability flags derived from the signed-in user's
permissions (`src/lib/mobile/bootstrap.ts`) — not separate applications, not separate
repositories, not separate release trains.

That decision is load-bearing: a second mobile app would double the release surface, the
signing, the store submissions and the security review, for personas that differ by a few
screens.

| Capability flag | Turned on by | What it adds |
|---|---|---|
| `guard` | `gateEvent:VIEW` + `CREATE` + `EDIT` | Gate queue, identity, guided inspection, evidence, decisions |
| `ownerOverview` | `governanceAnalytics:VIEW` or `movement:APPROVE` | Fleet status, exceptions, indicators, tracker health |
| `approvals` | any approval permission | Approval queues |
| `driverSelfService` | `driverSelfService:VIEW` | "My day" — the driver's own vehicle and jobs, read-only |
| `investigations` / `confidentialInvestigations` | investigation permissions | Case visibility, tiered |

A user with none of these still gets notifications and their profile. A user with several sees
several — a supervisor who also stands at a gate is one account, not two.

---

## 2. Entry route per persona

The rule: **day-to-day operational work does not live under `/admin/*`.** `/admin/*` is for
configuring the company. Operators get their own front door.

| Persona | Web entry | Mobile |
|---|---|---|
| Owner / Executive | `/dashboard` | Overview tab |
| Dispatcher | **`/dispatch`** (moved 2026-09-17; `/admin/movements` redirects) | — (deferred, see §3) |
| Gate officer | `/gate`, then `/gate/events/[id]` | Gate tab |
| Supervisor / approver | `/dashboard` → approvals; `/gate/events/[id]` for escalations | Overview + approvals |
| Driver | — (no web surface by design) | **"My day" tab** |
| Administrator | `/admin/*` | — |
| Accountant | `/admin/billing`, `/admin/usage` | — |
| Investigator | `/investigations` | Investigations tab |

The driver deliberately has no web surface. A driver needs one screen at the start of a shift,
on a phone; a web login would be a second credential to manage for no added capability.

---

## 3. Deliberately NOT built before the pilot

Each of these is a real request that has been consciously deferred. The reason is the same in
every case: the pilot is meant to prove the governance loop — authorise, gate, inspect,
reconcile, investigate — and each item below adds surface area that the loop does not need.

| Not building | Why not, before the pilot |
|---|---|
| Full maintenance / service module | Service records already fit `ComplianceDocument` (`SERVICE_INVOICE`). A scheduling and workshop module is a product in its own right. |
| Fuel module | Same: fuel receipts fit the existing document model; fuel analytics needs data the pilot has not produced yet. |
| Tyre rotation history | Tyre *position config* and tyre inspection exist. Rotation history is a maintenance feature, deferred with maintenance. |
| Report builder | Fixed, purposeful reports exist. A general builder invites reports nobody can interpret and queries nobody has bounded. |
| Scheduled report email | No production email provider is configured. Building the schedule before the delivery is building a pipe to nowhere. |
| Full mobile fleet map | No live tracker adapter exists (see §4). A map of synthetic positions on a phone is worse than no map. |
| Driver-performed governance inspection | The governance value of the gate check is that someone **other than the driver** performs it. Letting the driver do it removes the control. |
| Automatic transfer-overage billing | Transfer is not metered. Billing for an unmeasured quantity is billing for a guess. |
| Large AWS migration | The pilot runs on Render + Supabase + R2. AWS is the growth path, not the pilot path. |
| Speculative tracker integrations | Build the adapter the pilot customer's provider actually needs, once we know which it is. |

If one of these becomes a pilot blocker, that is new information and the decision should be
revisited explicitly — not worked around by half-building it.

---

## 4. Tracker boundary (Phase 6 confirmation)

Verified by inspection on 2026-09-17, no code change needed:

- Interfaces are provider-neutral (`TelematicsProvider`), with disabled / mock / synthetic
  implementations and no vendor assumptions in the governance code.
- The runtime config **refuses** `mock` or `synthetic` telematics in production
  (`runtime-config-core.ts`), so synthetic positions cannot reach a production tenant.
- Synthetic data is labelled as synthetic wherever it surfaces — the Owner app shows a
  "Synthetic tracker data present" badge, and tracker summaries carry `isSynthetic`.
- Freshness is reported honestly (`LIVE` / `FRESH` / `STALE` / `UNAVAILABLE` / `UNKNOWN`) rather
  than defaulted to something reassuring.

**No live telematics integration exists.** Connecting one is an EXTERNAL BLOCKER: it needs the
customer's provider choice and their API credentials. Tracker hardware, tracker subscriptions
and tracker API data-access charges are the customer's own cost, paid directly to Ctrack,
Netstar or Powerfleet-MiX — never re-billed through GenBridge.

---

## 5. Storage and transfer (Phase 5 confirmation)

Verified by inspection on 2026-09-17, no code change needed:

- 25 GB included storage and 100 GB included monthly transfer are unchanged by the pricing
  update, and come from configurable settings rather than constants in application logic.
- The warning ladder is 70 / 85 / 95 / 100% (`classifyUsageWarningLevel`), and **100% is a
  warning, never a hard stop** — no operational action anywhere is blocked by usage.
- Transfer is honestly reported as unavailable, because nothing measures bytes transferred.
  Transfer overage is therefore **not billed** — see `BILLING_AND_SUBSCRIPTIONS.md`.
- Evidence policy is unchanged: `ON_PROBLEM` by default, so a routine PASS never demands a photo
  and no routine video is mandatory. Gate safety operations are never blocked by a storage
  figure.
