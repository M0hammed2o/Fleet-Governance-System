import { describe, it, expect } from "vitest";
import { prisma } from "@/lib/db/prisma";
import {
  generateDueDocumentExpiryNotifications,
  deliverPendingDocumentExpiryNotifications,
} from "@/lib/repositories/document-expiry-notification-repository";
import { NoOpDocumentExpiryNotificationProvider, NO_DOCUMENT_EXPIRY_PROVIDER_FAILURE_REASON } from "@/lib/documents/expiry-notification-provider";
import type {
  DocumentExpiryNotificationBatch,
  DocumentExpiryNotificationProvider,
  DocumentExpiryNotificationDeliveryResult,
} from "@/lib/documents/expiry-notification-provider";
import { createTenant, createDriver } from "./helpers/fixtures";

async function createExpiringDocument(
  tenantId: string,
  driverId: string,
  expiryDate: Date,
  documentType: "DRIVER_LICENCE" | "PDP" = "DRIVER_LICENCE",
) {
  return prisma.complianceDocument.create({
    data: { tenantId, ownerType: "DRIVER", driverId, documentType, expiryDate },
  });
}

class RecordingProvider implements DocumentExpiryNotificationProvider {
  readonly channel = "NOOP" as const;
  sentBatches: DocumentExpiryNotificationBatch[] = [];
  private readonly outcome: DocumentExpiryNotificationDeliveryResult;

  constructor(outcome: DocumentExpiryNotificationDeliveryResult = { delivered: true }) {
    this.outcome = outcome;
  }

  async send(batch: DocumentExpiryNotificationBatch): Promise<DocumentExpiryNotificationDeliveryResult> {
    this.sentBatches.push(batch);
    return this.outcome;
  }
}

describe("Phase 4: generateDueDocumentExpiryNotifications is idempotent and milestone-aware", () => {
  it("creates exactly one record per (document, milestone, expiryDate) using the Pilot V1 default milestones, and is a no-op on re-run", async () => {
    const tenant = await createTenant();
    const driver = await createDriver(tenant.id);
    const now = new Date("2026-01-01T00:00:00Z");
    const expiryDate = new Date(now.getTime() + 5 * 24 * 60 * 60 * 1000); // 5 days out -> milestone 7 (no rule row exists yet, so the [30,14,7,1,0] default applies)
    const doc = await createExpiringDocument(tenant.id, driver.id, expiryDate);

    const first = await generateDueDocumentExpiryNotifications(now, tenant.id);
    expect(first.createdCount).toBeGreaterThanOrEqual(1);

    const records = await prisma.documentExpiryNotificationRecord.findMany({ where: { complianceDocumentId: doc.id } });
    expect(records).toHaveLength(1);
    expect(records[0].milestone).toBe(7);
    expect(records[0].status).toBe("PENDING");

    const second = await generateDueDocumentExpiryNotifications(now, tenant.id);
    expect(second.createdCount).toBe(0);
    expect(second.skippedCount).toBeGreaterThanOrEqual(1);

    const recordsAfter = await prisma.documentExpiryNotificationRecord.findMany({ where: { complianceDocumentId: doc.id } });
    expect(recordsAfter).toHaveLength(1);
  });

  it("respects a tenant's configured reminderMilestoneDays for that document type instead of the default set", async () => {
    const tenant = await createTenant();
    const driver = await createDriver(tenant.id);
    const now = new Date("2026-01-10T00:00:00Z");
    // 5 days out is not within the tenant's custom [3, 0] milestone set (only 30/14/7/1/0 would normally catch it at 7) —
    // it should NOT generate a notification yet.
    await prisma.documentExpiryRule.create({
      data: { tenantId: tenant.id, documentType: "DRIVER_LICENCE", action: "WARN", reminderMilestoneDays: [3, 0] },
    });
    const expiryDate = new Date(now.getTime() + 5 * 24 * 60 * 60 * 1000);
    const doc = await createExpiringDocument(tenant.id, driver.id, expiryDate);

    const result = await generateDueDocumentExpiryNotifications(now, tenant.id);
    expect(result.createdCount).toBe(0);

    const records = await prisma.documentExpiryNotificationRecord.findMany({ where: { complianceDocumentId: doc.id } });
    expect(records).toHaveLength(0);
  });

  it("uses milestone 0 for an already-expired document, and never re-generates once created", async () => {
    const tenant = await createTenant();
    const driver = await createDriver(tenant.id);
    const now = new Date("2026-02-01T00:00:00Z");
    const expiryDate = new Date(now.getTime() - 10 * 24 * 60 * 60 * 1000); // expired 10 days ago
    const doc = await createExpiringDocument(tenant.id, driver.id, expiryDate);

    await generateDueDocumentExpiryNotifications(now, tenant.id);
    const records = await prisma.documentExpiryNotificationRecord.findMany({ where: { complianceDocumentId: doc.id } });
    expect(records).toHaveLength(1);
    expect(records[0].milestone).toBe(0);

    // A later run (still expired, same expiryDate) must not create a second "expired" notice.
    const later = new Date(now.getTime() + 5 * 24 * 60 * 60 * 1000);
    await generateDueDocumentExpiryNotifications(later, tenant.id);
    const recordsAfter = await prisma.documentExpiryNotificationRecord.findMany({ where: { complianceDocumentId: doc.id } });
    expect(recordsAfter).toHaveLength(1);
  });

  it("never generates a notification for an archived document", async () => {
    const tenant = await createTenant();
    const driver = await createDriver(tenant.id);
    const now = new Date("2026-02-10T00:00:00Z");
    const expiryDate = new Date(now.getTime() + 5 * 24 * 60 * 60 * 1000);
    const doc = await createExpiringDocument(tenant.id, driver.id, expiryDate);
    await prisma.complianceDocument.update({ where: { id: doc.id }, data: { archivedAt: now } });

    const result = await generateDueDocumentExpiryNotifications(now, tenant.id);
    expect(result.createdCount).toBe(0);
  });
});

