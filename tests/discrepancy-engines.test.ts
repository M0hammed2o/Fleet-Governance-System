import { describe, it, expect } from "vitest";
import { computeReconciliationDiscrepancies, type InspectionReadingLike } from "@/lib/reconciliation/discrepancy-engine";
import { computeTrackerReconciliation, type TrackerEventLike } from "@/lib/reconciliation/tracker-discrepancy-engine";

function reading(overrides: Partial<InspectionReadingLike>): InspectionReadingLike {
  return {
    inspectionItemId: "item-1",
    section: "OPERATIONAL_INFO",
    label: "Odometer reading recorded",
    responseType: "READING",
    unit: "km",
    outcome: "PASS",
    readingValue: "1000",
    ...overrides,
  };
}

describe("computeReconciliationDiscrepancies — configurable thresholds", () => {
  it("uses the original hard-coded defaults when no thresholds are supplied", () => {
    const result = computeReconciliationDiscrepancies({
      departureItems: [reading({ readingValue: "1000" })],
      returnItems: [reading({ readingValue: "1100" })],
      expectedDistanceKm: 80,
    });
    // 100km actual vs 80km expected * 1.15 default tolerance = 92km ceiling -> exceeded
    expect(result.discrepancies.some((d) => d.category === "ODOMETER")).toBe(true);
  });

  it("a looser tenant-configured odometer tolerance suppresses the same discrepancy", () => {
    const result = computeReconciliationDiscrepancies({
      departureItems: [reading({ readingValue: "1000" })],
      returnItems: [reading({ readingValue: "1100" })],
      expectedDistanceKm: 80,
      thresholds: { fuelDropThresholdPercent: 75, odometerVarianceTolerancePercent: 50 },
    });
    // 100km actual vs 80km expected * 1.50 = 120km ceiling -> not exceeded
    expect(result.discrepancies.some((d) => d.category === "ODOMETER")).toBe(false);
  });

  it("a tighter tenant-configured fuel threshold raises a discrepancy the default would have missed", () => {
    const departure = [reading({ inspectionItemId: "fuel-1", label: "Fuel level recorded", unit: "%", readingValue: "80" })];
    const returnItems = [reading({ inspectionItemId: "fuel-1", label: "Fuel level recorded", unit: "%", readingValue: "50" })];
    const withDefault = computeReconciliationDiscrepancies({ departureItems: departure, returnItems, expectedDistanceKm: null });
    expect(withDefault.discrepancies.some((d) => d.category === "FUEL")).toBe(false);

    const withTighter = computeReconciliationDiscrepancies({
      departureItems: departure,
      returnItems,
      expectedDistanceKm: null,
      thresholds: { fuelDropThresholdPercent: 20, odometerVarianceTolerancePercent: 15 },
    });
    expect(withTighter.discrepancies.some((d) => d.category === "FUEL")).toBe(true);
  });
});

function trackerEvent(overrides: Partial<TrackerEventLike>): TrackerEventLike {
  return {
    recordedAt: new Date("2026-08-30T10:00:00.000Z"),
    odometerKm: 1100,
    latitude: -26.2,
    longitude: 28.0,
    speedKmh: 0,
    driverReference: null,
    freshness: "FRESH",
    ...overrides,
  };
}

const DEFAULT_TRACKER_THRESHOLDS = { returnTimeVarianceMinutes: 15, odometerVarianceKm: 5 };
// Small radius around a fixed point (Johannesburg CBD-ish) — events either
// land inside it (the "site") or well outside (the "away from site").
const RETURN_SITE_GEOFENCE = { centerLatitude: -26.2041, centerLongitude: 28.0473, radiusMeters: 200 };
const INSIDE_SITE = { latitude: -26.2041, longitude: 28.0473 };
const AWAY_FROM_SITE = { latitude: -26.5, longitude: 28.5 };

