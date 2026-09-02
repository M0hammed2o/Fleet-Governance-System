import "server-only";
import { prisma } from "@/lib/db/prisma";
import { tenantWhere } from "@/lib/db/tenant-scope";
import { requirePermission } from "@/lib/auth/authorize";
import type { AuthenticatedSession } from "@/lib/auth/session";
import type { Prisma } from "@/generated/prisma/client";

/**
 * WS7 — delivery-note-to-movement candidate matching. Deliberately never
 * auto-associates: this only ever *suggests* candidates using safe
 * evidence (vehicle registration, PO/delivery/project references, date
 * proximity) for a human to confirm. A movement's actual document
 * association is fixed at upload time (MediaAsset.ownerId) — there is no
 * silent reassignment path anywhere in this file.
 */

export type MovementCandidate = {
  id: string;
  referenceCode: string;
  movementType: string;
  status: string;
  vehicleRegistration: string;
  driverName: string;
  expectedDepartureAt: string | null;
  purchaseOrderReference: string | null;
  deliveryOrCollectionReference: string | null;
  customerProjectJobReference: string | null;
  score: number;
  reasons: string[];
};

export type DeliveryNoteMatchCriteria = {
  vehicleRegistration?: string | null;
  purchaseOrderReference?: string | null;
  deliveryOrCollectionReference?: string | null;
  projectJobReference?: string | null;
  date?: string | null;
  query?: string | null;
};

function normalise(value: string | null | undefined): string {
  return (value ?? "").trim().toUpperCase().replace(/[\s-]+/g, "");
}

export async function findCandidateMovementsForDeliveryNote(
  session: AuthenticatedSession,
  criteria: DeliveryNoteMatchCriteria,
): Promise<MovementCandidate[]> {
  await requirePermission(session, "movement", "VIEW");

  const vehicleReg = normalise(criteria.vehicleRegistration);
  const poRef = normalise(criteria.purchaseOrderReference);
  const deliveryRef = normalise(criteria.deliveryOrCollectionReference);
  const jobRef = normalise(criteria.projectJobReference);
  const freeText = criteria.query?.trim();

  const orClauses: Prisma.MovementAuthorisationWhereInput[] = [];
  if (vehicleReg) orClauses.push({ vehicle: { registrationNumber: { contains: vehicleReg, mode: "insensitive" } } });
  if (poRef) orClauses.push({ purchaseOrderReference: { contains: poRef, mode: "insensitive" } });
  if (deliveryRef) orClauses.push({ deliveryOrCollectionReference: { contains: deliveryRef, mode: "insensitive" } });
  if (jobRef) orClauses.push({ customerProjectJobReference: { contains: jobRef, mode: "insensitive" } });
  if (freeText) {
    orClauses.push(
      { referenceCode: { contains: freeText, mode: "insensitive" } },
      { vehicle: { registrationNumber: { contains: freeText, mode: "insensitive" } } },
      { driver: { name: { contains: freeText, mode: "insensitive" } } },
      { purchaseOrderReference: { contains: freeText, mode: "insensitive" } },
      { deliveryOrCollectionReference: { contains: freeText, mode: "insensitive" } },
    );
  }

  // No usable evidence at all — fall back to a bounded list of recent,
  // not-yet-completed movements rather than an empty screen, so "no
  // candidate exists" still leaves the user something to search from
  // manually (per the brief: "allow authorised manual selection").
  const where: Prisma.MovementAuthorisationWhereInput = orClauses.length > 0
    ? { OR: orClauses }
    : { status: { in: ["SUBMITTED", "APPROVED", "IN_PROGRESS"] } };

  const movements = await prisma.movementAuthorisation.findMany({
    where: tenantWhere(session.tenantId, where),
    include: { vehicle: true, driver: true },
    orderBy: { createdAt: "desc" },
    take: 25,
  });

  const targetDate = criteria.date ? new Date(criteria.date) : null;

  const scored = movements.map((movement) => {
    let score = 0;
    const reasons: string[] = [];

    if (vehicleReg && normalise(movement.vehicle.registrationNumber).includes(vehicleReg)) {
      score += 3;
      reasons.push(`Vehicle registration matches (${movement.vehicle.registrationNumber})`);
    }
    if (poRef && movement.purchaseOrderReference && normalise(movement.purchaseOrderReference).includes(poRef)) {
      score += 3;
      reasons.push(`PO / order reference matches (${movement.purchaseOrderReference})`);
    }
    if (deliveryRef && movement.deliveryOrCollectionReference && normalise(movement.deliveryOrCollectionReference).includes(deliveryRef)) {
      score += 3;
      reasons.push(`Delivery reference matches (${movement.deliveryOrCollectionReference})`);
    }
    if (jobRef && movement.customerProjectJobReference && normalise(movement.customerProjectJobReference).includes(jobRef)) {
      score += 2;
      reasons.push(`Project / job reference matches (${movement.customerProjectJobReference})`);
    }
    if (targetDate && !Number.isNaN(targetDate.getTime()) && movement.expectedDepartureAt) {
      const diffDays = Math.abs(movement.expectedDepartureAt.getTime() - targetDate.getTime()) / 86_400_000;
      if (diffDays <= 3) {
        score += 1;
        reasons.push("Date is close to the movement's expected departure");
      }
    }

    return {
      id: movement.id,
      referenceCode: movement.referenceCode,
      movementType: movement.movementType,
      status: movement.status,
      vehicleRegistration: movement.vehicle.registrationNumber,
      driverName: movement.driver.name,
      expectedDepartureAt: movement.expectedDepartureAt?.toISOString() ?? null,
      purchaseOrderReference: movement.purchaseOrderReference,
      deliveryOrCollectionReference: movement.deliveryOrCollectionReference,
      customerProjectJobReference: movement.customerProjectJobReference,
      score,
      reasons,
    } satisfies MovementCandidate;
  });

  return scored.sort((a, b) => b.score - a.score).slice(0, 10);
}

