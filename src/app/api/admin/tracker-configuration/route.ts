import { NextResponse } from "next/server";
import { requireApiPermission, apiErrorResponse, ApiError } from "@/lib/auth/api-guard";
import { getTrackerConfiguration, selectTrackerProvider, checkTrackerProviderHealth, TrackerProviderUnknownError } from "@/lib/repositories/tracker-provider-config-repository";
import { TRACKER_PROVIDERS } from "@/lib/config/runtime-config-core";
import { TRACKER_PROVIDER_LABELS } from "@/lib/telematics/provider-registry";
import { z } from "zod";

const selectProviderSchema = z.object({
  provider: z.enum(TRACKER_PROVIDERS),
  credentialsConfigured: z.boolean().optional().default(false),
});

export async function GET() {
  try {
    const session = await requireApiPermission("telematics", "VIEW");
    const [configuration, health] = await Promise.all([
      getTrackerConfiguration(session.tenantId),
      checkTrackerProviderHealth(session.tenantId),
    ]);
    return NextResponse.json({
      configuration,
      health,
      availableProviders: TRACKER_PROVIDERS.map((provider) => ({ provider, label: TRACKER_PROVIDER_LABELS[provider] })),
    });
  } catch (err) {
    return apiErrorResponse(err);
  }
}

export async function PATCH(request: Request) {
  try {
    const session = await requireApiPermission("telematics", "CONFIGURE");
    const parsed = selectProviderSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) throw new ApiError(400, parsed.error.issues[0]?.message ?? "Invalid input");

    const configuration = await selectTrackerProvider({
      tenantId: session.tenantId,
      provider: parsed.data.provider,
      credentialsConfigured: parsed.data.credentialsConfigured,
      actorUserId: session.userId,
    });
    return NextResponse.json({ configuration });
  } catch (err) {
    if (err instanceof TrackerProviderUnknownError) return apiErrorResponse(new ApiError(400, err.message));
    return apiErrorResponse(err);
  }
}
