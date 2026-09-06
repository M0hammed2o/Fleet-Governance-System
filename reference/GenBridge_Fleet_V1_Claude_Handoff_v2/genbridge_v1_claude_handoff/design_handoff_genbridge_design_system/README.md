# Handoff: GenBridge Fleet Governance — Design System Foundation

## Overview

This is the shared visual and interaction foundation for GenBridge Fleet Governance — the tokens, statuses and components from which three products are assembled: the **Owner command centre** (desktop-first), the **Staff operations workspace**, and the **Security gatehouse terminal** (tablet-first). It is Stage 3 of the redesign; the product screens themselves are not in this bundle yet.

The point of implementing this first is that the three products must be visibly one product. Every status colour, every button height, every piece of plain-language error copy is defined once here.

## About the design files

The files in `reference/` are **design references created in HTML** — a prototype that shows intended look and behaviour. They are **not production code to copy**.

The target codebase is `M0hammed2o/Fleet-Governance-System` (Next.js App Router, React 19, Tailwind CSS v4, TypeScript, Prisma). The task is to **recreate this design system in that environment** using its established patterns: React components under `src/components/`, Tailwind v4 utilities driven by `@theme` tokens in `src/app/globals.css`, server components where the existing pages use them.

`reference/GenBridge Design System.dc.html` runs in a custom preview runtime (`support.js` must sit beside it). It opens in a browser for visual reference. Do not port its markup structure; port its **values and behaviour**.

`tokens.css` **is** meant to be used directly — it is written as a drop-in replacement for the `:root` and `@theme inline` blocks in `src/app/globals.css`.

## Fidelity

**High fidelity.** All colours, type sizes, spacing, radii, control heights and copy are final and deliberate. Recreate them exactly. Every colour pair in `tokens.css` has been contrast-audited against the ground it is used on and passes WCAG AA (4.5:1 for text under 18px, 3:1 for headline scale) — do not substitute lighter greys.

## What exists in the repo today, and what replaces it

The repo has no design system. Styling is ad-hoc Tailwind applied per page:

| Current | Replace with |
| --- | --- |
| `globals.css` — only `--background`/`--foreground`, body font `Arial` | `tokens.css` contents; body font Archivo |
| `Geist` / `Geist_Mono` in `layout.tsx` | `Archivo` (400/500/600/700) + `IBM_Plex_Mono` (400/500/600) via `next/font/google` |
| `app-navigation.tsx` — horizontal slate-950 bar, cyan-300 wordmark, all links for all roles | Role-scoped chrome: charcoal `#14181B` desktop rail (Owner/Staff), tablet gate shell (Security), bottom nav on mobile. See **Navigation**. |
| `rounded-3xl` cards, `shadow-xl`, `shadow-sm` | `--gb-radius-panel` (8px) and `--gb-e1`; borders carry the work shadows were doing |
| `cyan-300` / `cyan-400` / `cyan-800` accents | `--gb-accent` `#0F7178` (petrol teal) |
| `emerald-*` / `amber-*` / `red-*` pills, defined inline per page (e.g. `ratingStyle` in `dashboard/page.tsx`) | One `<StatusBadge>` component driven by the status table below |
| `bg-emerald-700` "Start gate check-in" button in `gate/page.tsx` | `--gb-accent`. Green is **never** an action colour — see the colour rule. |

**Preserve all existing functionality.** This is a presentation-layer change. Nothing in `src/lib/`, `src/app/api/`, the Prisma schema or the permission checks should change. If a design here appears to require removing a field or action that the current UI exposes, flag it rather than dropping it.

---

## Design tokens

See `tokens.css` for the complete, copy-ready set. The rules that govern them:

**Colour.** Structure is grey; meaning is coloured. Charcoal is the frame — nav rail, gate terminal ground, page chrome. Petrol teal `#0F7178` is the only colour a button may be filled with, and the only colour an active nav item takes. Red, amber, green, navy and violet belong **exclusively** to the status system, so a red pixel means the same thing on every screen of all three products. Brand petrol is identity and active state; it is never a status.

**Typography.** Two families, and the split is functional, not decorative.

