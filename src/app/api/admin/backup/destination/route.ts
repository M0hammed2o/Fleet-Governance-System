import { NextResponse } from "next/server";
import { requireApiPermission, apiErrorResponse, ApiError } from "@/lib/auth/api-guard";
import { getBackupDestination, upsertBackupDestination, disableBackupDestination } from "@/lib/repositories/backup-destination-repository";
import { upsertBackupDestinationSchema } from "@/lib/validation/backup";

export async function GET() {
  try {
    const session = await requireApiPermission("retention", "VIEW");
    const destination = await getBackupDestination(session.tenantId);
    return NextResponse.json({ destination });
  } catch (err) {
    return apiErrorResponse(err);
  }
}

export async function PUT(request: Request) {
  try {
    const session = await requireApiPermission("retention", "CONFIGURE");
    const body = await request.json().catch(() => null);
    const parsed = upsertBackupDestinationSchema.safeParse(body);
    if (!parsed.success) throw new ApiError(400, parsed.error.issues[0]?.message ?? "Invalid input");

    const destination = await upsertBackupDestination({
      tenantId: session.tenantId,
      actorUserId: session.userId,
      ...parsed.data,
    });
    return NextResponse.json({ destination });
  } catch (err) {
    return apiErrorResponse(err);
  }
}

export async function DELETE() {
  try {
    const session = await requireApiPermission("retention", "CONFIGURE");
    const destination = await disableBackupDestination(session.tenantId, session.userId);
    return NextResponse.json({ destination });
  } catch (err) {
    return apiErrorResponse(err);
  }
}
