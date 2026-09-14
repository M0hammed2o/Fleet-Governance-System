import crypto from "node:crypto";
import { describe, it, expect } from "vitest";
import { prisma } from "@/lib/db/prisma";
import { ForbiddenError } from "@/lib/auth/authorize";
import { uploadMediaAsset } from "@/lib/repositories/media-asset-repository";
import {
  createExportRequest,
  getExportRequestInTenant,
  listExportRequestsInTenant,
  mintExportDownloadUrl,
  revokeExportRequest,
  EXPORT_AVAILABILITY_SECONDS,
  EXPORT_DOWNLOAD_URL_SECONDS,
  ExportRequestNotFoundError,
  ExportRequestNotAvailableError,
  ExportAssetNotAvailableError,
} from "@/lib/repositories/retention-repository";
import { createDriver, createTenant, fakeImageBytes } from "./helpers/fixtures";
import { makeSessionForTenant } from "./helpers/billing-session";
import { mixedStorage, resolverFor } from "./helpers/in-memory-storage";

const EXPORTER: Array<[string, string]> = [["retention", "EXPORT"]];

async function exportFixture(storageName: "local" | "r2" | "s3" = "local") {
  const tenant = await createTenant();
  const { session } = await makeSessionForTenant(tenant, "Exporter", EXPORTER);
  const driver = await createDriver(tenant.id);
  const stores = mixedStorage();
  const asset = await uploadMediaAsset(
    {
      tenantId: tenant.id, actorUserId: session.userId, ownerType: "DRIVER_PORTRAIT", ownerId: driver.id, fileName: "e.jpg",
      contentType: "image/jpeg", data: await fakeImageBytes(61), idempotencyKey: crypto.randomUUID(), category: "OTHER_DOCUMENT",
    },
    resolverFor(stores, storageName),
  );
  const request = await createExportRequest({ tenantId: tenant.id, actorUserId: session.userId, scope: { categories: ["OTHER_DOCUMENT"] } });
  return { tenant, session, driver, stores, asset, request };
}

