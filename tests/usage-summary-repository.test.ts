import { describe, it, expect } from "vitest";
import { prisma } from "@/lib/db/prisma";
import { classifyUsageWarningLevel, getTenantUsageSummary } from "@/lib/repositories/usage-summary-repository";
import { updatePlatformBillingSettings } from "@/lib/repositories/platform-billing-repository";
import { createVehicle, createRole, createUser } from "./helpers/fixtures";
import { makeSession } from "./helpers/billing-session";

describe("Phase 10: classifyUsageWarningLevel", () => {
  it("returns OK below 70% of the allowance", () => {
    expect(classifyUsageWarningLevel(69, 100)).toBe("OK");
  });

  it("returns WARNING_70 at exactly 70%", () => {
    expect(classifyUsageWarningLevel(70, 100)).toBe("WARNING_70");
  });

  it("returns WARNING_85 at exactly 85%", () => {
    expect(classifyUsageWarningLevel(85, 100)).toBe("WARNING_85");
  });

  it("returns WARNING_95 at exactly 95%", () => {
    expect(classifyUsageWarningLevel(95, 100)).toBe("WARNING_95");
  });

  it("returns OVERAGE at or beyond 100%, never a fifth 'blocked' state", () => {
    expect(classifyUsageWarningLevel(100, 100)).toBe("OVERAGE");
    expect(classifyUsageWarningLevel(250, 100)).toBe("OVERAGE");
  });

  it("treats a zero allowance with zero usage as OK, and any usage against a zero allowance as OVERAGE (never a division artefact)", () => {
    expect(classifyUsageWarningLevel(0, 0)).toBe("OK");
    expect(classifyUsageWarningLevel(1, 0)).toBe("OVERAGE");
  });
});

describe("Phase 10: getTenantUsageSummary", () => {
  it("aggregates active vehicles, billable users, storage, OCR pages and WhatsApp messages for the current period", async () => {
    const { tenant, session } = await makeSession("Platform Administrator", [["platformBilling", "CONFIGURE"]]);
    await updatePlatformBillingSettings(session, { defaultIncludedOcrPages: 10, defaultIncludedWhatsAppMessages: 10, defaultIncludedStorageBytes: 1_000_000 });
    await createVehicle(tenant.id);
    await createVehicle(tenant.id);
    const role = await createRole(tenant.id);
    await createUser({ tenantId: tenant.id, roleId: role.id, email: `${crypto.randomUUID()}@example.test` });

    const mediaAsset = await prisma.mediaAsset.create({
      data: {
        tenantId: tenant.id, ownerType: "MOVEMENT_DOCUMENT", ownerId: tenant.id, capturedByUserId: session.userId,
        capturedAt: new Date(), fileName: "doc.pdf", contentType: "application/pdf", fileSizeBytes: 1024,
        storageKey: `usage-test/${crypto.randomUUID()}`, checksumSha256: crypto.randomUUID().replaceAll("-", ""),
        idempotencyKey: crypto.randomUUID(), category: "OTHER_DOCUMENT", uploadStatus: "READY",
      },
    });
    await prisma.documentExtraction.create({ data: { tenantId: tenant.id, mediaAssetId: mediaAsset.id, providerId: "test-provider" } });

    const usage = await getTenantUsageSummary(tenant.id, new Date());
    // makeSession's own actor is also an ACTIVE user, so 1 (actor) + 1 = 2.
    expect(usage.activeVehicleCount).toBe(2);
    expect(usage.billableUserCount).toBe(2);
    expect(usage.ocrPages.used).toBe(1);
    expect(usage.ocrPages.allowance).toBe(10);
    expect(usage.ocrPages.level).toBe("OK");
    expect(usage.whatsappMessages.used).toBe(0);
    expect(usage.transfer.available).toBe(false);
  });

  it("reports OVERAGE once OCR extractions exceed the configured allowance", async () => {
    const { tenant, session } = await makeSession("Platform Administrator", [["platformBilling", "CONFIGURE"]]);
    await updatePlatformBillingSettings(session, { defaultIncludedOcrPages: 1 });

    for (let i = 0; i < 2; i += 1) {
      const mediaAsset = await prisma.mediaAsset.create({
        data: {
          tenantId: tenant.id, ownerType: "MOVEMENT_DOCUMENT", ownerId: tenant.id, capturedByUserId: session.userId,
          capturedAt: new Date(), fileName: `doc-${i}.pdf`, contentType: "application/pdf", fileSizeBytes: 1024,
          storageKey: `usage-test/${crypto.randomUUID()}`, checksumSha256: crypto.randomUUID().replaceAll("-", ""),
          idempotencyKey: crypto.randomUUID(), category: "OTHER_DOCUMENT", uploadStatus: "READY",
        },
      });
      await prisma.documentExtraction.create({ data: { tenantId: tenant.id, mediaAssetId: mediaAsset.id, providerId: "test-provider" } });
    }

    const usage = await getTenantUsageSummary(tenant.id, new Date());
    expect(usage.ocrPages.used).toBe(2);
    expect(usage.ocrPages.level).toBe("OVERAGE");
  });
});
