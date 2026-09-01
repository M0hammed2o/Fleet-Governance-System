/**
 * Pure comparison engine for tracker-vs-gate reconciliation (Pilot V1) — no
 * DB, fully unit-testable, same pattern as discrepancy-engine.ts. Compares
 * telematics data against the gate-recorded departure/return facts for one
 * movement and produces structured discrepancy drafts, never a verdict —
 * same non-accusatory posture as the gate-vs-gate engine.
 *
 * Deliberately conservative: every check requires actual, defensible
 * telematics evidence. When none exists, this returns
 * `trackerDataAvailable: false` and zero discrepancies rather than
 * fabricating a match or treating silence as guilt.
 */

import { isWithinGeofence, type GeofenceLike } from "@/lib/telematics/geofence-engine";
import { fingerprintProviderReference } from "@/lib/telematics/reference-fingerprint";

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

/**
 * MATCHED: an arrival event was observed within tolerance.
 * VARIANCE: an arrival event was observed but outside tolerance.
 * DATA_UNAVAILABLE: no usable tracker data existed for the window at all.
 * ARRIVAL_NOT_OBSERVABLE: tracker data exists, but no defensible
 *   geofence-entry evidence for *this* site was found in it (no geofence
 *   configured for the return site, or the vehicle's positions never show a
 *   leave-then-return pattern into it) — data exists, but not evidence of
 *   arrival specifically, so nothing about arrival timing is asserted.
 */
export type TrackerArrivalComparisonState = "MATCHED" | "VARIANCE" | "DATA_UNAVAILABLE" | "ARRIVAL_NOT_OBSERVABLE";

/** MATCHED: mapped reference equals the tracker-reported one. MISMATCH: mapped and reported differ. NOT_COMPARABLE: no trusted mapping exists for the assigned driver, or no tracker driver reference was reported — never guessed from a name. */
export type TrackerDriverComparisonState = "MATCHED" | "MISMATCH" | "NOT_COMPARABLE";

export interface ComputeTrackerReconciliationInput {
  returnGateEventAt: Date;
  returnGateOdometerKm: number | null;
  /** The movement's assigned driver's own active mapped reference for this tenant's tracker provider — resolved by the caller via getActiveDriverTrackerReference(). Null when no mapping exists; the engine never falls back to guessing from a name. */
  assignedDriverMappedReference: string | null;
  /** The return gate's site geofence, when configured — used to find a defensible arrival event rather than assuming the latest position is "arrival". */
  returnSiteGeofence: GeofenceLike | null;
  /** Telematics events for this vehicle spanning the departure-to-return window, chronological order not required. */
  events: TrackerEventLike[];
  thresholds: TrackerReconciliationThresholds;
}

export interface ComputeTrackerReconciliationResult {
  trackerDataAvailable: boolean;
  arrivalComparisonState: TrackerArrivalComparisonState;
  driverComparisonState: TrackerDriverComparisonState;
  discrepancies: TrackerDiscrepancyDraft[];
}

function normaliseReference(value: string): string {
  return value.trim().toLowerCase();
}

/**
 * Finds the first defensible "arrival" position: the vehicle must first be
 * observed *outside* the destination geofence at some point in the window
 * (proving an actual trip happened), then the first position back *inside*
 * it afterwards is treated as arrival. This deliberately avoids treating a
 * vehicle that never left the site (or the very first, already-inside
 * reading) as a meaningful "arrival" event.
 */
function findGeofenceArrival(sortedEvents: TrackerEventLike[], geofence: GeofenceLike): TrackerEventLike | null {
  let hasLeft = false;
  for (const event of sortedEvents) {
    if (event.latitude == null || event.longitude == null) continue;
    const inside = isWithinGeofence({ latitude: event.latitude, longitude: event.longitude }, geofence);
    if (!inside) {
      hasLeft = true;
      continue;
    }
    if (inside && hasLeft) return event;
  }
  return null;
}

