# Storage and Media Policy — Pilot V1

| | |
|---|---|
| Prepared | 2026-09-14, against commit `6ae53c5`; direct-upload, storage-backend, video-duration and pilot video rows updated 2026-09-15 against `811daca` |
| Status | Policy for Pilot Customer #1. Technical limits are **as implemented**. Customer-facing rules (§5) are recommendations for the customer to adopt. |
| Verification | Limits read from source: `src/lib/storage/media-categories.ts`, `src/lib/storage/image-compression.ts`, `src/lib/storage/video-compression.ts`, `src/lib/media/video-capture-policy.ts`, `src/lib/repositories/media-asset-repository.ts`, `src/lib/repositories/usage-summary-repository.ts`, `src/lib/repositories/retention-policy-repository.ts`, `prisma/schema.prisma`. Size estimates in §6 are **Derived** from stated assumptions, not measured. No runtime check was run while writing (host memory-constrained). |

## 1. Principles (V1 mandate, Phase 11)

1. Routine inspections produce **structured records**, not media.
2. **No mandatory routine video.** Photos and video are for problems, incidents, policy-required evidence and documents.
3. Images are compressed and resized; video duration and size are bounded.
4. Storage is metered per tenant, and oversized or repeated upload abuse is prevented.
5. Usage thresholds warn but **never stop safety-critical gate and evidence workflows**.
6. Uploads are validated server-side and isolated per tenant.

## 2. Accepted file types and upload limits (Verified)

| Kind | Accepted content types | Max upload size (before processing) |
|---|---|---|
| Image | `image/jpeg`, `image/png`, `image/webp`, `image/heic` | **25 MiB** (`MAX_IMAGE_BYTES`) |
| Video | `video/mp4`, `video/quicktime`, `video/webm` | **200 MiB** (`MAX_VIDEO_BYTES`) |
| Document | `application/pdf` | **25 MiB** (shares the image ceiling) |

Any other content type is rejected. Oversized files are rejected with a message stating the limit and the received size.

## 3. Processing

### 3.1 Images (Verified)

| Profile | Output | Max dimension | Quality |
|---|---|---|---|
| `standard` (default) | WebP | 1920 px, longest side, fit inside, **never upscaled** | 78 |
| `high-quality` | WebP | 1920 px | 82 |

A thumbnail is also generated for image previews.

### 3.2 Video

| Rule | Value | Status |
|---|---|---|
| Capture duration limit | **60 seconds** (small grace allowance for encoder timing) | Verified: enforced by the in-app capture component (`video-capture-policy.ts`). **The server does not check duration**; it enforces the 200 MiB size and the content type, so a video uploaded outside the capture flow is bounded by size only. |
| Upload size limit | 200 MiB | Verified |
| Target compression profile | 720p, H.264/MP4, 24–30 fps, 2,500 kbps standard / 6,000 kbps high-quality | **Defined but not applied.** Verified: the V1 video compression provider returns the original bytes (`transcoded: false`); no server-side transcoder (e.g. ffmpeg) is wired in. Videos are stored as uploaded. |

Because video is not transcoded in V1, **a single 60-second phone video can be tens to over a hundred megabytes** (§6). Use video sparingly.

### 3.3 Documents

PDFs are stored as uploaded. Document classification and extraction (OCR) use a **synthetic provider only** in V1, and every extracted value requires human confirmation.

## 4. Upload integrity, access and abuse controls (Verified)

| Control | Behaviour |
|---|---|
| Direct upload | The server side of presigned direct-to-storage upload exists, but **no web or mobile client uses it** (Verified). Pilot uploads go through the application. Since `d994249` every upload route reads the body with a running limit of **201 MiB** (largest file plus multipart overhead), refuses a larger declared size before reading (HTTP **413**), and processes at most **2 video-sized uploads at once per server process** (others get HTTP **503** with `Retry-After: 30`). Presigned confirmation refuses oversized objects from storage metadata before reading them (`2419103`). |
| Upload lifecycle | `PENDING` → `PROCESSING` → `READY`, or `FAILED`. Failed or incomplete uploads are removed by the daily `media.cleanupFailedUploads` job after a grace period. |
| Idempotency | Uploads carry an idempotency key, so a retried upload does not create a duplicate. |
| Rate limit | **200 uploads per user per 5 minutes** (server time). Exceeding it returns HTTP **429**. System-generated files with no acting user (e.g. invoice PDFs) are exempt. |
| Access | Media is read through signed, time-limited URLs (`MEDIA_URL_SIGNING_SECRET`). Links expire; another tenant's session cannot read the file. |
| Tenant isolation | Every media record is tenant-scoped. |
| Storage backends | `local` (development/test only; rejected in staging/production), `r2` (Cloudflare R2) and `s3` (AWS S3: tenant-prefixed random keys, SSE-KMS required in production, IAM-role credentials only). Each media record stores the backend that holds it, and since `2419103` every read, signed link, deletion and export link uses **that recorded backend**, so changing `STORAGE_PROVIDER` affects new uploads only. An unknown recorded backend, or an object key outside the record's tenant, is refused. Moving existing objects between backends follows `docs/architecture/AWS_MIGRATION_READINESS.md` §5 (copy, verify, switch per record); no helper for that exists yet. |

### Media categories (Verified)

