import "server-only";
import { prisma } from "@/lib/db/prisma";
import { currentDocumentExpiryMilestone, DEFAULT_DOCUMENT_EXPIRY_REMINDER_MILESTONES } from "@/lib/documents/expiry-rules";
import {
  DevConsoleDocumentExpiryNotificationProvider,
  NoOpDocumentExpiryNotificationProvider,
  type DocumentExpiryNotificationBatch,
  type DocumentExpiryNotificationProvider,
} from "@/lib/documents/expiry-notification-provider";
import type { ComplianceDocumentType, DocumentExpiryNotificationChannel } from "@/generated/prisma/client";

const MILLIS_PER_DAY = 24 * 60 * 60 * 1000;
const NOTIFICATION_BATCH_SIZE = 500;
const MAX_DELIVERY_ATTEMPTS = 3;
// Widest possible milestone a tenant could configure for the forward-looking
// query below — generous headroom over the Pilot V1 default's 30-day
// ceiling so a tenant that configures a longer lead time (e.g. 60 days for
// insurance) isn't silently missed.
const MAX_LOOKAHEAD_DAYS = 90;

function nextRetryAt(now: Date, completedAttempts: number): Date | null {
  if (completedAttempts >= MAX_DELIVERY_ATTEMPTS) return null;
  if (completedAttempts === 1) return now;
  return new Date(now.getTime() + 5 * 60 * 1000 * 2 ** (completedAttempts - 2));
}

function isUniqueConstraintViolation(err: unknown): boolean {
  return typeof err === "object" && err !== null && "code" in err && (err as { code?: string }).code === "P2002";
}

export interface GenerateDocumentExpiryNotificationsResult {
  createdCount: number;
  skippedCount: number;
}

/**
 * Scans every non-archived ComplianceDocument with a non-null expiryDate
 * within the next MAX_LOOKAHEAD_DAYS (or already expired) and, for whichever
 * milestone currently applies under that tenant's configured
 * DocumentExpiryRule.reminderMilestoneDays (falling back to the Pilot V1
 * default [30,14,7,1,0] when no rule row exists yet for that document
 * type), ensures exactly one DocumentExpiryNotificationRecord exists for
 * that (complianceDocumentId, milestone, expiryDate) combination. Safe to
 * call repeatedly — the unique index is the real source of truth for
 * "already generated"; a P2002 here is expected, not an error. Same
 * generate/deliver split as generateDueRetentionNotifications /
 * deliverPendingRetentionNotifications (retention-notification-repository.ts).
 */
