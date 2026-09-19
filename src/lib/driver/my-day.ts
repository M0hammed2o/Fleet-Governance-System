import "server-only";
import { prisma } from "@/lib/db/prisma";
import { tenantWhere } from "@/lib/db/tenant-scope";
import type { AuthenticatedSession } from "@/lib/auth/session";
import { isMovementOverdue, overdueCutoff } from "@/lib/movements/overdue";
import { getGovernanceSettingValue, GOVERNANCE_SETTING_KEYS } from "@/lib/repositories/governance-settings-repository";
// `satisfies` keeps enum literals from widening to `string` as they pass through
// tenantWhere's generic — the same idiom the other repositories use.
import type { Prisma } from "@/generated/prisma/client";

/**
 * "My Day" — everything a driver needs to do their job, and nothing else (persona audit
 * DR1-DR8, Option B: a read-only driver experience inside the existing Staff app).
 *
 * The one rule that makes this safe: the Driver record is resolved from the signed-in user's
 * own Driver.userId link, inside the tenant scope. No id is ever accepted from the client, so
 * there is no parameter to tamper with and no way to page through anyone else's day. Every
 * query below is filtered by that resolved driver id.
 *
 * Read-only by construction: nothing here writes, and the role that reaches it
 * ("Driver (Mobile)") holds driverSelfService:VIEW and nothing else — no approval, no gate
 * clearance, no document edit, no inspection configuration, no tracker access.
 */

/** What the driver is told to do when something is wrong. Deliberately the same every time. */
export const DRIVER_ESCALATION_INSTRUCTION =
  "Do not leave the site and do not change anything yourself. Tell the gate officer what you have seen and call your supervisor.";

function startOfDay(now: Date): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
}

export async function getDriverMyDay(session: AuthenticatedSession, now = new Date()) {
  const driver = await prisma.driver.findFirst({
    where: tenantWhere(session.tenantId, { userId: session.userId, archivedAt: null } satisfies Prisma.DriverWhereInput),
    select: { id: true, name: true, employeeNumber: true, status: true },
  });
  // Not an error: a signed-in user who is not linked to a driver record simply has no day to
  // show. The caller turns this into a plain "your account is not linked to a driver record
  // yet" message, never into a list of somebody else's work.
  if (!driver) return null;

  const dayStart = startOfDay(now);
  const [assignment, movements, lateReturnToleranceMinutes] = await Promise.all([
    prisma.driverVehicleAssignment.findFirst({
      where: tenantWhere(session.tenantId, {
        driverId: driver.id,
        status: "ACTIVE",
        effectiveTo: null,
      } satisfies Prisma.DriverVehicleAssignmentWhereInput),
      orderBy: { effectiveFrom: "desc" },
      select: {
        effectiveFrom: true,
        vehicle: {
          select: { id: true, registrationNumber: true, fleetNumber: true, operationalStatus: true },
        },
      },
    }),
    prisma.movementAuthorisation.findMany({
      where: tenantWhere(session.tenantId, {
        driverId: driver.id,
        OR: [
          { status: { in: ["APPROVED", "IN_PROGRESS", "SUBMITTED"] } },
          { updatedAt: { gte: dayStart } },
        ],
      } satisfies Prisma.MovementAuthorisationWhereInput),
      orderBy: [{ expectedDepartureAt: "asc" }, { createdAt: "desc" }],
      take: 20,
      select: {
        id: true,
        referenceCode: true,
        status: true,
        destination: true,
        purpose: true,
        expectedDepartureAt: true,
        expectedReturnAt: true,
        approvedCargoSummary: true,
        customerProjectJobReference: true,
        deliveryOrCollectionReference: true,
        purchaseOrderReference: true,
        recipientName: true,
        site: { select: { name: true } },
        vehicle: { select: { registrationNumber: true, fleetNumber: true, operationalStatus: true } },
        gateEvents: {
          orderBy: { createdAt: "desc" },
          take: 1,
          select: {
            status: true,
            direction: true,
            decision: true,
            // Count only, never the description: an open exception may concern this driver,
            // and the investigation detail is not theirs to read.
            _count: { select: { exceptions: true } },
          },
        },
      },
    }),
    getGovernanceSettingValue(session.tenantId, GOVERNANCE_SETTING_KEYS.LATE_RETURN_TOLERANCE_MINUTES),
  ]);

  const cutoff = overdueCutoff(now, lateReturnToleranceMinutes);

  return {
    driver,
    assignedVehicle: assignment
      ? { ...assignment.vehicle, assignedSince: assignment.effectiveFrom.toISOString() }
      : null,
    escalationInstruction: DRIVER_ESCALATION_INSTRUCTION,
    movements: movements.map((movement) => {
      const gateEvent = movement.gateEvents[0] ?? null;
      const blockedReason = movementBlockedReason(movement, gateEvent);
      return {
        id: movement.id,
        referenceCode: movement.referenceCode,
        status: movement.status,
        destination: movement.destination,
        purpose: movement.purpose,
        siteName: movement.site.name,
        vehicle: movement.vehicle,
        expectedDepartureAt: movement.expectedDepartureAt?.toISOString() ?? null,
        expectedReturnAt: movement.expectedReturnAt?.toISOString() ?? null,
        cargoSummary: movement.approvedCargoSummary,
        customerReference: movement.customerProjectJobReference,
        deliveryReference: movement.deliveryOrCollectionReference,
        purchaseOrderReference: movement.purchaseOrderReference,
        recipientName: movement.recipientName,
        overdue: isMovementOverdue(
          { status: movement.status, expectedReturnAt: movement.expectedReturnAt },
          cutoff,
        ),
        // What is outstanding at the gate, in the driver's terms — the state of the check, not
        // the contents of it. The driver does not perform or see governance inspections.
        gateCheck: gateEvent
          ? {
              direction: gateEvent.direction,
              state: gateCheckState(gateEvent.status),
              outstanding: !["CLEARED", "COMPLETED", "DENIED", "CANCELLED"].includes(gateEvent.status),
              hasOpenIssue: gateEvent._count.exceptions > 0,
            }
          : null,
        blocked: blockedReason !== null,
        blockedReason,
      };
    }),
  };
}