| Role | Size / weight | Family | Use |
| --- | --- | --- | --- |
| display | 30px / 600 / -2% tracking | Archivo | page title, one per screen |
| title | 21px / 600 / -1% | Archivo | section and drawer headings |
| subtitle | 15px / 600 | Archivo | card headers, list item titles |
| body | 13px / 400 / 1.55 | Archivo | default text |
| small | 11.5px / 400 / 1.5 | Archivo | supporting text, helper text |
| label | 10.5px / 600 / +8% / uppercase | Archivo | KPI labels, table headers |
| data | 15px / 500 | IBM Plex Mono | registrations, VIN, odometer |
| metric | 34px / 600 / -2.5% | Archivo | KPI figures, **always** with a denominator or period |

Mono is mandatory for anything compared against a physical object or a piece of paper: registration, VIN, odometer, litres, seal and container numbers, delivery-note and PO references, times. Mono makes a transposed character visible. Money and dates are proportional. **On the gate terminal every mono value steps up to 19px minimum.**

**Space.** 4px base: 4 / 8 / 12 / 16 / 24 / 32. Nothing in between.

**Grid.** 12 columns, 24px gutter, content capped at 1440px. The nav rail collapses before the content does.

| Breakpoint | Layout |
| --- | --- |
| < 640 | mobile · 1 col · bottom nav |
| 640–1023 | tablet · 8 col · icon rail — **the Security default** |
| 1024–1439 | laptop · 12 col · collapsed rail |
| ≥ 1440 | desktop · 12 col · full rail + detail pane |

**Touch targets.** 32px desktop, 44px mobile minimum, 56px gate. No exceptions on the gate terminal — it is operated with a thumb, in sunlight, sometimes with gloves.

**Radius.** 3 badge · 6 control · 8 panel · 10 overlay · pill for chips.

**Elevation.** e0 flat, e1 raised card, e2 popover/toast/command palette, e3 modal/drawer. Values in `tokens.css`.

---

## Status system

Nineteen statuses in five groups. **Every status carries a colour, a word, and a shape** — never colour alone. The shape is a second channel for colour-blind users and for photocopied audit packs.

- **circle** — healthy or neutral state
- **diamond** (a 6px square rotated 45°) — needs a decision
- **square** — a failure

Solid-filled badges are reserved for states that **block** an action: Expired, Critical, Incident, Rejected, Serious Attention.

| Group / question | Status | Shape | Tint · Text · Strong | Meaning |
| --- | --- | --- | --- | --- |
| **Compliance** — can this vehicle or driver legally operate? | Compliant | circle | `#E6F4EF` · `#06664A` · `#0A7D5C` | Every required document present, verified, in date |
| | Expiring | diamond | `#FDF2E3` · `#8A4B00` · `#B26A00` | Expires within 30 days. Operable, but someone must act |
| | Warning | diamond | `#FDF2E3` · `#8A4B00` · `#B26A00` | Non-blocking anomaly — mileage variance, unverified upload |
| | Expired | square | `#FBEAE8` · `#A81E12` · `#C22A1C` | Lapsed. Departure blocked pending escalation |
| | Critical | square | `#FBEAE8` · `#A81E12` · `#C22A1C` | Legal or safety exposure now. Top of every queue |
| **Requests** — who still has to decide? | Pending | circle | `#E8F0FB` · `#1B4E8A` · `#1B63B5` | Waiting on a named approver. Always shows how long |
| | Under Review | diamond | `#EEEAFB` · `#4B31A8` · `#5B3FC4` | Being investigated. Owned by a person, not a queue |
| | Approved | circle | `#E6F4EF` · `#06664A` · `#0A7D5C` | Authorised, with approver and timestamp in the audit trail |
| | Rejected | square | `#FBEAE8` · `#A81E12` · `#C22A1C` | Declined with a mandatory reason, shown to the requester |
| **Movement** — where is the vehicle? | Vehicle Out | circle | `#E9EDF4` · `#24406B` · `#2F4B6E` | Signed out through a gate. Carries an expected return |
| | Vehicle Returned | circle | `#E6F4EF` · `#06664A` · `#0A7D5C` | Back on site and reconciled against its departure |
| | Incident | square | `#FBEAE8` · `#A81E12` · `#C22A1C` | Damage, accident, theft or gate discrepancy attached |
| **Availability & system** — is this record usable? | Active | circle | `#E6F4EF` · `#06664A` · `#0A7D5C` | In service, available to assign |
| | Inactive | circle | `#EFF1F4` · `#5A6065` · `#6E7478` | Retired, sold, suspended. Kept for audit, not for use |
| | Offline | circle | `#EFF1F4` · `#5A6065` · `#6E7478` | Terminal or telematics lost connection. **Never implies compliance** |
| **Governance rating** — how is this driver trending? | Good Standing | circle | `#E6F4EF` · `#06664A` · `#0A7D5C` | Indicators within threshold. Not a finding of good conduct |
| | Review Required | diamond | `#FDF2E3` · `#8A4B00` · `#B26A00` | One or more indicators crossed a configured threshold |
| | Serious Attention | square | `#FBEAE8` · `#A81E12` · `#C22A1C` | Sustained or severe breach. **Never an allegation of misconduct** |

