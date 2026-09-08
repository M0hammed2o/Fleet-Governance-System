import { describe, expect, it } from "vitest";
import { prisma } from "@/lib/db/prisma";
import { getInspectionScheduleForVehicle, getDueInspectionItemsForGateEvent } from "@/lib/repositories/inspection-cadence-repository";
import { createTenant, createSite, createGate, createDriver, createVehicle, createRole, createUser } from "./helpers/fixtures";

/**
 * Pilot V1 scheduling/cadence requirement — see project memory
 * "project-genbridge-v1-redesign" for the gap analysis this closes.
 * getActiveTemplateForCategory alone (pre-existing) had no concept of
 * departure vs. return, or of an item being due only every N days/km; this
 * is the regression coverage for the due-calculation logic that fills that
 * gap, since a wrong answer here directly changes what a gate officer is
 * asked to check.
 */

async function movementFor(tenantId: string, siteId: string, vehicleId: string, driverId: string, requesterUserId: string) {
  return prisma.movementAuthorisation.create({
    data: { tenantId, siteId, vehicleId, driverId, requesterUserId, referenceCode: `CADENCE-${crypto.randomUUID()}`, movementType: "DELIVERY", status: "COMPLETED", purpose: "Inspection cadence test" },
  });
}

async function templateWithItems(tenantId: string, items: Array<{
  label: string;
  direction?: "BOTH" | "DEPARTURE" | "RETURN";
  cadenceType?: "EVERY_MOVEMENT" | "TIME_INTERVAL" | "DISTANCE_INTERVAL" | "TIME_OR_DISTANCE_INTERVAL";
  cadenceIntervalDays?: number;
  cadenceIntervalKm?: number;
}>) {
  const template = await prisma.inspectionTemplate.create({ data: { tenantId, name: `Cadence Test Template ${crypto.randomUUID()}`, version: 1, isActive: true } });
  const created = [];
  for (const [index, item] of items.entries()) {
    created.push(
      await prisma.inspectionItem.create({
        data: {
          templateId: template.id,
          section: "EXTERIOR_CONDITION",
          label: item.label,
          sortOrder: index,
          direction: item.direction ?? "BOTH",
          cadenceType: item.cadenceType ?? "EVERY_MOVEMENT",
          cadenceIntervalDays: item.cadenceIntervalDays,
          cadenceIntervalKm: item.cadenceIntervalKm,
        },
      }),
    );
  }
  return { template, items: created };
}

async function completeItem(tenantId: string, gateEventId: string, inspectionItemId: string, recordedByUserId: string, recordedAt: Date, vehicleOdometerAtCompletion: number | null) {
  return prisma.gateEventInspectionItem.create({
    data: { tenantId, gateEventId, inspectionItemId, outcome: "PASS", recordedByUserId, recordedAt, vehicleOdometerAtCompletion },
  });
}

describe("getInspectionScheduleForVehicle — direction eligibility", () => {
  it("shows a BOTH-direction item on both legs, and a DEPARTURE/RETURN-only item on just its own leg", async () => {
    const tenant = await createTenant();
    const vehicle = await createVehicle(tenant.id);
    const { items } = await templateWithItems(tenant.id, [
      { label: "Quick walk-around", direction: "BOTH" },
      { label: "Departure-only check", direction: "DEPARTURE" },
      { label: "Return-only check", direction: "RETURN" },
    ]);

    const departureSchedule = await getInspectionScheduleForVehicle(tenant.id, vehicle.id, "EXIT");
    const departureLabels = departureSchedule.map((entry) => entry.item.label);
    expect(departureLabels).toContain("Quick walk-around");
    expect(departureLabels).toContain("Departure-only check");
    expect(departureLabels).not.toContain("Return-only check");
    expect(departureSchedule.every((entry) => entry.due)).toBe(true); // all EVERY_MOVEMENT

    const returnSchedule = await getInspectionScheduleForVehicle(tenant.id, vehicle.id, "ENTRY");
    const returnLabels = returnSchedule.map((entry) => entry.item.label);
    expect(returnLabels).toContain("Quick walk-around");
    expect(returnLabels).toContain("Return-only check");
    expect(returnLabels).not.toContain("Departure-only check");
    expect(items).toHaveLength(3);
  });
});