type GateEventSummary = { status: string; decision: string | null; _count: { exceptions: number } } | null;

/**
 * Why this driver cannot simply drive off, in a sentence they can act on. Never the detail of
 * an exception or an investigation — only that it is held and who resolves it.
 */
function movementBlockedReason(
  movement: { status: string; vehicle: { operationalStatus: string } },
  gateEvent: GateEventSummary,
): string | null {
  if (movement.vehicle.operationalStatus !== "OPERATIONAL")
    return "This vehicle is not available for movement right now. The workshop or security team has to release it.";
  if (gateEvent?.status === "SUPERVISOR_REVIEW")
    return "The gate check is with a supervisor. Wait at the gate until they have finished.";
  if (gateEvent?.status === "EXCEPTION_RAISED")
    return "The gate officer has recorded a problem on this check. Wait at the gate.";
  if (gateEvent?.decision === "DENIED") return "This movement was not cleared at the gate. Speak to your supervisor.";
  if (movement.status === "SUBMITTED") return "This movement has not been approved yet.";
  if (movement.status === "REJECTED") return "This movement was not approved.";
  if (movement.status === "CANCELLED") return "This movement was cancelled.";
  return null;
}

function gateCheckState(status: string): string {
  switch (status) {
    case "EXPECTED":
      return "Not started";
    case "INSPECTION_STARTED":
    case "IDENTITY_PENDING":
      return "Identity check";
    case "IDENTITY_VERIFIED":
    case "VEHICLE_CHECKS_IN_PROGRESS":
      return "Vehicle checks";
    case "EXCEPTION_RAISED":
      return "Problem recorded";
    case "SUPERVISOR_REVIEW":
      return "With a supervisor";
    case "CLEARED":
      return "Cleared";
    case "DENIED":
      return "Not cleared";
    case "COMPLETED":
      return "Finished";
    case "CANCELLED":
      return "Cancelled";
    default:
      return status;
  }
}