export async function generateDueDocumentExpiryNotifications(now: Date = new Date(), tenantId?: string): Promise<GenerateDocumentExpiryNotificationsResult> {
  const lookaheadDate = new Date(now.getTime() + MAX_LOOKAHEAD_DAYS * MILLIS_PER_DAY);
  const [documents, rules] = await Promise.all([
    prisma.complianceDocument.findMany({
      where: {
        ...(tenantId ? { tenantId } : {}),
        archivedAt: null,
        expiryDate: { not: null, lte: lookaheadDate },
      },
      select: { id: true, tenantId: true, documentType: true, expiryDate: true },
      orderBy: [{ expiryDate: "asc" }, { id: "asc" }],
      take: NOTIFICATION_BATCH_SIZE,
    }),
    prisma.documentExpiryRule.findMany({
      select: { tenantId: true, documentType: true, reminderMilestoneDays: true },
    }),
  ]);

  const ruleByKey = new Map(rules.map((r) => [`${r.tenantId}::${r.documentType}`, r.reminderMilestoneDays]));

  let createdCount = 0;
  let skippedCount = 0;
  for (const doc of documents) {
    const configuredMilestones = ruleByKey.get(`${doc.tenantId}::${doc.documentType}`) ?? DEFAULT_DOCUMENT_EXPIRY_REMINDER_MILESTONES;
    const milestone = currentDocumentExpiryMilestone(doc.expiryDate!, now, configuredMilestones);
    if (milestone === null) continue;
    try {
      await prisma.documentExpiryNotificationRecord.create({
        data: {
          tenantId: doc.tenantId,
          complianceDocumentId: doc.id,
          milestone,
          expiryDate: doc.expiryDate!,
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

  return { createdCount, skippedCount };
}

export interface DeliverDocumentExpiryNotificationsResult {
  batchesAttempted: number;
  batchesDelivered: number;
  batchesFailed: number;
  recordsUpdated: number;
}

function getDefaultDocumentExpiryNotificationProvider(): DocumentExpiryNotificationProvider {
  return process.env.DOCUMENT_EXPIRY_NOTIFICATION_PROVIDER === "dev-console" && process.env.APP_ENV !== "production"
    ? new DevConsoleDocumentExpiryNotificationProvider()
    : new NoOpDocumentExpiryNotificationProvider();
}

interface PendingRecordWithDocument {
  id: string;
  tenantId: string;
  milestone: number;
  expiryDate: Date;
  attemptCount: number;
  complianceDocument: { documentType: ComplianceDocumentType };
}

function groupKey(tenantId: string, documentType: ComplianceDocumentType, milestone: number): string {
  return `${tenantId}::${documentType}::${milestone}`;
}

/**
 * Delivers every PENDING or previously-FAILED DocumentExpiryNotificationRecord
 * (FAILED included so a transient provider failure retries on the next
 * scheduled run). Groups by (tenant, documentType, milestone) into one
 * DocumentExpiryNotificationBatch per group — a tenant crossing a milestone
 * on many documents at once gets one message, not one per document.
 */
export async function deliverPendingDocumentExpiryNotifications(
  provider: DocumentExpiryNotificationProvider = getDefaultDocumentExpiryNotificationProvider(),
  now: Date = new Date(),
  tenantId?: string,
): Promise<DeliverDocumentExpiryNotificationsResult> {
  const pending = (await prisma.documentExpiryNotificationRecord.findMany({
    where: {
      ...(tenantId ? { tenantId } : {}),
      status: { in: ["PENDING", "FAILED"] },
      attemptCount: { lt: MAX_DELIVERY_ATTEMPTS },
      OR: [{ nextAttemptAt: null }, { nextAttemptAt: { lte: now } }],
    },
    include: { complianceDocument: { select: { documentType: true } } },
    orderBy: [{ nextAttemptAt: "asc" }, { id: "asc" }],
    take: NOTIFICATION_BATCH_SIZE,
  })) as PendingRecordWithDocument[];

  const groups = new Map<string, PendingRecordWithDocument[]>();
  for (const record of pending) {
    const key = groupKey(record.tenantId, record.complianceDocument.documentType, record.milestone);
    const list = groups.get(key) ?? [];
    list.push(record);
    groups.set(key, list);
  }

  let batchesDelivered = 0;
  let batchesFailed = 0;
  let recordsUpdated = 0;

  for (const records of groups.values()) {
    const first = records[0];
    const expiryDates = records.map((r) => r.expiryDate.getTime());
    const batch: DocumentExpiryNotificationBatch = {
      tenantId: first.tenantId,
      documentType: first.complianceDocument.documentType,
      milestone: first.milestone,
      documentCount: records.length,
      earliestExpiryDate: new Date(Math.min(...expiryDates)),
      latestExpiryDate: new Date(Math.max(...expiryDates)),
    };

    let result: { delivered: boolean; failureReason?: string };
    try {
      result = await provider.send(batch);
    } catch (err) {
      result = { delivered: false, failureReason: err instanceof Error ? err.message : "unknown delivery error" };
    }

    if (result.delivered) batchesDelivered++;
    else batchesFailed++;

    const channel = provider.channel satisfies DocumentExpiryNotificationChannel;
    const completedAttempts = Math.max(...records.map((record) => record.attemptCount)) + 1;
    await prisma.documentExpiryNotificationRecord.updateMany({
      where: { id: { in: records.map((r) => r.id) } },
      data: result.delivered
        ? { status: "SENT", channel, attemptedAt: now, deliveredAt: now, failureReason: null, attemptCount: { increment: 1 }, nextAttemptAt: null }
        : { status: "FAILED", channel, attemptedAt: now, failureReason: result.failureReason ?? "delivery failed", attemptCount: { increment: 1 }, nextAttemptAt: nextRetryAt(now, completedAttempts) },
    });
    recordsUpdated += records.length;
  }

  return { batchesAttempted: groups.size, batchesDelivered, batchesFailed, recordsUpdated };
}

export { NoOpDocumentExpiryNotificationProvider, DevConsoleDocumentExpiryNotificationProvider };