The governance-rating group maps directly onto the repo's existing `ratingStyle` map in `src/app/dashboard/page.tsx` (`GOOD_STANDING` / `REVIEW_REQUIRED` / `SERIOUS_ATTENTION`). Replace that inline object with the shared badge.

**Suggested component API**

```tsx
type StatusKey =
  | "compliant" | "expiring" | "warning" | "expired" | "critical"
  | "pending" | "review" | "approved" | "rejected"
  | "out" | "returned" | "incident"
  | "active" | "inactive" | "offline"
  | "ratingGood" | "ratingReview" | "ratingSerious";

<StatusBadge status="expired" variant="tinted" />   // tinted | solid | outline
```

Geometry: `padding: 3px 8px 3px 7px`, `gap: 6px`, `border-radius: 3px`, `font-size: 11px`, `font-weight: 600`; dot is `6×6px`, `border-radius: 50%` for circle, `1px` for square, `1px` + `rotate(45deg)` for diamond. Tinted uses a transparent border so it aligns with the outline variant.

---

## Components

### Buttons

Hierarchy, loudest to quietest — **one filled button per screen region**:

1. **Primary** — `bg #0F7178`, white text, no border, radius 6, 600 weight. Hover `#0B5B61`.
2. **Secondary** — white, `1px #E3E5E5`, ink text, 500. Hover `bg #EFF1F1`, `border #CDD1D1`.
3. **Tertiary** — transparent, `#4A5157`, 500. Hover `bg #EFF1F1`.
4. **Link action** — transparent, `#0F7178`, 600, trailing `→`. Hover underline.

Outside the ladder: **Destructive secondary** (white, `1px #F0B6AE`, `#A81E12`, 600) and **Destructive primary** (`bg #C22A1C`, white; hover `#A81E12`). **Disabled** is `bg #EFF1F1`, `1px #E3E5E5`, `#979C9F`, `cursor: not-allowed` — and always pairs with a visible reason nearby.

Sizes: 28 (in table rows) / 34 (default) / 44 (mobile primary) / 60 (gate, 17px 600 text, full width).

Loading: the button stays pressed, swaps to a 12px spinner + a verb in progress ("Submitting…"), and remains disabled until the server answers. Never optimistic on anything that writes to the audit trail.

Focus: **every** interactive element takes `outline: 2px solid #0F7178; outline-offset: 2px`. The gatehouse is often operated by keyboard — do not remove outlines.

### Inputs & forms

Label above (11.5px / 600 / `#4A5157`), field 36px, `1px #CDD1D1`, radius 6. Focus adds `border-color #0F7178` + `outline: 2px solid rgba(15,113,120,.22)`.

- **Mono fields** (registration, VIN, odometer, references) use IBM Plex Mono 14px/500 and uppercase on entry.
- **Measured fields** put the unit in a fixed suffix cell: `bg #EFF1F1`, `border-left 1px #E3E5E5`, mono 11.5px. Helper text below states the comparison — "Departure was 82 140 km · 187 km this trip".
- **Error** is `1.5px #C22A1C` plus a 6px square marker and one sentence in `#A81E12` that says the consequence: "This date has passed. The vehicle cannot depart until a new disc is uploaded."
- **Locked / derived fields** sit on `bg #EFF1F1` with a provenance chip (`SCANNED`, `FROM TRACKER`, `PRE-FILLED`) so nobody retypes a known value.
- **Binary choices** are two 38px buttons, not a checkbox, when the answer is operationally significant (e.g. "Load secured").

**Progressive disclosure is a hard requirement.** A company car must never walk through a truck cargo form. Form sections open based on vehicle class and are labelled with why (`TRUCK ONLY`, opened because the class is Truck · Trailer). Inapplicable sections render at `opacity: .55` with "not applicable" rather than disappearing, so the operator can see the form is complete.

### Search & filters

