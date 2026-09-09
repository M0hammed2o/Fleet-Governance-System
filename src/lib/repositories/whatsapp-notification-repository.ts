import "server-only";
import { prisma } from "@/lib/db/prisma";
import { getTenantWideNoticesForWhatsApp } from "@/lib/notifications/tenant-wide-notices";
import {
  DevConsoleWhatsAppProvider,
  NoOpWhatsAppProvider,
  type WhatsAppNotificationProvider,
} from "@/lib/notifications/whatsapp-provider";
import type { WhatsAppNotificationChannel } from "@/generated/prisma/client";

const NOTIFICATION_BATCH_SIZE = 500;
const MAX_DELIVERY_ATTEMPTS = 3;

function nextRetryAt(now: Date, completedAttempts: number): Date | null {
  if (completedAttempts >= MAX_DELIVERY_ATTEMPTS) return null;
  if (completedAttempts === 1) return now;
  return new Date(now.getTime() + 5 * 60 * 1000 * 2 ** (completedAttempts - 2));
}

function isUniqueConstraintViolation(err: unknown): boolean {
  return typeof err === "object" && err !== null && "code" in err && (err as { code?: string }).code === "P2002";
}

export interface GenerateWhatsAppNotificationsResult {
  createdCount: number;
  skippedCount: number;
  skippedNotOptedInCount: number;
  skippedTemplateNotApprovedCount: number;
}

/**
 * For every tenant opted into WhatsApp, generates at most one
 * WhatsAppNotificationRecord per (tenant, notice) — skipping (not creating
 * any record for) categories the tenant hasn't enabled or whose template
 * isn't platform-approved yet. Since no WhatsApp Business API vendor is
 * connected, approvedTemplateCategories is always empty today, so this
 * generates zero records in practice — a deliberate, honest consequence of
 * "do not fabricate a real send if credentials/provider are unavailable",
 * not a bug. The gate is exercised by tests with a tenant configured as if
 * a template had been approved.
 */
export async function generateDueWhatsAppNotifications(now: Date = new Date(), tenantId?: string): Promise<GenerateWhatsAppNotificationsResult> {
  const optedInTenants = await prisma.tenantWhatsAppPreference.findMany({
    where: { optedIn: true, ...(tenantId ? { tenantId } : {}) },
    select: { tenantId: true, enabledCategories: true, approvedTemplateCategories: true },
  });

  let createdCount = 0;
  let skippedCount = 0;
  let skippedNotOptedInCount = 0;
  let skippedTemplateNotApprovedCount = 0;

  for (const tenant of optedInTenants) {
    const notices = await getTenantWideNoticesForWhatsApp(tenant.tenantId, now);
    for (const notice of notices) {
      if (!tenant.enabledCategories.includes(notice.category)) {
        skippedNotOptedInCount++;
        continue;
      }
      if (!tenant.approvedTemplateCategories.includes(notice.category)) {
        skippedTemplateNotApprovedCount++;
        continue;
      }
      try {
        await prisma.whatsAppNotificationRecord.create({
          data: {
            tenantId: tenant.tenantId,
            noticeKey: notice.noticeKey,
            category: notice.category,
            severity: notice.severity,
            body: notice.body,
          },
        });
        createdCount++;
      } catch (err) {
        if (isUniqueConstraintViolation(err)) {
          skippedCount++;
          continue;
        }
        throw err;
      }
    }
  }

  return { createdCount, skippedCount, skippedNotOptedInCount, skippedTemplateNotApprovedCount };
}

export interface DeliverWhatsAppNotificationsResult {
  attempted: number;
  delivered: number;
  failed: number;
}

function getDefaultWhatsAppProvider(): WhatsAppNotificationProvider {
  return process.env.WHATSAPP_NOTIFICATION_PROVIDER === "dev-console" && process.env.APP_ENV !== "production"
    ? new DevConsoleWhatsAppProvider()
    : new NoOpWhatsAppProvider();
}

/**
 * Delivers every PENDING or previously-FAILED WhatsAppNotificationRecord,
 * one message per record (unlike retention/document-expiry, WhatsApp
 * messages are not grouped — each notice is its own actionable alert, not
 * a batch summary). Requires the tenant to still be opted in with a phone
 * number at delivery time (a tenant could opt out between generate and
 * deliver); if not, the record is left PENDING rather than silently sent.
 */
export async function deliverPendingWhatsAppNotifications(
  provider: WhatsAppNotificationProvider = getDefaultWhatsAppProvider(),
  now: Date = new Date(),
  tenantId?: string,
): Promise<DeliverWhatsAppNotificationsResult> {
  const pending = await prisma.whatsAppNotificationRecord.findMany({
    where: {
      ...(tenantId ? { tenantId } : {}),
      status: { in: ["PENDING", "FAILED"] },
      attemptCount: { lt: MAX_DELIVERY_ATTEMPTS },
      OR: [{ nextAttemptAt: null }, { nextAttemptAt: { lte: now } }],
    },
    orderBy: [{ nextAttemptAt: "asc" }, { id: "asc" }],
    take: NOTIFICATION_BATCH_SIZE,
  });

  let delivered = 0;
  let failed = 0;

  for (const record of pending) {
    const preference = await prisma.tenantWhatsAppPreference.findUnique({ where: { tenantId: record.tenantId } });
    if (!preference?.optedIn || !preference.phoneNumber) continue; // opted out since generation — leave PENDING, never sent.

    let result: { delivered: boolean; failureReason?: string };
    try {
      result = await provider.send({ tenantId: record.tenantId, phoneNumber: preference.phoneNumber, category: record.category, body: record.body });
    } catch (err) {
      result = { delivered: false, failureReason: err instanceof Error ? err.message : "unknown delivery error" };
    }

    if (result.delivered) delivered++;
    else failed++;

    const channel = provider.channel satisfies WhatsAppNotificationChannel;
    const completedAttempts = record.attemptCount + 1;
    await prisma.whatsAppNotificationRecord.update({
      where: { id: record.id },
      data: result.delivered
        ? { status: "SENT", channel, attemptedAt: now, deliveredAt: now, failureReason: null, attemptCount: { increment: 1 }, nextAttemptAt: null }
        : { status: "FAILED", channel, attemptedAt: now, failureReason: result.failureReason ?? "delivery failed", attemptCount: { increment: 1 }, nextAttemptAt: nextRetryAt(now, completedAttempts) },
    });
  }

  return { attempted: pending.length, delivered, failed };
}

/** Phase 10 billing hook: count of WhatsApp messages actually SENT for a tenant in a period — the metered usage quantity. */
export async function getWhatsAppUsageForPeriod(tenantId: string, periodStart: Date, periodEnd: Date): Promise<number> {
  return prisma.whatsAppNotificationRecord.count({
    where: { tenantId, status: "SENT", deliveredAt: { gte: periodStart, lt: periodEnd } },
  });
}

export { NoOpWhatsAppProvider, DevConsoleWhatsAppProvider };
