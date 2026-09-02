# Document intelligence (OCR) provider readiness

Pilot V1 Workstream 5. No real OCR vendor is integrated. This document
records the investigation into whether a safe local engine could be added
this phase, why the answer was no, and exactly what a real adapter — local
or cloud — needs to implement against the existing provider interface.

## What exists today

`src/lib/documents/document-intelligence-provider.ts` defines
`DocumentIntelligenceProvider` — the same "interface + a working dev
implementation, production provider stays swappable and unselected"
pattern already used for `ObjectStorageProvider`, `TransactionalEmailProvider`
and `TrackerProviderAdapter`. Two implementations exist:

- `SyntheticDocumentIntelligenceProvider` — deterministic, filename-driven,
  fabricated field values. Development/pilot use only. Never claims to have
  read real document content.
- `NoOpDocumentIntelligenceProvider` — honestly reports "not configured"
  and extracts nothing. **This is what runs in production** until a real
  provider is selected (`getDefaultDocumentIntelligenceProvider()` fails
  closed via `isProductionDeployment()` — the same fail-closed principle
  `createDefaultProvider()` already applies to object storage). The
  synthetic adapter is deliberately unreachable in production: it
  fabricates plausible-looking values, which would be actively misleading
  — not merely "unimplemented" — if it ever ran against a real customer
  document.

Selecting a real provider later is one env var: `DOCUMENT_INTELLIGENCE_PROVIDER`.

## Investigated: a local OCR engine (Tesseract.js)

Considered and rejected for this phase, for reasons specific to this
application's actual deployment constraints, not OCR in general:

1. **Memory headroom.** The production Docker build already hit a genuine
   V8 heap-exhaustion OOM under this project's ~7.67GB-constrained build
   container from ordinary codebase growth alone (see the Dockerfile's
   `NODE_OPTIONS` builder-stage comment). Tesseract.js's WASM runtime plus
   trained-language data (`eng.traineddata`, tens of MB) adds both build-
   and run-time memory pressure on top of a container that has already
   needed explicit tuning once.
2. **PDF handling.** Tesseract only operates on images. A meaningful share
   of real fleet documents (licences, invoices) arrive as PDF, which would
   need a second dependency (a PDF-to-image rasteriser) purely to feed the
   first one — more native/WASM surface, not less.
3. **Real-world accuracy.** A generic pretrained model against structured,
   varied real-world documents (driver licences, delivery notes, invoices)
   without domain-specific fine-tuning is known to be unreliable enough
   that shipping it as "the real OCR" would risk exactly the harm WS6's
   human-review gate exists to prevent — a wrong value that *looks*
   confident enough to wave through.
4. **Async processing.** A real engine (local or cloud) takes real,
   variable time per document — the current pipeline's synchronous,
   in-request processing (safe only because the synthetic adapter is
   instant) would need to move onto the job framework or a webhook first
   (already flagged in `JOB_MANIFEST.md`), which is real additional
   engineering, not a drop-in swap.

None of these are permanent objections to a local engine — they're
reasons a real adapter needs its own scoped, tested effort rather than
being added opportunistically inside this session. A future engineer
picking this up should re-evaluate #1–#3 against whatever local model
landscape exists at that time.

## What a real adapter must implement

Exactly the `DocumentIntelligenceProvider` interface, with these
guarantees (the same ones `SyntheticDocumentIntelligenceProvider`
already honours, so behaviour outside this file never needs to change):

- `providerId`: a stable string identifying the real vendor/engine.
- `isProductionCapable: true` — the one flag that distinguishes a real
  adapter from the dev-only synthetic one; nothing outside this module
  currently branches on it, but future code may.
- `healthCheck()`: a genuine, side-effect-free dependency probe (does the
  API key work / is the local model loaded) — never fabricated `"healthy"`.
- `classify(input)`: `confidence` must be the vendor's own real score, or
  `null` if the vendor doesn't supply one — never invented.
- `extract(input, documentClass)`: every `ExtractedField.confidence` must
  likewise be genuine-or-null. `lineItems` (delivery notes) must stay a
  structured array, never flattened into one text blob.

Additional requirements not encoded in the TypeScript interface itself,
carried over from `SECURITY_AND_POPIA.md` and this phase's own security
review:

- Never log raw document content or extracted PII values, only metadata
  (document id, provider id, duration, success/failure).
- If the provider is a cloud vendor: only ever call it once
  `DOCUMENT_INTELLIGENCE_PROVIDER` names it explicitly (never as a
  fallback) — a tenant's documents must never leave this system to an
  external vendor without that being an explicit, known, configured
  choice, matching `SECURITY_AND_POPIA.md`'s "no undisclosed third-party
  data sharing" posture.
- Bounded, timeout-safe processing — a hung provider call must not hang
  the request path (this is exactly why real-provider activation needs
  the async job-framework move described above).
- No temporary files left behind — read the stored bytes, process
  in-memory, done (the synthetic adapter already establishes this
  pattern by never touching disk at all).

## What does not change when a real provider is selected

Everything downstream of `getDefaultDocumentIntelligenceProvider()` —
classification/extraction storage, the human review/correction flow
(WS6), authoritative-record write-back (Driver/ComplianceDocument/
Vehicle), movement-match checking (WS7), audit trail, tenant isolation —
is already provider-neutral and requires no change. Activating a real
vendor is exactly: implement the interface, set
`DOCUMENT_INTELLIGENCE_PROVIDER`, move `processDocumentExtraction()` onto
the job framework, and provision the vendor's own credentials. It remains
an external activation blocker until a vendor is selected and approved —
not an engineering gap in this codebase.
