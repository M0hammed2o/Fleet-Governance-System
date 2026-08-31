import { NextResponse } from "next/server";
import { z } from "zod";
import { requireApiSession, apiErrorResponse, ApiError } from "@/lib/auth/api-guard";
import { getPlatformPilotReadiness, updatePlatformPilotReadiness } from "@/lib/repositories/platform-pilot-readiness-repository";

const stageStatusSchema = z.enum(["NOT_STARTED", "IN_PROGRESS", "READY", "BLOCKED"]);
const updateSchema = z.object({
  uatStatus: stageStatusSchema.optional(),
  uatNotes: z.string().trim().max(2000).nullable().optional(),
  androidDeviceReadiness: stageStatusSchema.optional(),
  androidDeviceNotes: z.string().trim().max(2000).nullable().optional(),
});

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await requireApiSession();
    const { id } = await params;
    return NextResponse.json({ readiness: await getPlatformPilotReadiness(session, id) });
  } catch (err) {
    return apiErrorResponse(err);
  }
}

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await requireApiSession();
    const { id } = await params;
    const parsed = updateSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) throw new ApiError(400, parsed.error.issues[0]?.message ?? "Invalid input");
    return NextResponse.json({ readiness: await updatePlatformPilotReadiness(session, id, parsed.data) });
  } catch (err) {
    return apiErrorResponse(err);
  }
}
