import "server-only";
import { prisma } from "@/lib/db/prisma";
import { getActiveTemplateForCategory } from "@/lib/repositories/inspection-template-repository";
import type { InspectionItem, GateEventDirection } from "@/generated/prisma/client";

export interface DueInspectionItemEntry {
  item: InspectionItem;
  due: boolean;
  lastCompletedAt: Date | null;
  lastCompletedOdometer: number | null;
  nextDueAt: Date | null;
  nextDueOdometer: number | null;
}

/**
 * The vehicle-facing form of GateEventDirection ("which leg is the vehicle
 * physically on") translated to the checklist-facing question ("is the
 * vehicle leaving or coming back") — a gate can be configured BOTH
 * (entry+exit through one boom), so this mapping lives here rather than
 * assuming GateEventDirection only ever takes EXIT/ENTRY values.
 */
function movementDirectionFor(gateEventDirection: GateEventDirection): "DEPARTURE" | "RETURN" {
  return gateEventDirection === "ENTRY" ? "RETURN" : "DEPARTURE";
}

/**
 * Most recent completion of each of the given inspection items, for this
 * specific vehicle — one query, reduced in JS rather than a SQL GROUP BY,
 * since the result set is bounded (cadence-typed items on one template x a
 * vehicle's own gate-event history, not the whole tenant).
 */
async function getLastCompletionsForVehicle(tenantId: string, vehicleId: string, inspectionItemIds: string[]) {
  const map = new Map<string, { recordedAt: Date; vehicleOdometerAtCompletion: number | null }>();
  if (inspectionItemIds.length === 0) return map;

  const rows = await prisma.gateEventInspectionItem.findMany({
    where: { tenantId, inspectionItemId: { in: inspectionItemIds }, gateEvent: { vehicleId } },
    orderBy: { recordedAt: "desc" },
    select: { inspectionItemId: true, recordedAt: true, vehicleOdometerAtCompletion: true },
  });
  for (const row of rows) {
    if (!map.has(row.inspectionItemId)) {
      map.set(row.inspectionItemId, { recordedAt: row.recordedAt, vehicleOdometerAtCompletion: row.vehicleOdometerAtCompletion });
    }
  }
  return map;
}

/**
 * The core scheduling decision Pilot V1 requires and the pre-existing
 * gate-event flow never made: given a vehicle and which leg of the movement
 * it's on, which of its active template's inspection items are actually due
 * *now* — not "every item in the template, every time" (see
 * gate-event-repository.ts's previous getActiveTemplateForCategory-only
 * selection, which had no concept of direction or cadence at all).
 *
 * Returns every direction-eligible item (not just due ones) with its due
 * state and last-completed/next-due metadata, so a caller can show either
 * "what's due today" (gate flow) or "the full schedule state" (a future
 * fleet-wide due-soon view) from the same computation.
 */
export async function getInspectionScheduleForVehicle(
  tenantId: string,
  vehicleId: string,
  gateEventDirection: GateEventDirection,
  now: Date = new Date(),
): Promise<DueInspectionItemEntry[]> {
  const vehicle = await prisma.vehicle.findFirst({ where: { tenantId, id: vehicleId } });
  if (!vehicle) return [];

  const template = await getActiveTemplateForCategory(tenantId, vehicle.category);
  if (!template) return [];

  const movementDirection = movementDirectionFor(gateEventDirection);
  const eligible = template.items.filter((item) => item.direction === "BOTH" || item.direction === movementDirection);

  const cadenceItemIds = eligible.filter((item) => item.cadenceType !== "EVERY_MOVEMENT").map((item) => item.id);
  const lastCompletions = await getLastCompletionsForVehicle(tenantId, vehicleId, cadenceItemIds);

  return eligible.map((item) => {
    if (item.cadenceType === "EVERY_MOVEMENT") {
      const last = lastCompletions.get(item.id);
      return {
        item,
        due: true,
        lastCompletedAt: last?.recordedAt ?? null,
        lastCompletedOdometer: last?.vehicleOdometerAtCompletion ?? null,
        nextDueAt: null,
        nextDueOdometer: null,
      };
    }

    const last = lastCompletions.get(item.id);
    if (!last) {
      // Never completed for this vehicle — due by definition, nothing to
      // project a "next due" from yet.
      return { item, due: true, lastCompletedAt: null, lastCompletedOdometer: null, nextDueAt: null, nextDueOdometer: null };
    }

    let dueByTime = false;
    let nextDueAt: Date | null = null;
    if (item.cadenceIntervalDays != null && (item.cadenceType === "TIME_INTERVAL" || item.cadenceType === "TIME_OR_DISTANCE_INTERVAL")) {
      nextDueAt = new Date(last.recordedAt.getTime() + item.cadenceIntervalDays * 86_400_000);
      dueByTime = now >= nextDueAt;
    }

    let dueByDistance = false;
    let nextDueOdometer: number | null = null;
    if (
      item.cadenceIntervalKm != null &&
      (item.cadenceType === "DISTANCE_INTERVAL" || item.cadenceType === "TIME_OR_DISTANCE_INTERVAL") &&
      last.vehicleOdometerAtCompletion != null &&
      vehicle.odometerReading != null
    ) {
      const computedNextDueOdometer = last.vehicleOdometerAtCompletion + item.cadenceIntervalKm;
      nextDueOdometer = computedNextDueOdometer;
      dueByDistance = vehicle.odometerReading >= computedNextDueOdometer;
    }

    const due = item.cadenceType === "TIME_INTERVAL" ? dueByTime : item.cadenceType === "DISTANCE_INTERVAL" ? dueByDistance : dueByTime || dueByDistance;

    return {
      item,
      due,
      lastCompletedAt: last.recordedAt,
      lastCompletedOdometer: last.vehicleOdometerAtCompletion,
      nextDueAt,
      nextDueOdometer,
    };
  });
}

/** Convenience wrapper for the gate flow, which only ever wants the due subset. */
export async function getDueInspectionItemsForGateEvent(tenantId: string, vehicleId: string, gateEventDirection: GateEventDirection, now: Date = new Date()) {
  const schedule = await getInspectionScheduleForVehicle(tenantId, vehicleId, gateEventDirection, now);
  return schedule.filter((entry) => entry.due);
}