describe("computeTrackerReconciliation", () => {
  it("reports trackerDataAvailable: false and DATA_UNAVAILABLE when there is no usable tracker data", () => {
    const result = computeTrackerReconciliation({
      returnGateEventAt: new Date("2026-08-30T10:00:00.000Z"),
      returnGateOdometerKm: 1100,
      assignedDriverMappedReference: "EMP-001",
      returnSiteGeofence: RETURN_SITE_GEOFENCE,
      events: [],
      thresholds: DEFAULT_TRACKER_THRESHOLDS,
    });
    expect(result.trackerDataAvailable).toBe(false);
    expect(result.arrivalComparisonState).toBe("DATA_UNAVAILABLE");
    expect(result.discrepancies).toHaveLength(0);
  });

  it("never fabricates a match from purely UNAVAILABLE-freshness events", () => {
    const result = computeTrackerReconciliation({
      returnGateEventAt: new Date("2026-08-30T10:00:00.000Z"),
      returnGateOdometerKm: 1100,
      assignedDriverMappedReference: "EMP-001",
      returnSiteGeofence: RETURN_SITE_GEOFENCE,
      events: [trackerEvent({ freshness: "UNAVAILABLE" })],
      thresholds: DEFAULT_TRACKER_THRESHOLDS,
    });
    expect(result.trackerDataAvailable).toBe(false);
  });

  it("is ARRIVAL_NOT_OBSERVABLE when data exists but no site geofence is configured", () => {
    const result = computeTrackerReconciliation({
      returnGateEventAt: new Date("2026-08-30T10:00:00.000Z"),
      returnGateOdometerKm: 1100,
      assignedDriverMappedReference: null,
      returnSiteGeofence: null,
      events: [trackerEvent({ recordedAt: new Date("2026-08-30T10:01:00.000Z"), odometerKm: 1102, ...INSIDE_SITE })],
      thresholds: DEFAULT_TRACKER_THRESHOLDS,
    });
    expect(result.trackerDataAvailable).toBe(true);
    expect(result.arrivalComparisonState).toBe("ARRIVAL_NOT_OBSERVABLE");
    expect(result.discrepancies.some((d) => d.category === "TRACKER_RETURN_TIME_VARIANCE")).toBe(false);
  });

  it("is ARRIVAL_NOT_OBSERVABLE when the vehicle never shows a leave-then-return pattern into the site (always inside)", () => {
    const result = computeTrackerReconciliation({
      returnGateEventAt: new Date("2026-08-30T10:00:00.000Z"),
      returnGateOdometerKm: 1100,
      assignedDriverMappedReference: null,
      returnSiteGeofence: RETURN_SITE_GEOFENCE,
      events: [
        trackerEvent({ recordedAt: new Date("2026-08-30T09:00:00.000Z"), ...INSIDE_SITE }),
        trackerEvent({ recordedAt: new Date("2026-08-30T10:00:00.000Z"), ...INSIDE_SITE }),
      ],
      thresholds: DEFAULT_TRACKER_THRESHOLDS,
    });
    expect(result.arrivalComparisonState).toBe("ARRIVAL_NOT_OBSERVABLE");
  });

  it("is MATCHED when a defensible geofence-arrival event lands within tolerance of the gate return time", () => {
    const result = computeTrackerReconciliation({
      returnGateEventAt: new Date("2026-08-30T10:00:00.000Z"),
      returnGateOdometerKm: 1100,
      assignedDriverMappedReference: null,
      returnSiteGeofence: RETURN_SITE_GEOFENCE,
      events: [
        trackerEvent({ recordedAt: new Date("2026-08-30T09:30:00.000Z"), ...AWAY_FROM_SITE }),
        trackerEvent({ recordedAt: new Date("2026-08-30T10:01:00.000Z"), odometerKm: 1102, ...INSIDE_SITE }),
      ],
      thresholds: DEFAULT_TRACKER_THRESHOLDS,
    });
    expect(result.arrivalComparisonState).toBe("MATCHED");
    expect(result.discrepancies.some((d) => d.category === "TRACKER_RETURN_TIME_VARIANCE")).toBe(false);
  });

  it("flags a VARIANCE return-time discrepancy using the geofence-arrival event, not just the latest position", () => {
    const result = computeTrackerReconciliation({
      returnGateEventAt: new Date("2026-08-30T17:10:00.000Z"),
      returnGateOdometerKm: 86675,
      assignedDriverMappedReference: null,
      returnSiteGeofence: RETURN_SITE_GEOFENCE,
      events: [
        trackerEvent({ recordedAt: new Date("2026-08-30T16:00:00.000Z"), ...AWAY_FROM_SITE }),
        // Arrival (leave-then-return) happens here, 16 minutes before the gate return —
        trackerEvent({ recordedAt: new Date("2026-08-30T16:54:00.000Z"), odometerKm: 86675, ...INSIDE_SITE }),
        // — a later "latest position" reading still inside the site must not be mistaken for arrival.
        trackerEvent({ recordedAt: new Date("2026-08-30T17:20:00.000Z"), odometerKm: 86675, ...INSIDE_SITE }),
      ],
      thresholds: DEFAULT_TRACKER_THRESHOLDS,
    });
    const variance = result.discrepancies.find((d) => d.category === "TRACKER_RETURN_TIME_VARIANCE");
    expect(result.arrivalComparisonState).toBe("VARIANCE");
    expect(variance).toBeDefined();
    expect(variance?.deltaValue).toBe(16);
  });

  it("flags an odometer variance beyond tolerance (66km example)", () => {
    const result = computeTrackerReconciliation({
      returnGateEventAt: new Date("2026-08-30T17:10:00.000Z"),
      returnGateOdometerKm: 86675,
      assignedDriverMappedReference: null,
      returnSiteGeofence: RETURN_SITE_GEOFENCE,
      events: [trackerEvent({ recordedAt: new Date("2026-08-30T17:10:00.000Z"), odometerKm: 86741, ...INSIDE_SITE })],
      thresholds: DEFAULT_TRACKER_THRESHOLDS,
    });
    const variance = result.discrepancies.find((d) => d.category === "TRACKER_ODOMETER_VARIANCE");
    expect(variance).toBeDefined();
    expect(variance?.deltaValue).toBe(66);
  });

  it("is NOT_COMPARABLE when no trusted driver mapping exists — never guesses from a name", () => {
    const result = computeTrackerReconciliation({
      returnGateEventAt: new Date("2026-08-30T10:00:00.000Z"),
      returnGateOdometerKm: 1100,
      assignedDriverMappedReference: null,
      returnSiteGeofence: RETURN_SITE_GEOFENCE,
      events: [trackerEvent({ recordedAt: new Date("2026-08-30T10:00:00.000Z"), odometerKm: 1100, driverReference: "DRV-9999-UNKNOWN", ...INSIDE_SITE })],
      thresholds: DEFAULT_TRACKER_THRESHOLDS,
    });
    expect(result.driverComparisonState).toBe("NOT_COMPARABLE");
    expect(result.discrepancies.some((d) => d.category === "TRACKER_DRIVER_MISMATCH")).toBe(false);
  });

  it("flags MISMATCH when the tracker reference differs from the trusted mapped reference", () => {
    const result = computeTrackerReconciliation({
      returnGateEventAt: new Date("2026-08-30T10:00:00.000Z"),
      returnGateOdometerKm: 1100,
      assignedDriverMappedReference: "DRV-0001-TRUSTED",
      returnSiteGeofence: RETURN_SITE_GEOFENCE,
      events: [trackerEvent({ recordedAt: new Date("2026-08-30T10:00:00.000Z"), odometerKm: 1100, driverReference: "DRV-9999-UNKNOWN", ...INSIDE_SITE })],
      thresholds: DEFAULT_TRACKER_THRESHOLDS,
    });
    expect(result.driverComparisonState).toBe("MISMATCH");
    const mismatch = result.discrepancies.find((d) => d.category === "TRACKER_DRIVER_MISMATCH");
    expect(mismatch).toBeDefined();
    // Security regression guard: the raw provider driver reference (which
    // may be PII) must never be persisted/displayed in a discrepancy —
    // only a fingerprint, matching the mapping repositories' own
    // never-return-the-raw-value convention.
    expect(mismatch?.departureValue).not.toContain("DRV-0001-TRUSTED");
    expect(mismatch?.returnValue).not.toContain("DRV-9999-UNKNOWN");
    expect(mismatch?.departureValue).toMatch(/^fingerprint:[0-9a-f]{16}$/);
    expect(mismatch?.returnValue).toMatch(/^fingerprint:[0-9a-f]{16}$/);
  });

  it("is MATCHED when the tracker reference exactly equals the trusted mapped reference", () => {
    const result = computeTrackerReconciliation({
      returnGateEventAt: new Date("2026-08-30T10:00:00.000Z"),
      returnGateOdometerKm: 1100,
      assignedDriverMappedReference: "DRV-0001-TRUSTED",
      returnSiteGeofence: RETURN_SITE_GEOFENCE,
      events: [trackerEvent({ recordedAt: new Date("2026-08-30T10:00:00.000Z"), odometerKm: 1100, driverReference: "drv-0001-trusted", ...INSIDE_SITE })],
      thresholds: DEFAULT_TRACKER_THRESHOLDS,
    });
    expect(result.driverComparisonState).toBe("MATCHED");
    expect(result.discrepancies.some((d) => d.category === "TRACKER_DRIVER_MISMATCH")).toBe(false);
  });
});
