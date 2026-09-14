import { describe, it, expect } from "vitest";
import { prisma } from "@/lib/db/prisma";
import {
  generateDueWhatsAppNotifications,
  deliverPendingWhatsAppNotifications,
  getWhatsAppUsageForPeriod,
} from "@/lib/repositories/whatsapp-notification-repository";
import { upsertWhatsAppPreference } from "@/lib/repositories/whatsapp-preference-repository";
import type { WhatsAppMessage, WhatsAppNotificationProvider, WhatsAppDeliveryResult } from "@/lib/notifications/whatsapp-provider";
import { NoOpWhatsAppProvider, NO_WHATSAPP_PROVIDER_FAILURE_REASON } from "@/lib/notifications/whatsapp-provider";
import { createTenant, createSite, createVehicle, createDriver, createRole, createUser } from "./helpers/fixtures";

class RecordingProvider implements WhatsAppNotificationProvider {
  readonly channel = "NOOP" as const;
  sent: WhatsAppMessage[] = [];
  private readonly outcome: WhatsAppDeliveryResult;

  constructor(outcome: WhatsAppDeliveryResult = { delivered: true }) {
    this.outcome = outcome;
  }

  async send(message: WhatsAppMessage): Promise<WhatsAppDeliveryResult> {
    this.sent.push(message);
    return this.outcome;
  }
}

async function makeOverdueMovement(tenantId: string, now: Date) {
  const site = await createSite(tenantId);
  const driver = await createDriver(tenantId);
  const vehicle = await createVehicle(tenantId);
  const role = await createRole(tenantId);
  const user = await createUser({ tenantId, roleId: role.id, email: `${crypto.randomUUID()}@example.test` });
  return prisma.movementAuthorisation.create({
    data: {
      tenantId, siteId: site.id, vehicleId: vehicle.id, driverId: driver.id, movementType: "DELIVERY",
      referenceCode: `WA-${crypto.randomUUID()}`, requesterUserId: user.id, status: "IN_PROGRESS",
      expectedReturnAt: new Date(now.getTime() - 60 * 60_000),
    },
  });
}

describe("Phase 8: generateDueWhatsAppNotifications — respects opt-in and template-approval gates", () => {
  it("generates nothing for a tenant that has not opted in", async () => {
    const tenant = await createTenant();
    const now = new Date("2026-07-01T12:00:00Z");
    await makeOverdueMovement(tenant.id, now);

    const result = await generateDueWhatsAppNotifications(now, tenant.id);
    expect(result.createdCount).toBe(0);
  });

  it("generates nothing for an opted-in tenant whose category has no approved template — the honest 'no vendor connected' default", async () => {
    const tenant = await createTenant();
    const role = await createRole(tenant.id);
    const admin = await createUser({ tenantId: tenant.id, roleId: role.id, email: `${crypto.randomUUID()}@example.test` });
    await upsertWhatsAppPreference({ tenantId: tenant.id, optedIn: true, phoneNumber: "+27821234567", enabledCategories: ["OVERDUE_RETURN"], configuredByUserId: admin.id });
    const now = new Date("2026-07-02T12:00:00Z");
    await makeOverdueMovement(tenant.id, now);

    const result = await generateDueWhatsAppNotifications(now, tenant.id);
    expect(result.createdCount).toBe(0);
    expect(result.skippedTemplateNotApprovedCount).toBeGreaterThanOrEqual(1);
  });

  it("creates exactly one PENDING record once opted-in, category enabled, and template approved (simulating a future connected vendor), and is idempotent on re-run", async () => {
    const tenant = await createTenant();
    const role = await createRole(tenant.id);
    const admin = await createUser({ tenantId: tenant.id, roleId: role.id, email: `${crypto.randomUUID()}@example.test` });
    await upsertWhatsAppPreference({ tenantId: tenant.id, optedIn: true, phoneNumber: "+27821234567", enabledCategories: ["OVERDUE_RETURN"], configuredByUserId: admin.id });
    await prisma.tenantWhatsAppPreference.update({ where: { tenantId: tenant.id }, data: { approvedTemplateCategories: ["OVERDUE_RETURN"] } });
    const now = new Date("2026-07-03T12:00:00Z");
    const movement = await makeOverdueMovement(tenant.id, now);

    const first = await generateDueWhatsAppNotifications(now, tenant.id);
    expect(first.createdCount).toBe(1);

    const records = await prisma.whatsAppNotificationRecord.findMany({ where: { tenantId: tenant.id } });
    expect(records).toHaveLength(1);
    expect(records[0].noticeKey).toBe(`overdue-return:${movement.id}`);
    expect(records[0].status).toBe("PENDING");

    const second = await generateDueWhatsAppNotifications(now, tenant.id);
    expect(second.createdCount).toBe(0);
    const recordsAfter = await prisma.whatsAppNotificationRecord.findMany({ where: { tenantId: tenant.id } });
    expect(recordsAfter).toHaveLength(1);
  });
});

