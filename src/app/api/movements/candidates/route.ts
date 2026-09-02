import { NextResponse } from "next/server";
import { requireApiSession, apiErrorResponse } from "@/lib/auth/api-guard";
import { findCandidateMovementsForDeliveryNote } from "@/lib/repositories/delivery-note-repository";

/**
 * WS7 — candidate movements for a delivery note, ranked by how many
 * pieces of safe evidence (vehicle registration, PO/delivery/project
 * references, date proximity) match. Never auto-associates anything —
 * the caller always makes the final choice.
 */
export async function GET(request: Request) {
  try {
    const session = await requireApiSession();
    const url = new URL(request.url);
    const candidates = await findCandidateMovementsForDeliveryNote(session, {
      vehicleRegistration: url.searchParams.get("vehicleRegistration"),
      purchaseOrderReference: url.searchParams.get("purchaseOrderReference"),
      deliveryOrCollectionReference: url.searchParams.get("deliveryOrCollectionReference"),
      projectJobReference: url.searchParams.get("projectJobReference"),
      date: url.searchParams.get("date"),
      query: url.searchParams.get("q"),
    });
    return NextResponse.json({ candidates });
  } catch (err) {
    return apiErrorResponse(err);
  }
}
