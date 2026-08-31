# Internal Pilot Test Matrix

The canonical catalogue in `pilot/uat-catalogue.json` grew from 27 to 39 cases in Pilot V1 (12 new cases covering the corrected tracker architecture, governance rule configuration, company onboarding profile, real tenant import, web notifications, the Pilot Governance Summary report, and the platform pilot-readiness view). The 15 Phase 17A biometric/Android rehearsal additions remain unchanged in `pilot/phase17a-rehearsal-cases.json`, for 54 total. Run `npm run pilot:rehearsal` to validate both catalogues and evidence references.

| Execution category | Phase 17A cases | Meaning |
|---|---:|---|
| Automated | 4 | Repository behavior can be asserted, but no human result is implied. |
| Browser-simulated | 4 | Synthetic provider UI/API behavior; no real biometric result. |
| Human | 4 | Requires a named internal tester and evidence. |
| Physical Android device | 3 | Requires an actual authorized device. |
| Existing catalogue | 39 | Human UAT remains `NOT_RUN` until executed. |

The added cases cover enrolment, successful synthetic verification, non-match, facial-liveness failure, provider unavailable, manual fallback, authorized/unauthorized override, revoked enrolment, cross-tenant reference, deletion, Android camera permission/disconnected/session restoration, and the complete departure/return lifecycle. Emulator, physical-device, human, and customer outcomes must be recorded independently. Customer execution is zero for Phase 17A.
