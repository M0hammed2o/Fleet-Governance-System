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

describe("computeTrackerReconciliation", () => {
  it("reports trackerDataAvailable: false and no discrepancies when there is no usable tracker data", () => {
    const result = computeTrackerReconciliation({
      returnGateEventAt: new Date("2026-08-30T10:00:00.000Z"),
      returnGateOdometerKm: 1100,
      assignedDriverName: "Thabo Nkosi",
      assignedDriverEmployeeNumber: "EMP-001",
      events: [],
      thresholds: DEFAULT_TRACKER_THRESHOLDS,
    });
    expect(result.trackerDataAvailable).toBe(false);
    expect(result.discrepancies).toHaveLength(0);
  });

  it("never fabricates a match from purely UNAVAILABLE-freshness events", () => {
    const result = computeTrackerReconciliation({
      returnGateEventAt: new Date("2026-08-30T10:00:00.000Z"),
      returnGateOdometerKm: 1100,
      assignedDriverName: "Thabo Nkosi",
      assignedDriverEmployeeNumber: "EMP-001",
      events: [trackerEvent({ freshness: "UNAVAILABLE" })],
      thresholds: DEFAULT_TRACKER_THRESHOLDS,
    });
    expect(result.trackerDataAvailable).toBe(false);
  });

  it("reports no discrepancy when tracker data matches the gate record within tolerance", () => {
    const result = computeTrackerReconciliation({
      returnGateEventAt: new Date("2026-08-30T10:00:00.000Z"),
      returnGateOdometerKm: 1100,
      assignedDriverName: "Thabo Nkosi",
      assignedDriverEmployeeNumber: "EMP-001",
      events: [trackerEvent({ recordedAt: new Date("2026-08-30T10:01:00.000Z"), odometerKm: 1102 })],
      thresholds: DEFAULT_TRACKER_THRESHOLDS,
    });
    expect(result.trackerDataAvailable).toBe(true);
    expect(result.discrepancies).toHaveLength(0);
  });

  it("flags a return-time variance beyond tolerance", () => {
    const result = computeTrackerReconciliation({
      returnGateEventAt: new Date("2026-08-30T17:10:00.000Z"),
      returnGateOdometerKm: 86675,
      assignedDriverName: "Thabo Nkosi",
      assignedDriverEmployeeNumber: "EMP-001",
      events: [trackerEvent({ recordedAt: new Date("2026-08-30T16:54:00.000Z"), odometerKm: 86675 })],
      thresholds: DEFAULT_TRACKER_THRESHOLDS,
    });
    const variance = result.discrepancies.find((d) => d.category === "TRACKER_RETURN_TIME_VARIANCE");
    expect(variance).toBeDefined();
    expect(variance?.deltaValue).toBe(16);
  });

  it("flags an odometer variance beyond tolerance (66km example)", () => {
    const result = computeTrackerReconciliation({
      returnGateEventAt: new Date("2026-08-30T17:10:00.000Z"),
      returnGateOdometerKm: 86675,
      assignedDriverName: "Thabo Nkosi",
      assignedDriverEmployeeNumber: "EMP-001",
      events: [trackerEvent({ recordedAt: new Date("2026-08-30T17:10:00.000Z"), odometerKm: 86741 })],
      thresholds: DEFAULT_TRACKER_THRESHOLDS,
    });
    const variance = result.discrepancies.find((d) => d.category === "TRACKER_ODOMETER_VARIANCE");
    expect(variance).toBeDefined();
    expect(variance?.deltaValue).toBe(66);
  });

  it("flags a driver-identity mismatch when the tracker reference shares no resemblance to the assigned driver", () => {
    const result = computeTrackerReconciliation({
      returnGateEventAt: new Date("2026-08-30T10:00:00.000Z"),
      returnGateOdometerKm: 1100,
      assignedDriverName: "Thabo Nkosi",
      assignedDriverEmployeeNumber: "EMP-001",
      events: [trackerEvent({ recordedAt: new Date("2026-08-30T10:00:00.000Z"), odometerKm: 1100, driverReference: "DRV-9999-UNKNOWN" })],
      thresholds: DEFAULT_TRACKER_THRESHOLDS,
    });
    expect(result.discrepancies.some((d) => d.category === "TRACKER_DRIVER_MISMATCH")).toBe(true);
  });

  it("does not flag a driver match when the tracker reference is the assigned employee number", () => {
    const result = computeTrackerReconciliation({
      returnGateEventAt: new Date("2026-08-30T10:00:00.000Z"),
      returnGateOdometerKm: 1100,
      assignedDriverName: "Thabo Nkosi",
      assignedDriverEmployeeNumber: "EMP-001",
      events: [trackerEvent({ recordedAt: new Date("2026-08-30T10:00:00.000Z"), odometerKm: 1100, driverReference: "EMP-001" })],
      thresholds: DEFAULT_TRACKER_THRESHOLDS,
    });
    expect(result.discrepancies.some((d) => d.category === "TRACKER_DRIVER_MISMATCH")).toBe(false);
  });
});