describe("Phase 4: deliverPendingDocumentExpiryNotifications", () => {
  it("groups same-tenant/documentType/milestone records into one batch and marks all members SENT", async () => {
    const tenant = await createTenant();
    const driver = await createDriver(tenant.id);
    const now = new Date("2026-03-01T00:00:00Z");
    const d1 = new Date(now.getTime() + 5 * 24 * 60 * 60 * 1000);
    const d2 = new Date(now.getTime() + 6 * 24 * 60 * 60 * 1000);
    const docA = await createExpiringDocument(tenant.id, driver.id, d1);
    const docB = await createExpiringDocument(tenant.id, driver.id, d2);

    await generateDueDocumentExpiryNotifications(now, tenant.id);

    const provider = new RecordingProvider({ delivered: true });
    const result = await deliverPendingDocumentExpiryNotifications(provider, now, tenant.id);

    expect(result.batchesAttempted).toBe(1);
    expect(result.batchesDelivered).toBe(1);
    expect(provider.sentBatches).toHaveLength(1);

    const batch = provider.sentBatches[0];
    expect(batch.tenantId).toBe(tenant.id);
    expect(batch.documentType).toBe("DRIVER_LICENCE");
    expect(batch.milestone).toBe(7);
    expect(batch.documentCount).toBe(2);
    expect(batch.earliestExpiryDate.getTime()).toBe(d1.getTime());
    expect(batch.latestExpiryDate.getTime()).toBe(d2.getTime());

    const recordA = await prisma.documentExpiryNotificationRecord.findFirstOrThrow({ where: { complianceDocumentId: docA.id } });
    const recordB = await prisma.documentExpiryNotificationRecord.findFirstOrThrow({ where: { complianceDocumentId: docB.id } });
    expect(recordA.status).toBe("SENT");
    expect(recordB.status).toBe("SENT");
    expect(recordA.deliveredAt).not.toBeNull();
    expect(recordA.channel).toBe("NOOP");
  });

  it("marks records FAILED with a reason when the provider reports failure, and retries succeed without re-delivering an already-SENT record", async () => {
    const tenant = await createTenant();
    const driver = await createDriver(tenant.id);
    const now = new Date("2026-04-01T00:00:00Z");
    const expiryDate = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);
    const doc = await createExpiringDocument(tenant.id, driver.id, expiryDate);
    await generateDueDocumentExpiryNotifications(now, tenant.id);

    const failingProvider = new RecordingProvider({ delivered: false, failureReason: "whatsapp provider unavailable" });
    const failResult = await deliverPendingDocumentExpiryNotifications(failingProvider, now, tenant.id);
    expect(failResult.batchesFailed).toBe(1);

    const afterFail = await prisma.documentExpiryNotificationRecord.findFirstOrThrow({ where: { complianceDocumentId: doc.id } });
    expect(afterFail.status).toBe("FAILED");
    expect(afterFail.failureReason).toBe("whatsapp provider unavailable");
    expect(afterFail.attemptCount).toBe(1);

    const retryProvider = new RecordingProvider({ delivered: true });
    const retryResult = await deliverPendingDocumentExpiryNotifications(retryProvider, now, tenant.id);
    expect(retryResult.batchesDelivered).toBe(1);

    const afterRetry = await prisma.documentExpiryNotificationRecord.findFirstOrThrow({ where: { complianceDocumentId: doc.id } });
    expect(afterRetry.status).toBe("SENT");
    expect(afterRetry.attemptCount).toBe(2);

    const thirdProvider = new RecordingProvider({ delivered: true });
    const thirdResult = await deliverPendingDocumentExpiryNotifications(thirdProvider, now, tenant.id);
    expect(thirdResult.batchesAttempted).toBe(0);
  });

  // Corrected 2026-09-15 (register R-10): this previously asserted delivered: true, which is the defect.
  it("the no-op provider sends nothing and reports it as not delivered", async () => {
    const provider = new NoOpDocumentExpiryNotificationProvider();
    const result = await provider.send({
      tenantId: "t",
      documentType: "DRIVER_LICENCE",
      milestone: 30,
      documentCount: 0,
      earliestExpiryDate: new Date(),
      latestExpiryDate: new Date(),
    });
    expect(result).toEqual({ delivered: false, failureReason: NO_DOCUMENT_EXPIRY_PROVIDER_FAILURE_REASON });
  });
});