Global search is a **command palette** (⌘K), e2 elevation, results **grouped by entity type** with a mono count per group, matched substring highlighted `bg #FFE9A8`. It is **permission-aware and says so**: a group the user cannot see renders as an italic line — "1 result in Vehicle costs is hidden — your role cannot view financial records." Searchable: registration, VIN, vehicle, driver, document, delivery note, PO, incident, movement, site. Footer shows `↑↓ move · ↵ open · ⌘↵ open in pane`.

Saved views are pills; the active one gets `1.5px #0F7178` + `bg #E4F0F1` + `#0B4F55`. Active filters are removable chips on `bg #EFF1F1`. Advanced filters open in a **right drawer, never a modal** — the list must stay visible and stay scrolled while you narrow it.

### Tabs

Underline tabs, `2px #0F7178` on the active item, active label `#14181B` 600, inactive `#4A5157` 400, 16px apart, horizontally scrollable. Counts appear **only when something is wrong** — a count that never reaches zero is noise. Vehicle record tabs: Overview · Compliance · Movements · Inspections · Fuel · Maintenance · Incidents · Documents · Audit trail.

Segmented control for time ranges: 1px `#E3E5E5` container, active segment `bg #14181B` white text, 6px 13px padding.

### Tables

Header row on `bg #FAFAF9`, labels 10.5px/600/+8%/uppercase `#4A5157`. Rows divided by `1px #EDEEEE`. Row padding `11px 14px` comfortable / `7px 14px` compact (user preference, persisted).

Column order matters: checkbox · **registration (mono)** · vehicle + plain-language note · driver · times (mono) · site · odometer (mono, right-aligned) · **status (right-aligned)**. The note column is doing real work — it is the sentence that tells you why the row matters, always in language a person would say out loud.

Selected row: `bg #F1F7F7`. When any row is selected the header is **replaced** by a bulk action bar (`bg #E4F0F1`, `border-bottom 1px #B6D4D6`) offering Request documents / Reassign driver / Add to audit pack. **Destructive bulk actions are never offered** — only one record at a time.

Below 1024px the table becomes a card list, **not** a horizontally scrolling table: registration and status on line one, the note on line two, everything else behind a tap.

### Cards & signal tiles

Three weights, so fifteen numbers do not shout at once:

- **Primary** — one per screen. `bg #14181B`, white, 38px figure. Owns the headline number.
- **Exception** — white with a `3px` status rule on the left edge, figure in the status text colour. **Only rendered when the count is non-zero.**
- **Standard** — plain white, 33px figure.
- **Context** — `bg #FAFAF9`, 25px figure, `#4A5157`. First to drop on mobile.

Every figure carries its denominator or its period. A bare "23" is not information.

### Charts

Every chart is preceded by the question it answers, written as a sentence: "Is the fleet busier than last year?", "What expires, and when?". Series colours: `#0E4A4F` current period, `#4E8A8E` at or above target, `#CDD1D1` below threshold. Chart tracks are `#EFF1F1`.

Expiry bands use the **operational** windows, not calendar months: Expired · 0–7 days · 8–30 · 31–60 · 61–90. Each band is clickable and filters the compliance centre.

### Timeline & audit trail

Append-only. Left gutter: mono time + relative day. Centre: a 9px status-coloured dot with a `1.5px #E3E5E5` connector (transparent on the last entry). Right: action title 12.8px/600, detail 12.2px `#4A5157`, actor in mono 10.5px `#63696D`.

Each entry records **who, what, when, previous value → new value**, plus linked approval and evidence. Header carries "Add to audit pack" and states retention ("14 entries · immutable · retained 7 years").

### Alerts

Left `3px` status rule + matching shape marker + status-tinted border. **The headline states the consequence, not the rule that fired:** "Vehicle cannot depart — PDP expired 2 days ago", never "Compliance validation exception #402". The body says what will fix it and who can do it. A blocking alert carries a `BLOCKING` chip and **always offers the authorised escalation path** — the alternative is a guard letting the truck out anyway.

### Overlays

- **Drawer** 480px, right side, e3. Vehicle preview, driver preview, filters, evidence. Esc / backdrop / close button all dismiss.
- **Modal** 560px, centred, **one decision, two buttons maximum**. Never nests another modal. Never contains a form longer than the viewport.
- **Confirmation** 440px, for destructive or legally significant actions. States what will happen and what cannot be undone; the worst of them require the registration to be typed to confirm.
- Below 640px every drawer and modal becomes a **bottom sheet** with a 44px grab area and the primary action pinned above the safe-area inset.

