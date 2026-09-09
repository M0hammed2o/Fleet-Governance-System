import { NextResponse } from "next/server";
import { requireApiPermission, apiErrorResponse, ApiError } from "@/lib/auth/api-guard";
import { recordBackupRestoreVerification } from "@/lib/repositories/backup-transfer-repository";
import { recordRestoreVerificationSchema } from "@/lib/validation/backup";

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await requireApiPermission("retention", "CONFIGURE");
    const { id } = await params;
    const body = await request.json().catch(() => null);
    const parsed = recordRestoreVerificationSchema.safeParse(body);
    if (!parsed.success) throw new ApiError(400, parsed.error.issues[0]?.message ?? "Invalid input");

    const transfer = await recordBackupRestoreVerification({
      tenantId: session.tenantId,
      transferId: id,
      actorUserId: session.userId,
      method: parsed.data.method,
      notes: parsed.data.notes,
    });
    return NextResponse.json({ transfer });
  } catch (err) {
    return apiErrorResponse(err);
  }
}
