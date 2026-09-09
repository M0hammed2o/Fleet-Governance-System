import { NextResponse } from "next/server";
import { requireApiPermission, apiErrorResponse, ApiError } from "@/lib/auth/api-guard";
import { getWhatsAppPreference, upsertWhatsAppPreference, DEFAULT_WHATSAPP_CATEGORIES } from "@/lib/repositories/whatsapp-preference-repository";
import { upsertWhatsAppPreferenceSchema } from "@/lib/validation/whatsapp";
import { recordAudit } from "@/lib/audit/record-audit";

// Tenant-wide channel policy, not a per-record action — gated on
// tenant:CONFIGURE (Company Administrator only), same boundary as
// /api/admin/document-expiry-rules.
export async function GET() {
  try {
    const session = await requireApiPermission("tenant", "CONFIGURE");
    const preference = await getWhatsAppPreference(session.tenantId);
    return NextResponse.json({ preference, availableCategories: DEFAULT_WHATSAPP_CATEGORIES });
  } catch (err) {
    return apiErrorResponse(err);
  }
}

export async function PUT(request: Request) {
  try {
    const session = await requireApiPermission("tenant", "CONFIGURE");
    const body = await request.json().catch(() => null);
    const parsed = upsertWhatsAppPreferenceSchema.safeParse(body);
    if (!parsed.success) throw new ApiError(400, parsed.error.issues[0]?.message ?? "Invalid input");

    const preference = await upsertWhatsAppPreference({
      tenantId: session.tenantId,
      optedIn: parsed.data.optedIn,
      phoneNumber: parsed.data.phoneNumber ?? null,
      enabledCategories: parsed.data.enabledCategories,
      configuredByUserId: session.userId,
    });

    await recordAudit({
      tenantId: session.tenantId,
      userId: session.userId,
      action: "whatsappPreference.updated",
      entityType: "TenantWhatsAppPreference",
      entityId: preference.id,
      afterValue: { optedIn: preference.optedIn, enabledCategories: preference.enabledCategories },
    });

    return NextResponse.json({ preference });
  } catch (err) {
    return apiErrorResponse(err);
  }
}