Avoid modals generally. Use drawers for context, inline expansion for detail.

### Toasts

Bottom-right desktop, bottom-centre mobile above the bottom nav. 342px, e2, `3px` accent rule, mono eyebrow label, title 12.8px/600, body 11.8px. Confirmations auto-dismiss after **6s**; sync-pending and failure toasts **stay until the person deals with them**.

### Approval component

Enough context to decide **without opening another screen**, and identical on a phone. Header: request type (mono label) + failure badge + waiting time (red once it breaches SLA). Body: registration (mono 16px), the situation in one plain sentence, then a 4-up context grid — Requested by · Load · Evidence · Prior exceptions in 90 days.

Actions: `Approve with conditions` (primary) · `Reject` (destructive secondary) · `Ask a question` (secondary), all 40px. Footnote states the consequence: "Approving records your name, the time, the reason you select, and the evidence you saw. Rejecting requires a reason, which the requester sees."

A decided approval **never disappears** — it keeps the decision, the person, the timestamp and the quoted reason attached, because that is the record an auditor asks for.

### Gate verdict — the most important component in the product

Full-width coloured header, one verdict in 24px/700 letter-spaced caps:

- **CLEARED FOR DEPARTURE** — `bg #0A7D5C`, subhead `#E4F5EE`: "6 of 6 checks passed · valid for 30 minutes", then the six passed checks each with a 18px green tick, then a 56px primary "Open the boom".
- **DEPARTURE BLOCKED** — `bg #C22A1C`, subhead `#FDEDEA`: "1 of 6 checks failed · do not open the boom", then a `#FBEAE8` panel with the reason in 15px/600 `#A81E12` plain language and the date it lapsed, then **exactly three numbered 52px escalation paths**: send to the owner for authorisation / change the driver on this movement / cancel this departure.

The guard is never asked to interpret a compliance record. The system decides; the guard executes one of the three paths; every path is written to the audit trail. A clearance issued while offline is **stamped as such**, so an auditor can see exactly what the guard could and could not know at 06:12.

### Documents & evidence

A document is a file **plus** an expiry **plus** a verification **plus** a history — never just a file. Card: 150px preview with the expiry status badge overlaid top-left, then a 2×2 metadata grid (Expires · Verified by · Reference number · Source), then Replace / Download / History.

Capture is built so **OCR can fill fields later without the layout changing**: a dashed drop zone, "Open camera" primary + "Choose file" secondary, and copy that names what will be read ("Expiry date, disc number and VIN will be read from the image and shown for you to confirm"). A read value is **never trusted silently** — recognised fields are marked and the person who confirms them is recorded as the source.

Evidence sets are 4:3 thumbnails; a damage photo gets a `1.5px #C22A1C` border and red caption. Footer states count, size and whether photos are geotagged.

Every image placeholder in the prototype is a diagonal-stripe block with a mono caption naming what belongs there. **Replace with real capture; do not ship the stripes.**

### Navigation

**Owner / Staff — desktop rail**, 214px, `bg #14181B`, `border-right 1px #333A40`. Wordmark block at top (24px petrol tile + GENBRIDGE + tenant name), grouped links, user block at the bottom with role and site scope. Active item: `bg #0E4A4F`, white, 600, with a `2px #35A0A6` rule at its left edge. Hover `bg #262D34`.

Counts appear on Attention, Approvals and Compliance only. Never on Vehicles or Reports.

**Security — tablet shell.** Header strip: gate name + officer + shift start, and a live connection pill. Then two enormous side-by-side actions, 78px tall, 17px/700 caps: **VEHICLE OUT** (petrol) and **VEHICLE IN** (charcoal). Then three counters: Expected out · Currently out · Exceptions (the last in `#F0857A` when non-zero). Then exactly four tabs: Gate · Currently out · Exceptions · History.

**Mobile bottom nav**, per role:

- Owner — Home · Fleet · **Approvals** · Alerts · More
- Staff — **Tasks** · Vehicles · **Capture** (centre, raised charcoal circle) · Movements · More
- Security — Gate · Currently out · Exceptions · History, and it **keeps the charcoal chrome** — it is a shared device on a desk in bright light, not a personal phone.

Badges: red `#C22A1C` for blocking counts, amber `#8A4B00` for attention counts, white text either way.

### Empty, loading, permission & error states

An empty state must say **whether it is good news**.

