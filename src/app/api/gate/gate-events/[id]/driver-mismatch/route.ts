import { NextResponse } from "next/server";
import { requireApiPermission, apiErrorResponse, ApiError } from "@/lib/auth/api-guard";
import { reportDriverMismatch } from "@/lib/repositories/gate-event-repository";
import { reportDriverMismatchSchema } from "@/lib/validation/gate-event";

/**
 * Explicit "wrong driver at the gate" report. Same permission as any other exception
 * (exception:CREATE) — this is not a new authority, it is a named shortcut for the one
 * exception an officer must never be able to file quietly at LOW severity.
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await requireApiPermission("exception", "CREATE");
    const { id } = await params;
    const body = await request.json().catch(() => null);
    const parsed = reportDriverMismatchSchema.safeParse(body);
    if (!parsed.success) throw new ApiError(400, parsed.error.issues[0]?.message ?? "Invalid input");

    const result = await reportDriverMismatch({
      tenantId: session.tenantId,
      gateEventId: id,
      actorUserId: session.userId,
      ...parsed.data,
    });
    if (!result) throw new ApiError(404, "Gate event not found");
    return NextResponse.json(result);
  } catch (err) {
    return apiErrorResponse(err);
  }
}
