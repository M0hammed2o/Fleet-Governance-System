# Five-Minute Routine Inspection — Measurement Procedure and Acceptance Criteria

| | |
|---|---|
| Prepared | 2026-09-14, against commit `6ae53c5`; reviewed 2026-09-15 (device, network, lookup, item and photo fields; A9 added) |
| Status | Procedure ready. **No real-world timing has been measured yet.** Automated tests prove the flow is *bounded*, i.e. only due items are shown (Phase 3 e2e assertion), but not that people complete it under five minutes. Only this UAT can prove that. |
| Requirement | V1 mandate: "A routine departure/return must target under 5 minutes" and "Add measurement/UAT coverage demonstrating the routine flow is realistically designed to complete in under five minutes." |
| Verification | Timestamp fields and table names were read from `prisma/schema.prisma` (`gate_events`, `gate_event_inspection_items`). Column names in the SQL below assume Prisma's default (field name = column name) and must be checked against the deployed schema before use. |

## 1. What counts as a "routine" inspection

An inspection is **routine** only if **all** of the following are true. Classify each measured event before looking at its duration.

1. An approved movement exists for the vehicle and driver before the vehicle arrives.
2. Driver and vehicle match the movement.
3. Identity verification uses the normal method (no manual fallback, no supervisor call).
4. Every due checklist item is answered OK / N/A, with odometer and fuel readings entered.
5. No exception is raised and no evidence photo/video is required.
6. The gate device is online for the whole inspection.
7. The template is the pilot template agreed in `PILOT_CONFIGURATION_DEFAULTS.md` §1–§2 (≤10 due routine items).

Anything else is **non-routine** (problem found, fallback identity, supervisor review, network failure, wrong movement). Non-routine events are still measured and reported, never deleted, but they do not count toward the routine acceptance figures.

## 2. Timing points

| Point | Name | Source | How recorded |
|---|---|---|---|
| T0 | Officer reaches the vehicle | Observer stopwatch | Start when the guard begins interacting with the driver/vehicle (not while the vehicle queues) |
| T1 | Gate event started | `gate_events."startedAt"` | System |
| T2 | Identity verified | `gate_events."identityVerifiedAt"` | System |
| T3 | First checklist answer | `MIN(gate_event_inspection_items."recordedAt")` | System |
| T4 | Last checklist answer | `MAX(gate_event_inspection_items."recordedAt")` | System |
| T5 | Clearance decision | `gate_events."decisionAt"` (with `"decision" = 'CLEARED'`) | System |
| T6 | Vehicle released | Observer stopwatch | Stop when the barrier opens / vehicle is waved through |

**Calibration (do this first, on 3 events):** the observer also notes the wall-clock time when the guard taps "start". Confirm that `startedAt` is set at that moment. If it is set earlier or later in the flow (for example when the event is first created from the queue), record the offset and use the observer-noted start as T1 for all measurements.

### Measures

| Measure | Formula | Role |
|---|---|---|
| **System inspection time** | T5 − T1 | **Primary acceptance measure** |
| Service time | T6 − T0 | Secondary; includes physical walk-around and release |
| Lookup step | T1 − T0 | Diagnostic: finding the driver/vehicle's approved movement in the gate queue and opening it |
| Identity step | T2 − T1 | Diagnostic |
| Checklist step | T4 − T3 | Diagnostic |
| Decision step | T5 − T4 | Diagnostic |

## 3. Sample design

| Dimension | Minimum |
|---|---|
| Routine departures | **30** |
| Routine returns | **30** |
| Different Gate Security Officers | **3**, with at least 6 routine events each |
| Shifts | At least one day and one night/low-light shift |
| Periods | At least one normal-peak departure window |
| Devices | The actual pilot Android gate devices, on the real gate network |
| Duration | Spread over **at least 3 operating days** after guards have completed training and at least 5 practice inspections each |

Do not measure the first 5 inspections per guard (learning effect). Record them separately as training evidence.

## 4. Procedure

1. Confirm the pilot template is active and cadence intervals are configured, so interval items (e.g. full tyre check) only appear when due.
2. Brief the guards: work normally, do not rush for the stopwatch.
3. The observer stands where they can see the guard and the vehicle, but does not help or talk to the guard.
4. For each vehicle, record on the sheet (§7): date, gate, guard initials, device ID, network condition at the guard's position (Wi-Fi / 4G / 3G / weak, plus signal bars), vehicle registration, direction, T0, observer start time, T6, number of photos taken, and anything unusual.
5. After the shift, extract system timestamps with the query in §6 for the same period and gate.
6. Join sheet rows to system rows by vehicle registration + direction + nearest time.
7. Classify each event as routine or non-routine using §1, citing the reason for non-routine.
8. Compute the figures in §5 separately for departures and returns.
9. Store the raw sheet, query output and computed results as evidence. Mask driver names; registration numbers and gate event IDs are enough.