export function computeTrackerReconciliation(input: ComputeTrackerReconciliationInput): ComputeTrackerReconciliationResult {
  // Only events with usable (non-UNAVAILABLE) freshness count as "available
  // tracker data" — a purely stale/unavailable reading must not be treated
  // as evidence either way (GPS-006).
  const usableEvents = input.events.filter((event) => event.freshness !== "UNAVAILABLE");
  if (usableEvents.length === 0) {
    return { trackerDataAvailable: false, arrivalComparisonState: "DATA_UNAVAILABLE", driverComparisonState: "NOT_COMPARABLE", discrepancies: [] };
  }

  const sorted = [...usableEvents].sort((a, b) => a.recordedAt.getTime() - b.recordedAt.getTime());
  const discrepancies: TrackerDiscrepancyDraft[] = [];

  // --- Return-time variance: defensible geofence-arrival event vs. gate return time ---
  let arrivalComparisonState: TrackerArrivalComparisonState = "ARRIVAL_NOT_OBSERVABLE";
  const arrivalEvent = input.returnSiteGeofence ? findGeofenceArrival(sorted, input.returnSiteGeofence) : null;
  if (arrivalEvent) {
    const returnVarianceMs = Math.abs(arrivalEvent.recordedAt.getTime() - input.returnGateEventAt.getTime());
    const returnVarianceMinutes = returnVarianceMs / 60_000;
    if (returnVarianceMinutes > input.thresholds.returnTimeVarianceMinutes) {
      arrivalComparisonState = "VARIANCE";
      discrepancies.push({
        category: "TRACKER_RETURN_TIME_VARIANCE",
        severity: returnVarianceMinutes > input.thresholds.returnTimeVarianceMinutes * 4 ? "HIGH" : "MEDIUM",
        description: `Tracker observed this vehicle entering the return site's geofence ${Math.round(returnVarianceMinutes)} minutes ${arrivalEvent.recordedAt < input.returnGateEventAt ? "before" : "after"} the gate-recorded return time.`,
        departureValue: null,
        returnValue: arrivalEvent.recordedAt.toISOString(),
        deltaValue: Math.round(returnVarianceMinutes),
      });
    } else {
      arrivalComparisonState = "MATCHED";
    }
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

  // --- Driver-identity mismatch: exact comparison against a trusted mapping only ---
  let driverComparisonState: TrackerDriverComparisonState = "NOT_COMPARABLE";
  const driverEvent = [...sorted].reverse().find((event) => event.driverReference?.trim());
  if (driverEvent?.driverReference && input.assignedDriverMappedReference) {
    const reported = normaliseReference(driverEvent.driverReference);
    const mapped = normaliseReference(input.assignedDriverMappedReference);
    if (reported !== mapped) {
      driverComparisonState = "MISMATCH";
      // Never persist/display the raw provider driver reference here — it
      // may be PII (a phone number, device serial, etc.) and this
      // discrepancy is visible to anyone with reconciliation:VIEW, a much
      // broader audience than the telematics:CONFIGURE mapping-management
      // boundary that guards the raw value everywhere else (see
      // driver-tracker-mapping-repository.ts's own fingerprinting). Only a
      // stable fingerprint is stored, matching that same convention; the
      // full mapping history (with its own permission gate) is the correct
      // place to recover the actual reference for investigation.
      discrepancies.push({
        category: "TRACKER_DRIVER_MISMATCH",
        severity: "MEDIUM",
        description: "Tracker's reported driver reference does not match the tenant-mapped provider reference for the driver assigned to this movement. Provider-reported identity is advisory, not authoritative.",
        departureValue: `fingerprint:${fingerprintProviderReference(input.assignedDriverMappedReference)}`,
        returnValue: `fingerprint:${fingerprintProviderReference(driverEvent.driverReference)}`,
        deltaValue: null,
      });
    } else {
      driverComparisonState = "MATCHED";
    }
  }

  return { trackerDataAvailable: true, arrivalComparisonState, driverComparisonState, discrepancies };
}
