# START HERE — GenBridge Fleet Governance V1

This folder is the implementation handoff for Claude Code.

## What this package contains

1. `design_handoff_genbridge_design_system/`
   - Original approved design-system handoff.
   - `README.md` is the authoritative visual/interaction specification.
   - `tokens.css` contains the approved copy-ready design tokens.
   - `reference/GenBridge Design System.dc.html` is a visual reference, NOT production markup to copy.
   - `reference/github.md` records the repo vocabulary that informed the design.

2. `reference_images/control_room_design_system_reference.png`
   - Screenshot reference for the approved control-room direction.

3. `V1_PRODUCT_REQUIREMENTS.md`
   - Functional/commercial requirements still required before Pilot V1 is considered finished.

4. `CLAUDE_AUTONOMOUS_IMPLEMENTATION_PROMPT.md`
   - The prompt Mohammed should paste into Claude Code.
   - It instructs Claude to inspect the current repo, preserve completed work, implement the design system and remaining V1 scope autonomously, test continuously, commit locally, and stop before push/deploy.

## Important principles

- The design system is high-fidelity. Do not substitute colours, type scales, spacing or status semantics casually.
- The new UI must preserve the existing Fleet Governance functionality and server-side RBAC.
- Owner, Staff and Security must feel like three purpose-built workspaces in the same product.
- Security/gate workflows must be touch-first and fast enough for routine departure/return checks to target under five minutes.
- Customer-facing language should be plain English, operational and non-technical.
- Do not call a driver "negligent" automatically. Use neutral governance language such as "Driving Risk" or "Potential unsafe-driving event".
- Do not push or deploy until Mohammed reviews the final report.

## Recommended location inside the repo

Copy this whole folder to something like:

`reference/design/genbridge_v1_claude_handoff/`

Then open the repo in VS Code and paste the contents of:

`CLAUDE_AUTONOMOUS_IMPLEMENTATION_PROMPT.md`

into Claude Code.


## Corrected commercial baseline

This package uses the current agreed launch pricing:

- R3,999/month base
- 5 users included
- R129/active vehicle/month
- R79/additional user/month

It also includes:
- 25 GB active storage allowance
- 100 GB monthly transfer allowance
- configurable storage/transfer overage packs
- OCR/WhatsApp fair-use metering
- Owner mobile app experience
- Staff mobile app experience
- customer-owned backup + optional managed archive
- 18-month retention target subject to legal/POPIA category rules
