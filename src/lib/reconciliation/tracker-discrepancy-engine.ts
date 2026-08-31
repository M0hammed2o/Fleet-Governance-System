/**
 * Pure comparison engine for tracker-vs-gate reconciliation (Pilot V1) — no
 * DB, fully unit-testable, same pattern as discrepancy-engine.ts. Compares
 * telematics data against the gate-recorded departure/return facts for one
 * movement and produces structured discrepancy drafts, never a verdict —
 * same non-accusatory posture as the gate-vs-gate engine.
 *
 * Deliberately conservative: every check requires actual telematics data in
 * the relevant window. When none exists, this returns
 * `trackerDataAvailable: false` and zero discrepancies rather than
 * fabricating a match or treating silence as guilt.
 */

export type TrackerDiscrepancyCategory = "TRACKER_ODOMETER_VARIANCE" | "TRACKER_RETURN_TIME_VARIANCE" | "TRACKER_DRIVER_MISMATCH";
export type DiscrepancySeverity = "LOW" | "MEDIUM" | "HIGH";

export interface TrackerDiscrepancyDraft {
  category: TrackerDiscrepancyCategory;
  severity: DiscrepancySeverity;
  description: string;
  departureValue: string | null;
  returnValue: string | null;
  deltaValue: number | null;
}

export interface TrackerEventLike {
  recordedAt: Date;
  odometerKm: number | null;
  latitude: number | null;
  longitude: number | null;
  speedKmh: number | null;
  driverReference: string | null;
  freshness: "FRESH" | "STALE" | "UNAVAILABLE";
}

export interface TrackerReconciliationThresholds {
  /** Minutes of variance between tracker-observed arrival and the gate return time before a discrepancy fires. */
  returnTimeVarianceMinutes: number;
  /** Km of variance between tracker odometer and gate odometer before a discrepancy fires. */
  odometerVarianceKm: number;
}

export interface ComputeTrackerReconciliationInput {
  returnGateEventAt: Date;
  returnGateOdometerKm: number | null;
  assignedDriverName: string | null;
  assignedDriverEmployeeNumber: string | null;
  /** Telematics events for this vehicle spanning the departure-to-return window, any order. */
  events: TrackerEventLike[];
  thresholds: TrackerReconciliationThresholds;
}

export interface ComputeTrackerReconciliationResult {
  trackerDataAvailable: boolean;
  discrepancies: TrackerDiscrepancyDraft[];
}

function normaliseForComparison(value: string): string {
  return value.trim().toLowerCase().replace(/[^a-z0-9]/g, "");
}

/** True only when both references are non-empty and share no resemblance at all — conservative to avoid false positives on partial/nickname matches. */
function referencesMateriallyDiffer(driverReference: string, assignedName: string | null, assignedEmployeeNumber: string | null): boolean {
  const normalisedReference = normaliseForComparison(driverReference);
  if (!normalisedReference) return false;
  const candidates = [assignedName, assignedEmployeeNumber].filter((v): v is string => Boolean(v?.trim())).map(normaliseForComparison);
  if (candidates.length === 0) return false;
  return !candidates.some((candidate) => candidate.includes(normalisedReference) || normalisedReference.includes(candidate));
}

export function computeTrackerReconciliation(input: ComputeTrackerReconciliationInput): ComputeTrackerReconciliationResult {
  // Only events with usable (non-UNAVAILABLE) freshness count as "available
  // tracker data" — a purely stale/unavailable reading must not be treated
  // as evidence either way (GPS-006).
  const usableEvents = input.events.filter((event) => event.freshness !== "UNAVAILABLE");
  if (usableEvents.length === 0) {
    return { trackerDataAvailable: false, discrepancies: [] };
  }

  const sorted = [...usableEvents].sort((a, b) => a.recordedAt.getTime() - b.recordedAt.getTime());
  const discrepancies: TrackerDiscrepancyDraft[] = [];

  // --- Return-time variance: latest tracker position vs. gate return time ---
  const latest = sorted[sorted.length - 1];
  const returnVarianceMs = Math.abs(latest.recordedAt.getTime() - input.returnGateEventAt.getTime());
  const returnVarianceMinutes = returnVarianceMs / 60_000;
  if (returnVarianceMinutes > input.thresholds.returnTimeVarianceMinutes) {
    discrepancies.push({
      category: "TRACKER_RETURN_TIME_VARIANCE",
      severity: returnVarianceMinutes > input.thresholds.returnTimeVarianceMinutes * 4 ? "HIGH" : "MEDIUM",
      description: `Tracker's latest position for this vehicle was recorded ${Math.round(returnVarianceMinutes)} minutes ${latest.recordedAt < input.returnGateEventAt ? "before" : "after"} the gate-recorded return time.`,
      departureValue: null,
      returnValue: latest.recordedAt.toISOString(),
      deltaValue: Math.round(returnVarianceMinutes),
    });
  }

  // --- Odometer variance: tracker-reported odometer vs. gate-recorded return odometer ---
  const latestOdometerEvent = [...sorted].reverse().find((event) => event.odometerKm != null);
  if (latestOdometerEvent?.odometerKm != null && input.returnGateOdometerKm != null) {
    const delta = latestOdometerEvent.odometerKm - input.returnGateOdometerKm;
    if (Math.abs(delta) > input.thresholds.odometerVarianceKm) {
      discrepancies.push({
        category: "TRACKER_ODOMETER_VARIANCE",
        severity: Math.abs(delta) > input.thresholds.odometerVarianceKm * 4 ? "HIGH" : "MEDIUM",
        description: `Tracker-reported odometer (${Math.round(latestOdometerEvent.odometerKm)} km) differs from the gate-recorded return odometer (${Math.round(input.returnGateOdometerKm)} km) by ${Math.round(Math.abs(delta))} km.`,
        departureValue: null,
        returnValue: String(Math.round(latestOdometerEvent.odometerKm)),
        deltaValue: Math.round(delta),
      });
    }
  }

  // --- Driver-identity mismatch: tracker-reported driver reference vs. assigned driver ---
  const driverEvent = [...sorted].reverse().find((event) => event.driverReference?.trim());
  if (driverEvent?.driverReference && referencesMateriallyDiffer(driverEvent.driverReference, input.assignedDriverName, input.assignedDriverEmployeeNumber)) {
    discrepancies.push({
      category: "TRACKER_DRIVER_MISMATCH",
      severity: "MEDIUM",
      description: `Tracker reports a different driver identity ("${driverEvent.driverReference}") than the driver assigned to this movement ("${input.assignedDriverName ?? "unknown"}"). Provider-reported identity is advisory, not authoritative.`,
      departureValue: input.assignedDriverName,
      returnValue: driverEvent.driverReference,
      deltaValue: null,
    });
  }

  return { trackerDataAvailable: true, discrepancies };
}
