import "server-only";
import { prisma } from "@/lib/db/prisma";

export const DEFAULT_WHATSAPP_CATEGORIES = [
  "DOCUMENT_EXPIRING",
  "OVERDUE_RETURN",
  "MOVEMENT_AWAITING_APPROVAL",
  "VEHICLE_POLICY_VIOLATION",
  "TRACKER_UNAVAILABLE",
  "GOVERNANCE_INDICATOR",
  "VEHICLE_DEFECT",
  "INVESTIGATION_ASSIGNED",
  "UNEXPECTED_STOP",
] as const;

export async function getWhatsAppPreference(tenantId: string) {
  const existing = await prisma.tenantWhatsAppPreference.findUnique({ where: { tenantId } });
  if (existing) return existing;
  // Not-yet-configured default — never persisted implicitly; a tenant only
  // gets a row once someone actually saves a preference (upsertWhatsAppPreference).
  return {
    id: null,
    tenantId,
    optedIn: false,
    phoneNumber: null,
    enabledCategories: [...DEFAULT_WHATSAPP_CATEGORIES],
    approvedTemplateCategories: [] as string[],
    updatedAt: null,
    configuredByUserId: null,
  };
}

export async function upsertWhatsAppPreference(input: {
  tenantId: string;
  optedIn: boolean;
  phoneNumber: string | null;
  enabledCategories: string[];
  configuredByUserId: string;
}) {
  return prisma.tenantWhatsAppPreference.upsert({
    where: { tenantId: input.tenantId },
    update: {
      optedIn: input.optedIn,
      phoneNumber: input.phoneNumber,
      enabledCategories: input.enabledCategories,
      configuredByUserId: input.configuredByUserId,
    },
    create: {
      tenantId: input.tenantId,
      optedIn: input.optedIn,
      phoneNumber: input.phoneNumber,
      enabledCategories: input.enabledCategories,
      configuredByUserId: input.configuredByUserId,
    },
  });
}