describe("export availability vs link lifetime (F1)", () => {
  it("keeps the export available for 24 hours while every minted link lives 5 minutes", async () => {
    const { session, stores, asset, request } = await exportFixture("s3");
    const created = request.requestedAt.getTime();
    expect(request.expiresAt!.getTime() - created).toBeGreaterThanOrEqual(EXPORT_AVAILABILITY_SECONDS * 1000 - 5000);

    const almostDayLater = new Date(created + (EXPORT_AVAILABILITY_SECONDS - 60) * 1000);
    const link = await mintExportDownloadUrl(session, request.id, asset.id, almostDayLater, resolverFor(stores, "s3"));
    expect(link.url).toContain("https://s3.example.test/");
    expect(stores.s3.callsFor("sign").map((call) => call.expiresInSeconds)).toEqual([EXPORT_DOWNLOAD_URL_SECONDS]);
    expect(EXPORT_DOWNLOAD_URL_SECONDS).toBeLessThanOrEqual(300);
    expect(link.expiresAt.getTime() - almostDayLater.getTime()).toBe(EXPORT_DOWNLOAD_URL_SECONDS * 1000);
  });

  it("refreshing mints a new short link each time, and each mint is audited", async () => {
    const { session, stores, asset, request } = await exportFixture("s3");
    const resolver = resolverFor(stores, "s3");
    await mintExportDownloadUrl(session, request.id, asset.id, new Date(), resolver);
    await mintExportDownloadUrl(session, request.id, asset.id, new Date(), resolver);
    expect(stores.s3.callsFor("sign")).toHaveLength(2);
    expect(await prisma.auditLog.count({ where: { tenantId: session.tenantId, action: "retention.exportDownloadUrlMinted", entityId: request.id } })).toBe(2);
  });

  it("two concurrent refreshes both succeed without changing the export", async () => {
    const { session, stores, asset, request } = await exportFixture("s3");
    const resolver = resolverFor(stores, "s3");
    const results = await Promise.all([
      mintExportDownloadUrl(session, request.id, asset.id, new Date(), resolver),
      mintExportDownloadUrl(session, request.id, asset.id, new Date(), resolver),
    ]);
    expect(results).toHaveLength(2);
    const reloaded = await prisma.exportRequest.findUniqueOrThrow({ where: { id: request.id } });
    expect(reloaded.status).toBe("READY");
    expect(reloaded.expiresAt?.getTime()).toBe(request.expiresAt?.getTime());
  });

  it("refuses to mint after the availability window", async () => {
    const { session, stores, asset, request } = await exportFixture("s3");
    const afterWindow = new Date(request.expiresAt!.getTime() + 1000);
    await expect(mintExportDownloadUrl(session, request.id, asset.id, afterWindow, resolverFor(stores, "s3"))).rejects.toBeInstanceOf(ExportRequestNotAvailableError);
    expect(stores.s3.callsFor("sign")).toHaveLength(0);
  });

  it("stores no link in the manifest, and strips links from exports created before the fix", async () => {
    const { tenant, request } = await exportFixture("local");
    expect(JSON.stringify(request.manifest)).not.toContain("signedUrl");

    const legacy = await prisma.exportRequest.update({
      where: { id: request.id },
      data: { manifest: { assets: [{ mediaAssetId: "x", checksumSha256: "a".repeat(64), signedUrl: "https://example.test/old-24h-link" }], generatedAt: new Date().toISOString() } },
    });
    expect(JSON.stringify(legacy.manifest)).toContain("old-24h-link");
    expect(JSON.stringify((await getExportRequestInTenant(tenant.id, request.id)).manifest)).not.toContain("old-24h-link");
    expect(JSON.stringify(await listExportRequestsInTenant(tenant.id))).not.toContain("old-24h-link");
  });
});

describe("who may refresh an export link (F1)", () => {
  it("requires retention:EXPORT", async () => {
    const { tenant, stores, asset, request } = await exportFixture("s3");
    const { session: noExport } = await makeSessionForTenant(tenant, "Viewer", [["mediaAsset", "VIEW"]]);
    await expect(mintExportDownloadUrl(noExport, request.id, asset.id, new Date(), resolverFor(stores, "s3"))).rejects.toBeInstanceOf(ForbiddenError);
    expect(stores.s3.callsFor("sign")).toHaveLength(0);
  });

  it("a foreign tenant cannot refresh, or even detect, another tenant's export", async () => {
    const { stores, asset, request } = await exportFixture("s3");
    const otherTenant = await createTenant();
    const { session: foreigner } = await makeSessionForTenant(otherTenant, "Foreign Exporter", EXPORTER);
    await expect(mintExportDownloadUrl(foreigner, request.id, asset.id, new Date(), resolverFor(stores, "s3"))).rejects.toBeInstanceOf(ExportRequestNotFoundError);
    await expect(revokeExportRequest(foreigner, request.id, "attack")).rejects.toBeInstanceOf(ExportRequestNotFoundError);
    expect(stores.s3.callsFor("sign")).toHaveLength(0);
    expect((await prisma.exportRequest.findUniqueOrThrow({ where: { id: request.id } })).status).toBe("READY");
  });

  it("refuses a file that is not in the export's manifest, even from the same tenant", async () => {
    const { tenant, session, driver, stores, request } = await exportFixture("s3");
    const later = await uploadMediaAsset(
      {
        tenantId: tenant.id, actorUserId: session.userId, ownerType: "DRIVER_PORTRAIT", ownerId: driver.id, fileName: "later.jpg",
        contentType: "image/jpeg", data: await fakeImageBytes(62), idempotencyKey: crypto.randomUUID(), category: "OTHER_DOCUMENT",
      },
      resolverFor(stores, "s3"),
    );
    await expect(mintExportDownloadUrl(session, request.id, later.id, new Date(), resolverFor(stores, "s3"))).rejects.toBeInstanceOf(ExportAssetNotAvailableError);
  });
});

