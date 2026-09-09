import { NextResponse } from "next/server";
import { requireApiPermission, apiErrorResponse, ApiError } from "@/lib/auth/api-guard";
import { listBackupTransfersInTenant, initiateBackupTransfer, ExportRequestNotReadyError, NoBackupDestinationConfiguredError } from "@/lib/repositories/backup-transfer-repository";
import { initiateBackupTransferSchema } from "@/lib/validation/backup";

export async function GET() {
  try {
    const session = await requireApiPermission("retention", "VIEW");
    const transfers = await listBackupTransfersInTenant(session.tenantId);
    return NextResponse.json({ transfers });
  } catch (err) {
    return apiErrorResponse(err);
  }
}

export async function POST(request: Request) {
  try {
    const session = await requireApiPermission("retention", "EXPORT");
    const body = await request.json().catch(() => null);
    const parsed = initiateBackupTransferSchema.safeParse(body);
    if (!parsed.success) throw new ApiError(400, parsed.error.issues[0]?.message ?? "Invalid input");

    const transfer = await initiateBackupTransfer(session.tenantId, parsed.data.exportRequestId, session.userId);
    return NextResponse.json({ transfer });
  } catch (err) {
    if (err instanceof ExportRequestNotReadyError || err instanceof NoBackupDestinationConfiguredError) {
      return apiErrorResponse(new ApiError(409, err.message));
    }
    return apiErrorResponse(err);
  }
}