export type MovementMatchCheck = { matches: boolean; reasons: string[] };

/**
 * Compares a delivery note's extracted fields against the movement it was
 * actually uploaded against (fixed at upload time) — never used to
 * reassign anything, only to warn the reviewer before they confirm.
 */
export function computeMovementMatchCheck(
  movement: { vehicle: { registrationNumber: string }; purchaseOrderReference: string | null; deliveryOrCollectionReference: string | null },
  fields: { key: string; value: string }[],
): MovementMatchCheck {
  const byKey = new Map(fields.map((f) => [f.key, f.value]));
  const extractedReg = normalise(byKey.get("vehicleRegistration"));
  const extractedPo = normalise(byKey.get("purchaseOrderReference"));

  const reasons: string[] = [];
  let mismatch = false;

  if (extractedReg) {
    if (normalise(movement.vehicle.registrationNumber).includes(extractedReg) || extractedReg.includes(normalise(movement.vehicle.registrationNumber))) {
      reasons.push(`Vehicle registration matches this movement (${movement.vehicle.registrationNumber})`);
    } else {
      mismatch = true;
      reasons.push(`Document mentions vehicle "${byKey.get("vehicleRegistration")}" but this movement is for "${movement.vehicle.registrationNumber}"`);
    }
  }
  if (extractedPo && movement.purchaseOrderReference) {
    if (normalise(movement.purchaseOrderReference).includes(extractedPo) || extractedPo.includes(normalise(movement.purchaseOrderReference))) {
      reasons.push("PO / order reference matches this movement");
    } else {
      mismatch = true;
      reasons.push(`Document PO reference "${byKey.get("purchaseOrderReference")}" does not match this movement's ("${movement.purchaseOrderReference}")`);
    }
  }

  if (reasons.length === 0) reasons.push("No comparable fields were extracted to check against this movement.");
  return { matches: !mismatch, reasons };
}