describe("revoked exports and deleted or changed files (F1)", () => {
  it("a revoked export cannot mint a new link; revoking twice audits once", async () => {
    const { session, stores, asset, request } = await exportFixture("s3");
    await expect(revokeExportRequest(session, request.id, "sent to the wrong recipient")).resolves.toEqual({ revoked: true });
    await expect(revokeExportRequest(session, request.id, "again")).resolves.toEqual({ revoked: false });
    await expect(mintExportDownloadUrl(session, request.id, asset.id, new Date(), resolverFor(stores, "s3"))).rejects.toBeInstanceOf(ExportRequestNotAvailableError);
    expect(await prisma.auditLog.count({ where: { tenantId: session.tenantId, action: "retention.exportRevoked", entityId: request.id } })).toBe(1);
  });

  it("two concurrent revokes produce one revocation", async () => {
    const { session, request } = await exportFixture("s3");
    const results = await Promise.all([revokeExportRequest(session, request.id, "one"), revokeExportRequest(session, request.id, "two")]);
    expect(results.filter((result) => result.revoked)).toHaveLength(1);
    expect(await prisma.auditLog.count({ where: { tenantId: session.tenantId, action: "retention.exportRevoked", entityId: request.id } })).toBe(1);
  });

  it("a file deleted or replaced since the export cannot be linked", async () => {
    const { session, stores, asset, request } = await exportFixture("s3");
    await prisma.mediaAsset.update({ where: { id: asset.id }, data: { checksumSha256: "b".repeat(64) } });
    await expect(mintExportDownloadUrl(session, request.id, asset.id, new Date(), resolverFor(stores, "s3"))).rejects.toBeInstanceOf(ExportAssetNotAvailableError);
    await prisma.mediaAsset.update({ where: { id: asset.id }, data: { checksumSha256: asset.checksumSha256, binaryDeletedAt: new Date(), retentionStatus: "DELETED" } });
    await expect(mintExportDownloadUrl(session, request.id, asset.id, new Date(), resolverFor(stores, "s3"))).rejects.toBeInstanceOf(ExportAssetNotAvailableError);
    expect(stores.s3.callsFor("sign")).toHaveLength(0);
  });

  it("an export spanning several providers links each file from its own provider", async () => {
    const tenant = await createTenant();
    const { session } = await makeSessionForTenant(tenant, "Exporter", EXPORTER);
    const driver = await createDriver(tenant.id);
    const stores = mixedStorage();
    const ids: Record<string, string> = {};
    for (const [index, name] of (["local", "r2", "s3"] as const).entries()) {
      const asset = await uploadMediaAsset(
        {
          tenantId: tenant.id, actorUserId: session.userId, ownerType: "DRIVER_PORTRAIT", ownerId: driver.id, fileName: `${name}.jpg`,
          contentType: "image/jpeg", data: await fakeImageBytes(70 + index), idempotencyKey: crypto.randomUUID(), category: "OTHER_DOCUMENT",
        },
        resolverFor(stores, name),
      );
      ids[name] = asset.id;
    }
    const request = await createExportRequest({ tenantId: tenant.id, actorUserId: session.userId, scope: { categories: ["OTHER_DOCUMENT"] } });
    const afterSwitch = resolverFor(stores, "s3");
    expect((await mintExportDownloadUrl(session, request.id, ids.local, new Date(), afterSwitch)).url).toContain("local.example.test");
    expect((await mintExportDownloadUrl(session, request.id, ids.r2, new Date(), afterSwitch)).url).toContain("r2.example.test");
    expect((await mintExportDownloadUrl(session, request.id, ids.s3, new Date(), afterSwitch)).url).toContain("s3.example.test");
  });
});