`DRIVER_PORTRAIT`, `FACIAL_AUDIT`, `VEHICLE_INSPECTION_PHOTO`, `VEHICLE_INSPECTION_VIDEO`, `DAMAGE_EVIDENCE`, `CARGO_EVIDENCE`, `DELIVERY_DOCUMENT`, `INVESTIGATION_EVIDENCE`, `GENERATED_REPORT`, `OTHER_DOCUMENT`. Retention is configured per category (§8).

## 5. Evidence policy for pilot users (recommendation)

| Situation | Capture | Do not |
|---|---|---|
| Routine inspection, everything OK | **Nothing**; tap OK and enter readings | Take "just in case" photos |
| Problem found on a checklist item | 1–3 photos of the problem (required by `ON_PROBLEM` evidence items) | Record video when a photo shows the problem |
| New damage | Photo of damage + one wider photo showing the vehicle registration | |
| Load/seal discrepancy | Photo of seal number and load | |
| Delivery note / trip document | One clear photo or PDF | Photograph unrelated paperwork |
| Serious incident (collision, theft attempt, confrontation) | Short video **≤60 s** if a photo cannot capture it | Record people who are not involved; film faces unnecessarily |
| Investigation evidence | Upload through the case, not the gate flow | Forward evidence by WhatsApp, email or personal devices |

Evidence is captured only on the enrolled pilot devices, inside the app. Evidence must never be kept in a personal gallery or forwarded outside GenBridge.

## 6. Storage allowance and what it holds (Derived estimates)

Allowance (Verified): **25 GiB** active storage per tenant (`defaultIncludedStorageBytes = 26,843,545,600` bytes, platform-wide default).

Assumptions (not measured, **Likely** ranges):
- A WebP photo at 1920 px, quality 78: about **0.2–0.5 MB**.
- A 60-second untranscoded phone video: about **60–130 MB**, depending on phone resolution/bitrate. The 200 MiB cap allows up to ~200 MB.
- A 2-page PDF delivery note: about **0.2–1 MB**.

| Example pilot fleet | Assumption | Estimated monthly growth |
|---|---|---|
| 30 vehicles, 2 gate movements/day each, 22 days | 10 % of movements have a problem × 2 photos (0.4 MB) | 30 × 2 × 22 × 0.1 × 2 × 0.4 MB ≈ **106 MB** |
| Same fleet, delivery document per departure | 1 photo (0.4 MB) per departure | 30 × 22 × 0.4 MB ≈ **264 MB** |
| Incident videos | 4 per month × 100 MB | ≈ **400 MB** |
| **Total** | | ≈ **0.8 GB/month**, about 30 months to reach 25 GiB with no deletions |

**Derived conclusion:** photos and documents are cheap; **untranscoded video is the dominant storage risk**. About 250 one-minute videos fill the whole allowance.

## 7. Quota behaviour (Verified)

| Level (`UsageWarningLevel`) | Trigger | Effect |
|---|---|---|
| `OK` | < 70 % | — |
| `WARNING_70` | ≥ 70 % | Warning banner on Admin → Usage |
| `WARNING_85` | ≥ 85 % | Warning banner |
| `WARNING_95` | ≥ 95 % | Warning banner |
| `OVERAGE` | ≥ 100 % | Overage state shown. **Uploads and gate workflows continue.** The level only drives a warning banner and never blocks an operational action. |

- The allowance is a single platform-wide default; there is no per-tenant override in V1.
- **Monthly transfer (100 GiB allowance) is not metered in V1.** The Usage page shows it as unavailable. There is no data-transfer warning or overage.
- OCR pages (default allowance 500/month) and WhatsApp messages (default 200/month) use the same warning ladder.
- Overage billing and storage add-ons are **not implemented** as invoice line items. Commercial add-on pricing is unresolved (see `PILOT_CONFIGURATION_DEFAULTS.md` §11, M5).

## 8. Retention link

| Item | Value |
|---|---|
| Default retention per media category | **365 days** (`DEFAULT_RETENTION_DAYS`) when no category policy is configured |
| V1 target | **18 months**, subject to legal/POPIA sign-off by category |
| Mismatch | Configure category policies (≈548 days) after sign-off; see `BACKUP_RETENTION_RUNBOOK.md` |
| Holds | Legal hold and investigation hold **block deletion** of an item |
| Scheduled deletion | Deletion date = capture date + category retention days, subject to holds and deletion-request approval |

## 9. Items to decide with the customer

| # | Decision | Recommendation |
|---|---|---|
| S1 | Is video allowed at all during the pilot? | Incidents only, ≤60 s, captured in the app. **Photos by default**: video only when a photo cannot show what happened (movement, sequence, confrontation). Never required for routine inspections (`ON_PROBLEM` evidence is photo-based). |
| S2 | Which roles may capture video | Gate Security Officer, Security Supervisor, Investigator |
| S3 | Retention period per category | 18 months standard, subject to customer legal sign-off; investigation evidence held while a case is open |
| S4 | Action at 85 % storage | GenBridge support contacts the customer; review video usage first |
| S5 | Server-side video transcoding | Required before wider rollout; engineering item (not in V1) |
| S6 | Video quota impact | Each untranscoded 60 s video ≈ 60–130 MB (§6). Budget ≤ 20 incident videos per month for a 30-vehicle fleet (≈ 2.6 GB); review at the 70 % storage warning. |
