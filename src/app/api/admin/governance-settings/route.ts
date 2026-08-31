import { NextResponse } from "next/server";
import { requireApiPermission, apiErrorResponse, ApiError } from "@/lib/auth/api-guard";
import {
  getGovernanceSettings,
  updateGovernanceSetting,
  GovernanceSettingUnknownKeyError,
  GovernanceSettingOutOfRangeError,
} from "@/lib/repositories/governance-settings-repository";
import { z } from "zod";

const updateSchema = z.object({
  key: z.string().min(1),
  value: z.number().finite(),
  reason: z.string().min(5, "Provide a brief reason (at least 5 characters) for this change."),
});

export async function GET() {
  try {
    const session = await requireApiPermission("analyticsRule", "VIEW");
    return NextResponse.json({ settings: await getGovernanceSettings(session.tenantId) });
  } catch (err) {
    return apiErrorResponse(err);
  }
}

export async function PATCH(request: Request) {
  try {
    const session = await requireApiPermission("analyticsRule", "CONFIGURE");
    const parsed = updateSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) throw new ApiError(400, parsed.error.issues[0]?.message ?? "Invalid input");

    const setting = await updateGovernanceSetting({
      tenantId: session.tenantId,
      key: parsed.data.key,
      value: parsed.data.value,
      reason: parsed.data.reason,
      actorUserId: session.userId,
    });
    return NextResponse.json({ setting });
  } catch (err) {
    if (err instanceof GovernanceSettingUnknownKeyError || err instanceof GovernanceSettingOutOfRangeError) {
      return apiErrorResponse(new ApiError(400, err.message));
    }
    return apiErrorResponse(err);
  }
}