## 5. Acceptance criteria

Computed on **routine** events only, separately for departures and returns. Use the nearest-rank percentile: P90 = the value at position ⌈0.9 × n⌉ when sorted ascending.

| # | Criterion | Target | Result (departures) | Result (returns) | Pass/Fail |
|---|---|---|---|---|---|
| A1 | P90 system inspection time (T5 − T1) | **≤ 5:00** | | | |
| A2 | Median system inspection time | **≤ 3:00** | | | |
| A3 | Longest routine system inspection time | ≤ 8:00; every event over 5:00 has a written cause | | | |
| A4 | Each guard's median system inspection time | ≤ 5:00 for every guard | | | |
| A5 | P90 service time (T6 − T0) | ≤ 6:00 | | | |
| A6 | Due items shown on routine inspections | ≤ 10 per event | | | |
| A7 | Free-text typing required on a routine inspection | None; only odometer and fuel readings | | | |
| A8 | Routine events where the app required a photo/video | 0 | | | |
| A9 | Routine events where a required control was skipped or bypassed to save time (identity, due item, reading, clearance decision) | 0 | | | |

**Overall result:** pass only if A1, A2, A4, A6, A7, A8 and A9 all pass. A3 and A5 failures require an explained action plan but do not by themselves fail the UAT.

Non-routine events are reported as counts and median times per type. There is no target for them, but they inform the supervisor staffing and fallback procedure.

## 6. Read-only extraction query

Run on a **read replica or reporting connection** with a read-only user. Never run ad-hoc SQL against the production primary with write privileges. Replace the placeholders.

```sql
-- Routine-inspection timing extraction (read-only). Verify column names first.
SELECT
  ge.id                                   AS gate_event_id,
  ge.direction,
  ge."securityOfficerUserId"              AS officer_user_id,
  ge."startedAt"                          AS t1_started,
  ge."identityVerifiedAt"                 AS t2_identity,
  MIN(gi."recordedAt")                    AS t3_first_answer,
  MAX(gi."recordedAt")                    AS t4_last_answer,
  ge."decisionAt"                         AS t5_decision,
  ge.decision,
  COUNT(gi.id)                            AS items_answered,
  COUNT(*) FILTER (WHERE gi.outcome = 'FAIL')                     AS fail_count,
  COUNT(*) FILTER (WHERE gi."evidenceMediaAssetId" IS NOT NULL)   AS evidence_count,
  EXTRACT(EPOCH FROM (ge."decisionAt" - ge."startedAt"))          AS system_seconds
FROM gate_events ge
LEFT JOIN gate_event_inspection_items gi ON gi."gateEventId" = ge.id
WHERE ge."tenantId" = :tenant_id
  AND ge."gateId"   = :gate_id
  AND ge."startedAt" >= :period_start
  AND ge."startedAt" <  :period_end
GROUP BY ge.id
ORDER BY ge."startedAt";
```

Rows with `fail_count > 0`, `evidence_count > 0` or `decision <> 'CLEARED'` are automatically non-routine. The other §1 conditions come from the observer sheet.

## 7. Observer record sheet

| # | Date | Gate | Guard | Device | Network | Vehicle reg | Dep/Ret | T0 | Observer "start" time | T6 | Items shown | Photos | Gate event ID (after join) | Routine? (Y/N + reason) | System secs | Lookup secs (T1 − T0) | Notes |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 1 | | | | | | | | | | | | | | | | | |

## 8. If the target is missed

Use the diagnostic steps to find the slow part, then fix the **flow**. Do not relax the target and do not drop checks the customer requires.

| Slow step | Typical causes | Remedies |
|---|---|---|
| Identity (T2 − T1) | Camera/lighting, driver unfamiliar with process | Lighting at gate, driver briefing, confirm normal method before fallback |
| Checklist (T4 − T3) | Too many items due, poor item order, walking back and forth | Move non-safety items to interval cadence; order items in walk-around sequence; confirm ≤10 routine items |
| Decision (T5 − T4) | Guard unsure, waiting for connectivity | Training; check signal at the guard's position |
| Service time only (T6 − T0) | Physical barrier, paperwork outside the app | Process change at the gate |

After changes, repeat the measurement with a new sample of at least 15 routine departures and 15 routine returns, and keep both result sets as evidence.

## 9. Sign-off

| Role | Name | Result | Signature | Date |
|---|---|---|---|---|
| Customer operations/security lead | | | | |
| GenBridge product owner | | | | |
