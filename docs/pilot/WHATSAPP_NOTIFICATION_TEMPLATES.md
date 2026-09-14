# WhatsApp Notification Templates — Production Drafts

| | |
|---|---|
| Prepared | 2026-09-14, against commit `6ae53c5` |
| Status | **Drafts for submission.** No WhatsApp Business provider or BSP is connected. No template has been submitted to or approved by Meta. No message is delivered by the current build. |
| Verification | Category names, opt-in fields and current message bodies were read from source: `prisma/schema.prisma` (`TenantWhatsAppPreference`, `WhatsAppNotificationRecord`), `src/lib/notifications/tenant-wide-notices.ts`, `src/lib/notifications/whatsapp-provider.ts`, `src/lib/repositories/whatsapp-notification-repository.ts`. WhatsApp platform rules below are **Likely** (general knowledge of the WhatsApp Business Platform) and must be re-checked against Meta's and the chosen BSP's current documentation at submission time. |

## 1. How WhatsApp works in the current build (Verified)

- **One destination per tenant:** `TenantWhatsAppPreference.phoneNumber` (the company's business number), with `optedIn` defaulting to `false`. Messages are not sent to individual users.
- **Two gates per category.** A category is only generated when it is in the tenant's `enabledCategories` (business preference, all 9 categories by default) **and** in `approvedTemplateCategories` (platform capability gate, **empty by default**).
- **Categories:** `DOCUMENT_EXPIRING`, `OVERDUE_RETURN`, `MOVEMENT_AWAITING_APPROVAL`, `VEHICLE_POLICY_VIOLATION`, `TRACKER_UNAVAILABLE`, `GOVERNANCE_INDICATOR`, `VEHICLE_DEFECT`, `INVESTIGATION_ASSIGNED`, `UNEXPECTED_STOP`.
- **Idempotent:** one record per tenant + notice key, so a notice is never sent twice.
- **Retries and metering:** failed sends retry with bounded backoff. Usage is metered as the count of `SENT` records per period against the platform allowance (default 200/month).
- **Provider interface:** `WhatsAppNotificationProvider.send({ tenantId, phoneNumber, category, body })` carries a **plain text body only**. There is no template name, language or parameter list.
- **Providers available:** `DevConsoleWhatsAppProvider` (logs with a masked phone number, non-production only) and `NoOpWhatsAppProvider`.

### Activation blockers found in code

| # | Finding | Why it matters | Required before activation |
|---|---|---|---|
| W1 | Business-initiated WhatsApp messages require **approved templates with parameters**, but the provider interface only passes a free-text `body`. | A real adapter cannot send the templates below without a category → template-name + parameter mapping. | Extend the message payload to carry template name, language and ordered parameters. Build it from the notice's structured data, not by parsing the body string. |
| W2 | `NoOpWhatsAppProvider.send()` returns `delivered: true`, so the record becomes `SENT` **and is metered**. It is the default provider whenever none is configured, including production. | Latent today, because `approvedTemplateCategories` is empty. If a category is marked approved before a real provider is connected, customers would see WhatsApp "sent" and usage consumed while nothing was delivered. | Never populate `approvedTemplateCategories` until a real adapter is live. Change NoOp to report not-delivered or skipped. |
| W3 | `SENT` is recorded at provider acceptance. No delivery-status webhook (delivered/read/failed) is handled. | "Sent" ≠ "delivered to handset". | Add status-webhook handling or label the state "accepted by provider". |
| W4 | No inbound-message handling. | A reply such as "STOP" is not processed. | Do not promise reply-to-opt-out. Opt-out is via Admin → WhatsApp preferences. |

## 2. Content rules applied to every template

1. **Utility category only.** These are transactional operational alerts. No promotional wording, offers or marketing links, which can cause Meta to recategorise or reject a template.
2. **Minimum necessary data (POPIA):**
   - **Allowed:** vehicle registration or fleet number, movement reference code, document type, local date/time, site name, a short neutral reason label.
   - **Never:** ID numbers, full driver names, licence numbers, raw GPS coordinates, photos, investigation details, exception free-text descriptions or monetary values.
3. **Neutral language.** Say "requires review" and "was detected". Never "violation by driver", "negligent" or "theft". Tracker unavailability is explicitly not wrongdoing.
4. **No action inside WhatsApp.** Approvals, clearances and case work happen only in the access-controlled product. Buttons open the product and a login is required.
5. **Times** are formatted in the tenant time zone (default Africa/Johannesburg) as `DD Mon YYYY HH:mm`.
6. **Language:** English (`en`). Other languages are later additions.
7. **Footer (all templates):** `GenBridge Fleet · automated alert` (Likely within the footer length limit).
8. **Button (where shown):** URL button "Open in GenBridge" with a dynamic suffix set to the notice's existing `webDeepLink` path. The path contains an opaque record ID only.

## 3. Templates

Variables use WhatsApp's positional `{{n}}` form. `{{1}}` is always the tenant's company short name, so a business number shared by a group can tell companies apart.

### 3.1 `genbridge_document_expiring` — category `DOCUMENT_EXPIRING` (milestones 30/14/7/1)

Current in-product body (Verified): `<DOCUMENT TYPE> expires in <n> day(s).`

```
{{1}}: The {{2}} for {{3}} expires in {{4}} days, on {{5}}.
Please renew it and upload the new document in GenBridge before it expires.
```

| Var | Meaning | Source | Sample |
|---|---|---|---|
| {{1}} | Company short name | Tenant name | Acme Logistics |
| {{2}} | Document type label | `ComplianceDocument.documentType` (humanised) | vehicle licence |
| {{3}} | Subject | Vehicle registration, or driver **employee number** (never name) | CA 123-456 |
| {{4}} | Days remaining | Milestone | 14 |
| {{5}} | Expiry date | Tenant local date | 28 Sep 2026 |

Button: Open in GenBridge → `/admin/documents/...`

### 3.2 `genbridge_document_expired` — category `DOCUMENT_EXPIRING` (milestone 0)

```
{{1}}: The {{2}} for {{3}} expired on {{4}}.
Depending on your company rules, this may require supervisor approval or block gate clearance until a valid document is uploaded.
```

Samples: Acme Logistics · driver licence · employee 10442 · 14 Sep 2026.

### 3.3 `genbridge_approval_required` — category `MOVEMENT_AWAITING_APPROVAL`

Current body (Verified): `Movement <ref> requires an authorized decision.`

```
{{1}}: Movement {{2}} for vehicle {{3}} is waiting for approval.
Planned departure: {{4}} from {{5}}.
An authorised approver must review it in GenBridge.
```

Samples: Acme Logistics · MV-2026-00412 · CA 123-456 · 14 Sep 2026 07:30 · Midrand Depot.

### 3.4 `genbridge_overdue_return` — category `OVERDUE_RETURN`

Current body (Verified): `Movement <ref> is past its expected return time.`

```
{{1}}: Movement {{2}} for vehicle {{3}} has not returned.
Expected back at {{4}} by {{5}}.
Please confirm the vehicle's status in GenBridge.
```

Samples: Acme Logistics · MV-2026-00412 · CA 123-456 · Midrand Depot · 14 Sep 2026 17:00.

### 3.5 `genbridge_vehicle_review_required` — category `VEHICLE_POLICY_VIOLATION` (serious tracker/gate mismatch, unauthorised movement)

```
{{1}}: Vehicle {{2}} requires review.
Detected: {{3}} at {{4}}.
This is an automated check based on tracking and gate records; please review the details in GenBridge.
```

| {{3}} allowed values (neutral labels) |
|---|
| movement without an approved trip |
| tracker and gate records do not match |
| vehicle outside approved locations |

Samples: Acme Logistics · CA 123-456 · movement without an approved trip · 14 Sep 2026 22:14.

### 3.6 `genbridge_unexpected_stop` — category `UNEXPECTED_STOP`

```
{{1}}: Vehicle {{2}} has been stopped for {{3}} minutes during an active trip ({{4}}).
Detected at {{5}}. Location details are available in the GenBridge Fleet Map.
```

Samples: Acme Logistics · CA 123-456 · 25 · MV-2026-00412 · 14 Sep 2026 11:42. Location is deliberately excluded from the message.

### 3.7 `genbridge_vehicle_defect` — category `VEHICLE_DEFECT` (defect / block)

Current body (Verified): `<REG>: failed inspection item "<label>".`

```
{{1}}: Vehicle {{2}} did not pass the gate check "{{3}}" at {{4}} ({{5}}).
Current status: {{6}}.
```

| {{6}} allowed values |
|---|
| awaiting supervisor review |
| held at the gate |
| locked out for workshop |
| cleared with an observation |

Samples: Acme Logistics · CA 123-456 · Tyres visually safe · Midrand Depot Gate 1 · 14 Sep 2026 07:41 · awaiting supervisor review.

### 3.8 `genbridge_tracker_unavailable` — category `TRACKER_UNAVAILABLE`

Current body (Verified): `Tracker availability for <REG> requires review; unavailability is not wrongdoing.`

```
{{1}}: Tracking data for vehicle {{2}} has not been received since {{3}}.
This is usually a device, power or network issue and does not indicate wrongdoing.
```

Samples: Acme Logistics · CA 123-456 · 14 Sep 2026 03:10. **Pilot recommendation: keep this category off WhatsApp** (see `PILOT_CONFIGURATION_DEFAULTS.md` §9).

### 3.9 `genbridge_driving_risk_review` — category `GOVERNANCE_INDICATOR` (serious driving-risk event)

Current body (Verified): the indicator title.

```
{{1}}: A driving-risk review was flagged for vehicle {{2}}: {{3}}, {{4}} times in the last {{5}} days.
This is a prompt for review, not a finding against any person.
```

| {{3}} allowed values |
|---|
| speed above the company threshold |
| extended idling |
| driving outside operating hours |

Samples: Acme Logistics · CA 123-456 · speed above the company threshold · 4 · 14. **Pilot recommendation: in-app only.** Send only HIGH-severity indicators if enabled later; per-severity routing does not exist today (W5 below).

### 3.10 `genbridge_investigation_update` — category `INVESTIGATION_ASSIGNED`

Current body (Verified): `<case number>: <title>.` The title must **not** be sent over WhatsApp.

```
{{1}}: There is an update on investigation case {{2}}.
Details are available only to authorised users in GenBridge.
```

Samples: Acme Logistics · INV-2026-0031. **Pilot recommendation: do not enable.** WhatsApp goes to a shared business number, not the assigned investigator.

## 4. Additional gaps to decide before production

| # | Gap | Recommendation |
|---|---|---|
| W5 | Routing is per category only: no per-severity, per-milestone, per-site, per-user routing and no quiet hours | Accept for pilot with the restricted category list. Plan per-severity routing before wider rollout. |
| W6 | One tenant number only | Accept for pilot; the customer nominates a monitored operations number |
| W7 | Opt-in evidence is `optedIn` + `configuredByUserId` + `updatedAt` only | Also store the signed written opt-in outside the product (onboarding checklist 10.2) |
| W8 | Pricing | Obtain the BSP's current per-message pricing for Utility templates in South Africa and compare with the 200 message/month allowance before activation |

## 5. Activation checklist

| # | Step | Owner | Status |
|---|---|---|---|
| 1 | Select a provider: Meta WhatsApp Cloud API directly, or a BSP | GenBridge | |
| 2 | Meta Business verification for GenBridge; approved display name | GenBridge | |
| 3 | Dedicated sending number registered for the WhatsApp Business Platform (not in use on the consumer WhatsApp app) | GenBridge | |
| 4 | Submit templates 3.1–3.9 (not 3.10 for pilot) with the sample values above; record approval IDs and dates | GenBridge | |
| 5 | Fix W1 (template payload) and W2 (NoOp must not report delivered) | Engineering | |
| 6 | Build and test the real adapter; add a new `WHATSAPP_NOTIFICATION_PROVIDER` value; credentials in the secret manager | Engineering | |
| 7 | Schedule `whatsapp.generateNotifications` and `whatsapp.deliverNotifications` jobs | Operations | |
| 8 | Set `approvedTemplateCategories` for the tenant **only** to categories with approved templates **and** a live adapter | Platform Administrator | |
| 9 | Customer written opt-in received; tenant enables categories per `PILOT_CONFIGURATION_DEFAULTS.md` §9 | Customer | |
| 10 | Staging test to a GenBridge-owned test number for each template; verify no personal data beyond §2 appears | GenBridge | |