describe("Phase 8: deliverPendingWhatsAppNotifications", () => {
  it("delivers a PENDING record and marks it SENT with the real message body", async () => {
    const tenant = await createTenant();
    const role = await createRole(tenant.id);
    const admin = await createUser({ tenantId: tenant.id, roleId: role.id, email: `${crypto.randomUUID()}@example.test` });
    await upsertWhatsAppPreference({ tenantId: tenant.id, optedIn: true, phoneNumber: "+27821234567", enabledCategories: ["OVERDUE_RETURN"], configuredByUserId: admin.id });
    await prisma.tenantWhatsAppPreference.update({ where: { tenantId: tenant.id }, data: { approvedTemplateCategories: ["OVERDUE_RETURN"] } });
    const now = new Date("2026-07-04T12:00:00Z");
    await makeOverdueMovement(tenant.id, now);
    await generateDueWhatsAppNotifications(now, tenant.id);

    const provider = new RecordingProvider({ delivered: true });
    const result = await deliverPendingWhatsAppNotifications(provider, now, tenant.id);

    expect(result.delivered).toBe(1);
    expect(provider.sent).toHaveLength(1);
    expect(provider.sent[0].phoneNumber).toBe("+27821234567");
    expect(provider.sent[0].body).toMatch(/past its expected return time/);

    const record = await prisma.whatsAppNotificationRecord.findFirstOrThrow({ where: { tenantId: tenant.id } });
    expect(record.status).toBe("SENT");
    expect(record.channel).toBe("NOOP");
  });

  it("leaves a record PENDING (never sent) if the tenant opts out between generate and deliver", async () => {
    const tenant = await createTenant();
    const role = await createRole(tenant.id);
    const admin = await createUser({ tenantId: tenant.id, roleId: role.id, email: `${crypto.randomUUID()}@example.test` });
    await upsertWhatsAppPreference({ tenantId: tenant.id, optedIn: true, phoneNumber: "+27821234567", enabledCategories: ["OVERDUE_RETURN"], configuredByUserId: admin.id });
    await prisma.tenantWhatsAppPreference.update({ where: { tenantId: tenant.id }, data: { approvedTemplateCategories: ["OVERDUE_RETURN"] } });
    const now = new Date("2026-07-05T12:00:00Z");
    await makeOverdueMovement(tenant.id, now);
    await generateDueWhatsAppNotifications(now, tenant.id);

    await upsertWhatsAppPreference({ tenantId: tenant.id, optedIn: false, phoneNumber: "+27821234567", enabledCategories: ["OVERDUE_RETURN"], configuredByUserId: admin.id });

    const provider = new RecordingProvider();
    const result = await deliverPendingWhatsAppNotifications(provider, now, tenant.id);
    expect(provider.sent).toHaveLength(0);
    expect(result.delivered).toBe(0);

    const record = await prisma.whatsAppNotificationRecord.findFirstOrThrow({ where: { tenantId: tenant.id } });
    expect(record.status).toBe("PENDING");
  });

  // Corrected 2026-09-15 (register R-11): this previously asserted delivered: true, which is the defect.
  it("the no-op provider sends nothing and reports it as not delivered", async () => {
    const provider = new NoOpWhatsAppProvider();
    const result = await provider.send({ tenantId: "t", phoneNumber: "+27821234567", category: "OVERDUE_RETURN", body: "test" });
    expect(result).toEqual({ delivered: false, failureReason: NO_WHATSAPP_PROVIDER_FAILURE_REASON });
  });

  it("delivering through the no-op provider records FAILED and meters no WhatsApp usage", async () => {
    const tenant = await createTenant();
    const role = await createRole(tenant.id);
    const admin = await createUser({ tenantId: tenant.id, roleId: role.id, email: crypto.randomUUID() + "@example.test" });
    await upsertWhatsAppPreference({ tenantId: tenant.id, optedIn: true, phoneNumber: "+27821234567", enabledCategories: ["OVERDUE_RETURN"], configuredByUserId: admin.id });
    await prisma.tenantWhatsAppPreference.update({ where: { tenantId: tenant.id }, data: { approvedTemplateCategories: ["OVERDUE_RETURN"] } });
    const now = new Date("2026-07-06T12:00:00Z");
    await makeOverdueMovement(tenant.id, now);
    await generateDueWhatsAppNotifications(now, tenant.id);

    const result = await deliverPendingWhatsAppNotifications(new NoOpWhatsAppProvider(), now, tenant.id);
    expect(result.delivered).toBe(0);
    const record = await prisma.whatsAppNotificationRecord.findFirstOrThrow({ where: { tenantId: tenant.id } });
    expect(record.status).toBe("FAILED");
    expect(record.deliveredAt).toBeNull();
    expect(record.failureReason).toBe(NO_WHATSAPP_PROVIDER_FAILURE_REASON);
    expect(await getWhatsAppUsageForPeriod(tenant.id, new Date(now.getTime() - 60_000), new Date(now.getTime() + 60_000))).toBe(0);
  });
});

describe("Phase 8: getWhatsAppUsageForPeriod — the Phase 10 billing hook", () => {
  it("counts only SENT records delivered within the given period", async () => {
    const tenant = await createTenant();
    const role = await createRole(tenant.id);
    const admin = await createUser({ tenantId: tenant.id, roleId: role.id, email: `${crypto.randomUUID()}@example.test` });
    await upsertWhatsAppPreference({ tenantId: tenant.id, optedIn: true, phoneNumber: "+27821234567", enabledCategories: ["OVERDUE_RETURN"], configuredByUserId: admin.id });
    await prisma.tenantWhatsAppPreference.update({ where: { tenantId: tenant.id }, data: { approvedTemplateCategories: ["OVERDUE_RETURN"] } });
    const now = new Date("2026-07-06T12:00:00Z");
    await makeOverdueMovement(tenant.id, now);
    await generateDueWhatsAppNotifications(now, tenant.id);
    await deliverPendingWhatsAppNotifications(new RecordingProvider(), now, tenant.id);

    const usage = await getWhatsAppUsageForPeriod(tenant.id, new Date(now.getTime() - 60_000), new Date(now.getTime() + 60_000));
    expect(usage).toBe(1);

    const usageOutsideWindow = await getWhatsAppUsageForPeriod(tenant.id, new Date(now.getTime() + 60_000), new Date(now.getTime() + 120_000));
    expect(usageOutsideWindow).toBe(0);
  });
});
