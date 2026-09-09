import { NextResponse } from "next/server";
import { requireApiSession, apiErrorResponse } from "@/lib/auth/api-guard";
import { getPlatformBackupVisibility } from "@/lib/repositories/platform-backup-visibility-repository";

/** Platform-admin backup visibility (Phase 9) — every tenant's backup destination/transfer posture. Permission-checked inside the repository (platformTenant:VIEW). */
export async function GET() {
  try {
    const session = await requireApiSession();
    const rows = await getPlatformBackupVisibility(session);
    return NextResponse.json({ rows });
  } catch (err) {
    return apiErrorResponse(err);
  }
}