describe("getInspectionScheduleForVehicle — time-based cadence", () => {
  it("is due when never completed, not due within the interval, and due again once the interval has elapsed", async () => {
    const tenant = await createTenant();
    const site = await createSite(tenant.id);
    const gate = await createGate(tenant.id, site.id);
    const vehicle = await createVehicle(tenant.id);
    const driver = await createDriver(tenant.id);
    const role = await createRole(tenant.id);
    const user = await createUser({ tenantId: tenant.id, roleId: role.id, email: `${crypto.randomUUID()}@example.test` });
    const { items } = await templateWithItems(tenant.id, [{ label: "Full tyre check", cadenceType: "TIME_INTERVAL", cadenceIntervalDays: 7 }]);
    const item = items[0];

    // Never completed -> due.
    const neverDone = await getInspectionScheduleForVehicle(tenant.id, vehicle.id, "EXIT");
    expect(neverDone[0]).toMatchObject({ due: true, lastCompletedAt: null });

    // Completed 2 days ago (within the 7-day interval) -> not due, and
    // nextDueAt should be 5 days from now.
    const movement = await movementFor(tenant.id, site.id, vehicle.id, driver.id, user.id);
    const gateEvent = await prisma.gateEvent.create({ data: { tenantId: tenant.id, siteId: site.id, gateId: gate.id, vehicleId: vehicle.id, driverId: driver.id, direction: "EXIT", status: "COMPLETED", movementAuthorisationId: movement.id, securityOfficerUserId: user.id } });
    const twoDaysAgo = new Date(Date.now() - 2 * 86_400_000);
    await completeItem(tenant.id, gateEvent.id, item.id, user.id, twoDaysAgo, null);

    const withinInterval = await getInspectionScheduleForVehicle(tenant.id, vehicle.id, "EXIT");
    expect(withinInterval[0].due).toBe(false);
    expect(withinInterval[0].lastCompletedAt?.getTime()).toBeCloseTo(twoDaysAgo.getTime(), -2);
    expect(withinInterval[0].nextDueAt?.getTime()).toBeCloseTo(twoDaysAgo.getTime() + 7 * 86_400_000, -2);

    // Re-completed 10 days ago (past the 7-day interval) -> due again.
    const tenDaysAgo = new Date(Date.now() - 10 * 86_400_000);
    await prisma.gateEventInspectionItem.update({ where: { gateEventId_inspectionItemId: { gateEventId: gateEvent.id, inspectionItemId: item.id } }, data: { recordedAt: tenDaysAgo } });
    const pastInterval = await getInspectionScheduleForVehicle(tenant.id, vehicle.id, "EXIT");
    expect(pastInterval[0].due).toBe(true);
  });
});

describe("getInspectionScheduleForVehicle — distance-based cadence", () => {
  it("uses the odometer snapshot at last completion, not the raw current reading alone", async () => {
    const tenant = await createTenant();
    const site = await createSite(tenant.id);
    const gate = await createGate(tenant.id, site.id);
    const vehicle = await createVehicle(tenant.id);
    await prisma.vehicle.update({ where: { id: vehicle.id }, data: { odometerReading: 15_000 } });
    const driver = await createDriver(tenant.id);
    const role = await createRole(tenant.id);
    const user = await createUser({ tenantId: tenant.id, roleId: role.id, email: `${crypto.randomUUID()}@example.test` });
    const { items } = await templateWithItems(tenant.id, [{ label: "Tread-depth inspection", cadenceType: "DISTANCE_INTERVAL", cadenceIntervalKm: 5000 }]);
    const item = items[0];

    const movement = await movementFor(tenant.id, site.id, vehicle.id, driver.id, user.id);
    const gateEvent = await prisma.gateEvent.create({ data: { tenantId: tenant.id, siteId: site.id, gateId: gate.id, vehicleId: vehicle.id, driverId: driver.id, direction: "EXIT", status: "COMPLETED", movementAuthorisationId: movement.id, securityOfficerUserId: user.id } });
    // Last completed at 12,000 km; interval 5,000 km -> next due at 17,000 km.
    await completeItem(tenant.id, gateEvent.id, item.id, user.id, new Date(), 12_000);

    const belowThreshold = await getInspectionScheduleForVehicle(tenant.id, vehicle.id, "EXIT");
    expect(belowThreshold[0]).toMatchObject({ due: false, lastCompletedOdometer: 12_000, nextDueOdometer: 17_000 });

    await prisma.vehicle.update({ where: { id: vehicle.id }, data: { odometerReading: 17_500 } });
    const pastThreshold = await getInspectionScheduleForVehicle(tenant.id, vehicle.id, "EXIT");
    expect(pastThreshold[0].due).toBe(true);
  });
});

describe("getDueInspectionItemsForGateEvent", () => {
  it("returns only the due subset, filtering out not-yet-due cadence items", async () => {
    const tenant = await createTenant();
    const site = await createSite(tenant.id);
    const gate = await createGate(tenant.id, site.id);
    const vehicle = await createVehicle(tenant.id);
    const driver = await createDriver(tenant.id);
    const role = await createRole(tenant.id);
    const user = await createUser({ tenantId: tenant.id, roleId: role.id, email: `${crypto.randomUUID()}@example.test` });
    const { items } = await templateWithItems(tenant.id, [
      { label: "Quick walk-around" },
      { label: "Full tyre check", cadenceType: "TIME_INTERVAL", cadenceIntervalDays: 7 },
    ]);
    const [walkAround, tyreCheck] = items;

    const movement = await movementFor(tenant.id, site.id, vehicle.id, driver.id, user.id);
    const gateEvent = await prisma.gateEvent.create({ data: { tenantId: tenant.id, siteId: site.id, gateId: gate.id, vehicleId: vehicle.id, driverId: driver.id, direction: "EXIT", status: "COMPLETED", movementAuthorisationId: movement.id, securityOfficerUserId: user.id } });
    await completeItem(tenant.id, gateEvent.id, tyreCheck.id, user.id, new Date(), null); // just done -> not due again

    const due = await getDueInspectionItemsForGateEvent(tenant.id, vehicle.id, "EXIT");
    const dueLabels = due.map((entry) => entry.item.label);
    expect(dueLabels).toContain(walkAround.label);
    expect(dueLabels).not.toContain(tyreCheck.label);
  });
});
