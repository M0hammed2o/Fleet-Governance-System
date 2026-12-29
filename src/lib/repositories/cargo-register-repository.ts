import "server-only";
import { prisma } from "@/lib/db/prisma";
import { tenantWhere } from "@/lib/db/tenant-scope";
import type { Prisma } from "@/generated/prisma/client";

/**
 * Cargo register: one row per trip that carries cargo, with the seal recorded at dispatch and what
 * the gate found at departure and on return. Everything is read from the trip and its gate
 * inspections (LOAD_VERIFICATION checks); there is no separate cargo record that could disagree.
 */
export type SealCheck = "MATCHED" | "MISMATCH" | "UNVERIFIED" | "PENDING" | "NO_SEAL";
export const CARGO_VIEWS = ["all", "in_transit", "awaiting", "delivered", "problem"] as const;
export type CargoView = (typeof CARGO_VIEWS)[number];
const PAGE_SIZE = 25;

export interface CargoRow {
  id: string; reference: string; status: string; cargo: string; seal: string | null; deliveryNote: string | null; purchaseOrder: string | null;
  sender: string | null; recipient: string | null; destination: string | null; vehicle: string; registration: string; driver: string; departedAt: Date | null; returnedAt: Date | null;
  departure: { check: SealCheck; evidenceId: string | null; gateEventId: string | null };
  arrival: { check: SealCheck; evidenceId: string | null; gateEventId: string | null };
}

const hasCargo = { approvedCargoSummary: { not: null } } satisfies Prisma.MovementAuthorisationWhereInput;
const loadProblem = { gateEvents: { some: { inspectionResults: { some: { outcome: "FAIL", inspectionItem: { section: "LOAD_VERIFICATION" } } } } } } satisfies Prisma.MovementAuthorisationWhereInput;
const VIEW_FILTER: Record<CargoView, Prisma.MovementAuthorisationWhereInput> = {
  all: { status: { notIn: ["DRAFT", "REJECTED"] } },
  in_transit: { status: "IN_PROGRESS" },
  awaiting: { status: { in: ["SUBMITTED", "APPROVED"] } },
  delivered: { status: "COMPLETED" },
  problem: loadProblem,
};

export async function getCargoRegister(tenantId: string, options: { view: CargoView; search?: string; page: number }) {
  const search = options.search?.trim();
  const text = search ? { contains: search, mode: "insensitive" as const } : undefined;
  const where = tenantWhere(tenantId, {
    AND: [
      hasCargo,
      VIEW_FILTER[options.view],
      text ? { OR: [{ referenceCode: text }, { approvedCargoSummary: text }, { sealOrContainerReference: text }, { deliveryOrCollectionReference: text }, { purchaseOrderReference: text }, { destination: text }, { vehicle: { registrationNumber: text } }, { vehicle: { fleetNumber: text } }] } : {},
    ],
  } satisfies Prisma.MovementAuthorisationWhereInput);

  const count = (view: CargoView) => prisma.movementAuthorisation.count({ where: tenantWhere(tenantId, { AND: [hasCargo, VIEW_FILTER[view]] } satisfies Prisma.MovementAuthorisationWhereInput) });
  const [total, [all, in_transit, awaiting, delivered, problem], movements] = await Promise.all([
    prisma.movementAuthorisation.count({ where }),
    Promise.all([count("all"), count("in_transit"), count("awaiting"), count("delivered"), count("problem")]),
    prisma.movementAuthorisation.findMany({
      where,
      orderBy: [{ expectedDepartureAt: { sort: "desc", nulls: "last" } }, { id: "desc" }],
      skip: (options.page - 1) * PAGE_SIZE,
      take: PAGE_SIZE,
      select: {
        id: true, referenceCode: true, status: true, approvedCargoSummary: true, sealOrContainerReference: true, deliveryOrCollectionReference: true, purchaseOrderReference: true, senderName: true, recipientName: true, destination: true,
        vehicle: { select: { fleetNumber: true, registrationNumber: true } },
        driver: { select: { name: true } },
        gateEvents: {
          where: { status: { not: "CANCELLED" } },
          orderBy: { createdAt: "asc" },
          select: { id: true, direction: true, status: true, decision: true, completedAt: true, inspectionResults: { where: { inspectionItem: { section: "LOAD_VERIFICATION" } }, select: { outcome: true, evidenceMediaAssetId: true } } },
        },
      },
    }),
  ]);

  const rows: CargoRow[] = movements.map((m) => {
    // Same rule as the gate lifecycle: the first completed, cleared leg is the departure and the opposite
    // direction is the return. A denied or unfinished attempt still shows its check, but never a time.
    const cleared = m.gateEvents.filter((g) => g.status === "COMPLETED" && g.decision === "CLEARED");
    const first = cleared[0] ?? m.gateEvents.at(-1);
    const returnLegs = cleared[0] ? m.gateEvents.filter((g) => g.direction !== cleared[0]!.direction) : [];
    const second = returnLegs.find((g) => cleared.includes(g)) ?? returnLegs.at(-1);
    const clearedAt = (event: typeof first | undefined) => (event && cleared.includes(event) ? event.completedAt : null);
    const leg = (event: typeof first | undefined) => {
      const results = event?.inspectionResults ?? [];
      const failed = results.find((r) => r.outcome === "FAIL");
      const check: SealCheck = failed ? "MISMATCH" : results.some((r) => r.outcome === "PASS") ? "MATCHED" : results.some((r) => r.outcome === "UNABLE_TO_VERIFY") ? "UNVERIFIED" : !m.sealOrContainerReference ? "NO_SEAL" : "PENDING";
      return { check, evidenceId: (failed ?? results.find((r) => r.evidenceMediaAssetId))?.evidenceMediaAssetId ?? null, gateEventId: event?.id ?? null };
    };
    return {
      id: m.id, reference: m.referenceCode, status: m.status, cargo: m.approvedCargoSummary!, seal: m.sealOrContainerReference, deliveryNote: m.deliveryOrCollectionReference, purchaseOrder: m.purchaseOrderReference,
      sender: m.senderName, recipient: m.recipientName, destination: m.destination, vehicle: m.vehicle.fleetNumber ?? m.vehicle.registrationNumber, registration: m.vehicle.registrationNumber, driver: m.driver.name,
      departedAt: clearedAt(first), returnedAt: clearedAt(second), departure: leg(first), arrival: leg(second),
    };
  });
  return { rows, total, page: options.page, pages: Math.max(1, Math.ceil(total / PAGE_SIZE)), counts: { all, in_transit, awaiting, delivered, problem } satisfies Record<CargoView, number> };
}
