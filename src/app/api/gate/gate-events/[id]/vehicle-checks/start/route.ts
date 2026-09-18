import { NextResponse } from "next/server";
import { requireApiPermission, apiErrorResponse, ApiError } from "@/lib/auth/api-guard";
import { beginVehicleChecks, GateEventPreconditionError } from "@/lib/repositories/gate-event-repository";
import { InvalidGateEventTransitionError } from "@/lib/gate-events/state-machine";

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await requireApiPermission("gateEvent", "EDIT");
    const { id } = await params;
    const gateEvent = await beginVehicleChecks(session.tenantId, id, session.userId);
    if (!gateEvent) throw new ApiError(404, "Gate event not found");
    return NextResponse.json({ gateEvent });
  } catch (err) {
    if (err instanceof InvalidGateEventTransitionError) return apiErrorResponse(new ApiError(409, err.message));
    // Since the beginVehicleChecks from-state precondition was added (9c4db4d) this is the
    // error a guard actually hits when an event is sitting at EXCEPTION_RAISED or
    // SUPERVISOR_REVIEW. Unmapped it fell through to a 500 "Internal server error", which hid
    // the one sentence the guard needs ("a supervisor must resolve this first") and logged a
    // normal precondition as an unhandled fault. The mobile route already returns 409 here.
    if (err instanceof GateEventPreconditionError) return apiErrorResponse(new ApiError(409, err.message));
    return apiErrorResponse(err);
  }
}