- "No open incidents" — green tick, and it quantifies the good news: "Two incidents were closed in that period."
- "No vehicles yet" — a setup step, with Add vehicle + Import CSV, and it references what the customer told you at sign-up: "You declared 148 vehicles."
- "Nothing matched *CA 419-999*" — quotes the query and suggests a partial search.
- "You cannot view fuel costs" — **names the role and what remains visible**: "Your role, Dispatch, does not include financial records. The litres and consumption on this page are visible." Offers "Request access".
- **Error** — states that nothing was changed and gives the reference to quote: "The movement record did not respond. Nothing has been changed. Reference MA-2026-0418."

**Skeletons match the shape of the content that is coming** — lists get rows, KPI tiles get tiles. Never a centred spinner on a page whose layout is already known. Shimmer: `linear-gradient(90deg,#EFF1F1,#E3E5E5 40%,#EFF1F1 80%)`, `background-size: 320px 100%`, 1.3s linear infinite.

### Offline & sync — four states, never conflated

Gate operations run on unstable connectivity. **Nothing is ever shown as submitted when it is sitting on the tablet.**

| State | Treatment | Means |
| --- | --- | --- |
| `SAVED LOCALLY` | grey, `#5A6065` dot | On this tablet only. Nobody else can see it. The movement is still valid — the boom may open. |
| `SYNC PENDING` | petrol, pulsing dot, accent `#5A6065` on white | Uploading or waiting for a connection. Shows queue position and photos remaining. |
| `SYNCHRONISED` | green | On the server, in the audit trail, visible to management. **The only state that counts as submitted.** |
| `SYNC FAILED` | red square | Rejected or gave up. Names the reason, keeps the data, offers retry. **Never silently discarded.** |

The offline banner on the gate terminal is amber on charcoal, states how long since last contact and the exact queue depth ("3 movements · 11 photos queued"), with Retry now / View queue.

---

## Interactions & behaviour

- **Optimistic UI is forbidden** for anything that writes to the audit trail or clears a vehicle. Show the pressed/loading state until the server confirms.
- **Destructive and legally significant actions** get a confirmation dialog stating consequence and irreversibility. Blocking a vehicle requires typing its registration.
- **Reject always requires a reason**, and the reason is surfaced to the requester.
- **Pre-populate everything already known.** Where OCR, camera recognition or telematics can eventually remove manual entry, the field exists now with a provenance chip so the automation slots in without a redesign.
- **Reconciliation** compares departure against return automatically and surfaces the difference, not the raw values: "Departure 82 140 km · Return 82 327 km · Distance 187 km". Outcomes are Matched / Review Required / Critical Exception. Where tracker data exists, gate time vs. tracker time variance is stated in minutes.
- **Animations** are functional only: `gbShimmer` 1.3s linear (skeletons), `gbSpin` .7s linear (button spinner), `gbPulse` 1.4s ease-in-out (live/pending indicators). No decorative motion.
- **Permissions shape the UI, not just the sidebar.** Buttons, columns, figures and whole workflows respond to actual permission checks — and when something is withheld, the UI says so and offers a path to request access rather than silently omitting it. The repo's `hasPermission(session, entity, action)` is the right hook; the design's contribution is the *withheld* state.

## State

Component-level state needed by the foundation: active tab, active nav item, selected time segment, selected table rows (set of ids), open overlay (`null | "drawer" | "modal" | "confirm"`), toast queue (id + kind), table density preference (persist), badge variant (theme-level), sync queue depth and connection status (app-level, drives the offline banner and all four sync badges).

## Assets

**No icon set exists yet.** Every icon in the prototype is a placeholder square, circle or text glyph. Choose a real set before building product screens — it needs a consistent 16/20/24 grid and coverage for vehicle classes, document types, gate direction, camera/capture, sync states and severity. Flag this before implementation.

Fonts are Google Fonts: Archivo, IBM Plex Mono. All imagery is diagonal-stripe placeholders with mono captions.

## Files

```
reference/
  GenBridge Design System.dc.html   the design reference — open in a browser
  support.js                        runtime required by the above; not for production
  github.md                         repo association and screen map
tokens.css                          copy-ready tokens for src/app/globals.css
README.md                           this document
```

## Not covered yet

Dark mode (charcoal chrome and status tints are already paired for it, tokens not yet defined) · the map surface for the telematics layer · the icon set · the product screens themselves. Next design slices, in build order: Owner command centre → gate departure and return flow end to end → vehicle record with its tabs.
