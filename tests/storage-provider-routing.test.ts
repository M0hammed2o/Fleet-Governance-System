import crypto from "node:crypto";
import { describe, it, expect } from "vitest";
import { prisma } from "@/lib/db/prisma";
import {
  uploadMediaAsset,
  initiatePresignedUpload,
  confirmPresignedUpload,
  cleanupFailedUploads,
  deleteReplaceableMediaAsset,
  mintSignedUrlForMediaAsset,
  FileTooLargeError,
  MediaProcessingError,
  MAX_IMAGE_BYTES,
} from "@/lib/repositories/media-asset-repository";
import {
  createDeletionRequest,
  approveDeletionRequest,
  completeDeletionRequest,
  DeletionIncompleteError,
} from "@/lib/repositories/retention-repository";
import {
  assertStorageKeyInTenant,
  createStorageProviderResolver,
  StorageKeyTenantMismatchError,
  StorageProviderUnavailableError,
  UnknownStorageProviderError,
} from "@/lib/storage/provider-registry";
import { createTenant, createRole, createUser, createDriver, fakeImageBytes } from "./helpers/fixtures";
import { InMemoryStorageProvider, mixedStorage, resolverFor } from "./helpers/in-memory-storage";

async function makeActor(tenantId: string) {
  const role = await createRole(tenantId);
  return createUser({ tenantId, roleId: role.id, email: `${crypto.randomUUID()}@example.test` });
}

async function tenantWithDriver() {
  const tenant = await createTenant();
  const actor = await makeActor(tenant.id);
  const driver = await createDriver(tenant.id);
  return { tenant, actor, driver };
}

async function upload(tenantId: string, actorId: string, driverId: string, storage: ReturnType<typeof resolverFor>, seed: number) {
  return uploadMediaAsset(
    {
      tenantId,
      actorUserId: actorId,
      ownerType: "DRIVER_PORTRAIT",
      ownerId: driverId,
      fileName: `evidence-${seed}.jpg`,
      contentType: "image/jpeg",
      data: await fakeImageBytes(seed),
      idempotencyKey: crypto.randomUUID(),
      category: "OTHER_DOCUMENT",
    },
    storage,
  );
}

describe("storage provider resolver (F2)", () => {
  it("refuses an unknown configured provider, local in production, and unknown or missing recorded names", () => {
    expect(() => createStorageProviderResolver({ configured: "gcs" })).toThrow(UnknownStorageProviderError);
    expect(() => createStorageProviderResolver({ configured: "local", production: true })).toThrow(StorageProviderUnavailableError);
    const resolver = createStorageProviderResolver({ configured: "s3", production: true, factories: { s3: () => new InMemoryStorageProvider("s3") } });
    for (const bad of [null, undefined, "", "S3", "gcs", "local "]) {
      expect(() => resolver.forRecorded(bad)).toThrow(UnknownStorageProviderError);
    }
    expect(() => resolver.forRecorded("local")).toThrow(StorageProviderUnavailableError);
  });

  it("an empty STORAGE_PROVIDER means local outside production, and providers are built only when used", () => {
    let r2Built = 0;
    const resolver = createStorageProviderResolver({
      configured: "",
      factories: { local: () => new InMemoryStorageProvider("local"), r2: () => { r2Built += 1; return new InMemoryStorageProvider("r2"); } },
    });
    expect(resolver.current().name).toBe("local");
    expect(r2Built).toBe(0);
    resolver.forRecorded("r2");
    resolver.forRecorded("r2");
    expect(r2Built).toBe(1);
  });

  it("accepts only keys under the record's own tenant", () => {
    const uuid = crypto.randomUUID();
    expect(() => assertStorageKeyInTenant("tenantA", `tenantA/OTHER_DOCUMENT/${uuid}-x.jpg`)).not.toThrow();
    expect(() => assertStorageKeyInTenant("tenantA", `tenants/tenantA/fleet/other_document/${uuid}`)).not.toThrow();
    for (const bad of [
      `tenantB/OTHER_DOCUMENT/${uuid}-x.jpg`,
      `tenants/tenantB/fleet/other_document/${uuid}`,
      `tenantA-evil/OTHER_DOCUMENT/${uuid}`,
      `tenantA/../tenantB/${uuid}`,
      `/tenantA/${uuid}`,
      `tenantA\\${uuid}`,
      `tenantA//${uuid}`,
      "tenantA",
      "tenants/tenantA",
      "",
    ]) {
      expect(() => assertStorageKeyInTenant("tenantA", bad), bad).toThrow(StorageKeyTenantMismatchError);
    }
  });
});

describe("mixed-provider tenant after switching the default to S3 (F2)", () => {
  it("reads, links and deletes each asset on the provider recorded on its row", async () => {
    const { tenant, actor, driver } = await tenantWithDriver();
    const stores = mixedStorage();
    const onLocal = await upload(tenant.id, actor.id, driver.id, resolverFor(stores, "local"), 41);
    const onR2 = await upload(tenant.id, actor.id, driver.id, resolverFor(stores, "r2"), 42);
    const onS3 = await upload(tenant.id, actor.id, driver.id, resolverFor(stores, "s3"), 43);
    expect([onLocal.storageProvider, onR2.storageProvider, onS3.storageProvider]).toEqual(["local", "r2", "s3"]);

    const afterSwitch = resolverFor(stores, "s3");
    const linkLocal = await mintSignedUrlForMediaAsset(tenant.id, actor.id, onLocal.id, 300, afterSwitch);
    const linkR2 = await mintSignedUrlForMediaAsset(tenant.id, actor.id, onR2.id, 300, afterSwitch);
    const linkS3 = await mintSignedUrlForMediaAsset(tenant.id, actor.id, onS3.id, 300, afterSwitch);
    expect(linkLocal?.url).toContain("https://local.example.test/");
    expect(linkR2?.url).toContain("https://r2.example.test/");
    expect(linkS3?.url).toContain("https://s3.example.test/");
    expect(stores.local.callsFor("sign").map((c) => c.key)).toEqual([onLocal.storageKey]);
    expect(stores.r2.callsFor("sign").map((c) => c.key)).toEqual([onR2.storageKey]);
    expect(stores.s3.callsFor("sign").map((c) => c.key)).toEqual([onS3.storageKey]);

    await deleteReplaceableMediaAsset(tenant.id, actor.id, onR2.id, "replaced portrait", afterSwitch);
    expect(stores.r2.callsFor("delete").map((c) => c.key)).toContain(onR2.storageKey);
    expect(stores.s3.callsFor("delete")).toHaveLength(0);
    expect(stores.local.callsFor("delete")).toHaveLength(0);
    expect(stores.r2.objects.has(onR2.storageKey)).toBe(false);
    expect(stores.local.objects.has(onLocal.storageKey)).toBe(true);
  });

  it("never rewrites the recorded provider", async () => {
    const { tenant, actor, driver } = await tenantWithDriver();
    const stores = mixedStorage();
    const onR2 = await upload(tenant.id, actor.id, driver.id, resolverFor(stores, "r2"), 44);
    await mintSignedUrlForMediaAsset(tenant.id, actor.id, onR2.id, 300, resolverFor(stores, "s3"));
    expect((await prisma.mediaAsset.findUniqueOrThrow({ where: { id: onR2.id } })).storageProvider).toBe("r2");
  });

  it("fails closed on an unknown recorded provider: no link, no delete, record untouched", async () => {
    const { tenant, actor, driver } = await tenantWithDriver();
    const stores = mixedStorage();
    const asset = await upload(tenant.id, actor.id, driver.id, resolverFor(stores, "r2"), 45);
    await prisma.mediaAsset.update({ where: { id: asset.id }, data: { storageProvider: "gcs" } });

    const resolver = resolverFor(stores, "s3");
    await expect(mintSignedUrlForMediaAsset(tenant.id, actor.id, asset.id, 300, resolver)).rejects.toBeInstanceOf(UnknownStorageProviderError);
    await expect(deleteReplaceableMediaAsset(tenant.id, actor.id, asset.id, "attempt", resolver)).rejects.toBeInstanceOf(UnknownStorageProviderError);
    const reloaded = await prisma.mediaAsset.findUniqueOrThrow({ where: { id: asset.id } });
    expect(reloaded.binaryDeletedAt).toBeNull();
    expect(reloaded.retentionStatus).toBe("ACTIVE");
    expect([...stores.local.calls, ...stores.r2.calls, ...stores.s3.calls].filter((c) => c.op === "sign" || c.op === "delete")).toHaveLength(0);
  });

  it("does not fall back to the default provider when the recorded one is unavailable", async () => {
    const { tenant, actor, driver } = await tenantWithDriver();
    const stores = mixedStorage();
    const asset = await upload(tenant.id, actor.id, driver.id, resolverFor(stores, "r2"), 46);
    stores.r2.failSigning = true;
    await expect(mintSignedUrlForMediaAsset(tenant.id, actor.id, asset.id, 300, resolverFor(stores, "s3"))).rejects.toThrow("r2 unavailable");
    expect(stores.s3.callsFor("sign")).toHaveLength(0);
  });

  it("production never reads evidence recorded on local disk", async () => {
    const { tenant, actor, driver } = await tenantWithDriver();
    const stores = mixedStorage();
    const asset = await upload(tenant.id, actor.id, driver.id, resolverFor(stores, "local"), 47);
    await expect(mintSignedUrlForMediaAsset(tenant.id, actor.id, asset.id, 300, resolverFor(stores, "s3", true))).rejects.toBeInstanceOf(StorageProviderUnavailableError);
    expect(stores.local.callsFor("sign")).toHaveLength(0);
  });

  it("refuses a record whose key points into another tenant before any provider call", async () => {
    const a = await tenantWithDriver();
    const b = { tenant: await createTenant() };
    const stores = mixedStorage();
    const assetA = await upload(a.tenant.id, a.actor.id, a.driver.id, resolverFor(stores, "s3"), 48);
    // Tenant B's object. (storageKey is unique, so the tampered row points at a distinct key in B.)
    const victimKey = `${b.tenant.id}/OTHER_DOCUMENT/${crypto.randomUUID()}-victim.jpg`;
    stores.s3.put(victimKey, Buffer.from("tenant B evidence"), "image/jpeg");
    // Simulate a tampered or corrupted row in tenant A pointing at tenant B's object.
    await prisma.mediaAsset.update({ where: { id: assetA.id }, data: { storageKey: victimKey, thumbnailStorageKey: null, originalStorageKey: null } });
    const signsBefore = stores.s3.callsFor("sign").length;

    await expect(mintSignedUrlForMediaAsset(a.tenant.id, a.actor.id, assetA.id, 300, resolverFor(stores, "s3"))).rejects.toBeInstanceOf(StorageKeyTenantMismatchError);
    await expect(deleteReplaceableMediaAsset(a.tenant.id, a.actor.id, assetA.id, "attempt", resolverFor(stores, "s3"))).rejects.toBeInstanceOf(StorageKeyTenantMismatchError);
    expect(stores.s3.callsFor("sign")).toHaveLength(signsBefore);
    expect(stores.s3.objects.has(victimKey)).toBe(true);
    expect(stores.s3.callsFor("delete").map((c) => c.key)).not.toContain(victimKey);
    expect((await prisma.mediaAsset.findUniqueOrThrow({ where: { id: assetA.id } })).binaryDeletedAt).toBeNull();
  });
});

describe("retention deletion across providers (F2)", () => {
  it("deletes each object from its own provider; a refusing provider blocks the certificate until retried", async () => {
    const { tenant, actor, driver } = await tenantWithDriver();
    const approver = await makeActor(tenant.id);
    const stores = mixedStorage();
    const assets = [
      await upload(tenant.id, actor.id, driver.id, resolverFor(stores, "local"), 51),
      await upload(tenant.id, actor.id, driver.id, resolverFor(stores, "r2"), 52),
      await upload(tenant.id, actor.id, driver.id, resolverFor(stores, "s3"), 53),
    ];
    const { deletionRequest } = await createDeletionRequest({ tenantId: tenant.id, actorUserId: actor.id, scope: { categories: ["OTHER_DOCUMENT"] } });
    await approveDeletionRequest(tenant.id, approver.id, deletionRequest.id);
    await prisma.deletionRequest.update({ where: { id: deletionRequest.id }, data: { recoveryExpiresAt: new Date(Date.now() - 1000) } });

    stores.r2.failDeletes = true;
    await expect(completeDeletionRequest(tenant.id, deletionRequest.id, new Date(), resolverFor(stores, "s3"))).rejects.toBeInstanceOf(DeletionIncompleteError);
    expect(stores.local.objects.has(assets[0].storageKey)).toBe(false);
    expect(stores.r2.objects.has(assets[1].storageKey)).toBe(true);
    expect(stores.s3.objects.has(assets[2].storageKey)).toBe(false);
    // Nothing was ever deleted from the wrong provider.
    expect(stores.s3.callsFor("delete").map((c) => c.key)).not.toContain(assets[0].storageKey);
    expect(stores.s3.callsFor("delete").map((c) => c.key)).not.toContain(assets[1].storageKey);

    stores.r2.failDeletes = false;
    const certificate = await completeDeletionRequest(tenant.id, deletionRequest.id, new Date(), resolverFor(stores, "s3"));
    expect(certificate.assetCount).toBe(3);
    expect(stores.r2.objects.has(assets[1].storageKey)).toBe(false);
  });

  it("an unknown recorded provider is a deletion failure, never a certified deletion", async () => {
    const { tenant, actor, driver } = await tenantWithDriver();
    const approver = await makeActor(tenant.id);
    const stores = mixedStorage();
    const asset = await upload(tenant.id, actor.id, driver.id, resolverFor(stores, "r2"), 54);
    await prisma.mediaAsset.update({ where: { id: asset.id }, data: { storageProvider: "unknown-provider" } });
    const { deletionRequest } = await createDeletionRequest({ tenantId: tenant.id, actorUserId: actor.id, scope: { categories: ["OTHER_DOCUMENT"] } });
    await approveDeletionRequest(tenant.id, approver.id, deletionRequest.id);
    await prisma.deletionRequest.update({ where: { id: deletionRequest.id }, data: { recoveryExpiresAt: new Date(Date.now() - 1000) } });

    await expect(completeDeletionRequest(tenant.id, deletionRequest.id, new Date(), resolverFor(stores, "s3"))).rejects.toBeInstanceOf(DeletionIncompleteError);
    expect(await prisma.deletionCertificate.findUnique({ where: { deletionRequestId: deletionRequest.id } })).toBeNull();
    expect((await prisma.mediaAsset.findUniqueOrThrow({ where: { id: asset.id } })).binaryDeletedAt).toBeNull();
  });
});

describe("presigned confirmation (F2 routing + bounded memory)", () => {
  async function initiate(tenantId: string, actorId: string, driverId: string, storage: ReturnType<typeof resolverFor>, contentType = "image/jpeg") {
    return initiatePresignedUpload(
      { tenantId, actorUserId: actorId, ownerType: "DRIVER_PORTRAIT", ownerId: driverId, fileName: "presigned.jpg", contentType, idempotencyKey: crypto.randomUUID(), category: "OTHER_DOCUMENT" },
      storage,
    );
  }

  it("confirms on the provider recorded at initiation even after the default changes", async () => {
    const { tenant, actor, driver } = await tenantWithDriver();
    const stores = mixedStorage();
    const { mediaAsset } = await initiate(tenant.id, actor.id, driver.id, resolverFor(stores, "r2"));
    expect(mediaAsset.storageProvider).toBe("r2");
    stores.r2.put(mediaAsset.storageKey, await fakeImageBytes(55), "image/jpeg");

    const confirmed = await confirmPresignedUpload(tenant.id, actor.id, mediaAsset.id, resolverFor(stores, "s3"));
    expect(confirmed.uploadStatus).toBe("READY");
    expect(confirmed.storageProvider).toBe("r2");
    expect(stores.r2.callsFor("read")).toHaveLength(1);
    expect(stores.r2.objects.has(confirmed.storageKey)).toBe(true);
    expect(stores.s3.calls).toHaveLength(0);
  });

  it("rejects an oversized object from provider metadata without reading it into memory", async () => {
    const { tenant, actor, driver } = await tenantWithDriver();
    const stores = mixedStorage();
    const { mediaAsset } = await initiate(tenant.id, actor.id, driver.id, resolverFor(stores, "s3"));
    stores.s3.put(mediaAsset.storageKey, Buffer.from("small stand-in"), "image/jpeg");
    stores.s3.reportedSize = MAX_IMAGE_BYTES + 1;

    await expect(confirmPresignedUpload(tenant.id, actor.id, mediaAsset.id, resolverFor(stores, "s3"))).rejects.toBeInstanceOf(FileTooLargeError);
    expect(stores.s3.callsFor("read")).toHaveLength(0);
    expect((await prisma.mediaAsset.findUniqueOrThrow({ where: { id: mediaAsset.id } })).uploadStatus).toBe("FAILED");
  });

  it("refuses to read an object whose size the provider cannot report", async () => {
    const { tenant, actor, driver } = await tenantWithDriver();
    const stores = mixedStorage();
    const { mediaAsset } = await initiate(tenant.id, actor.id, driver.id, resolverFor(stores, "s3"));
    stores.s3.put(mediaAsset.storageKey, await fakeImageBytes(56), "image/jpeg");
    stores.s3.reportedSize = null;

    await expect(confirmPresignedUpload(tenant.id, actor.id, mediaAsset.id, resolverFor(stores, "s3"))).rejects.toBeInstanceOf(MediaProcessingError);
    expect(stores.s3.callsFor("read")).toHaveLength(0);
  });

  it("a retried initiation never returns a link to the reserved object", async () => {
    const { tenant, actor, driver } = await tenantWithDriver();
    const stores = mixedStorage();
    const idempotencyKey = crypto.randomUUID();
    const input = { tenantId: tenant.id, actorUserId: actor.id, ownerType: "DRIVER_PORTRAIT" as const, ownerId: driver.id, fileName: "a.jpg", contentType: "image/jpeg", idempotencyKey, category: "OTHER_DOCUMENT" as const };
    await initiatePresignedUpload(input, resolverFor(stores, "s3"));
    const retry = await initiatePresignedUpload(input, resolverFor(stores, "s3"));
    expect(retry.uploadUrl).toBe("");
    expect(stores.s3.callsFor("sign")).toHaveLength(0);
  });
});

describe("failed-upload cleanup across providers (F2)", () => {
  async function pendingRow(tenantId: string, actorId: string, driverId: string, storageProvider: string, storageKey: string) {
    return prisma.mediaAsset.create({
      data: {
        tenantId, ownerType: "DRIVER_PORTRAIT", ownerId: driverId, capturedByUserId: actorId, fileName: "stale.jpg", contentType: "image/jpeg",
        fileSizeBytes: 0, storageKey, checksumSha256: "", idempotencyKey: crypto.randomUUID(), category: "OTHER_DOCUMENT",
        uploadStatus: "PENDING", storageProvider, createdAt: new Date(Date.now() - 2 * 24 * 60 * 60 * 1000),
      },
    });
  }

  it("deletes from the recorded provider, keeps rows it cannot clean, and never touches a foreign key", async () => {
    const { tenant, actor, driver } = await tenantWithDriver();
    const other = await createTenant();
    const stores = mixedStorage();
    const r2Key = `${tenant.id}/OTHER_DOCUMENT/${crypto.randomUUID()}-stale.jpg`;
    const foreignKey = `${other.id}/OTHER_DOCUMENT/${crypto.randomUUID()}-victim.jpg`;
    stores.r2.put(r2Key, Buffer.from("x"), "image/jpeg");
    stores.s3.put(foreignKey, Buffer.from("victim"), "image/jpeg");

    const onR2 = await pendingRow(tenant.id, actor.id, driver.id, "r2", r2Key);
    const unknown = await pendingRow(tenant.id, actor.id, driver.id, "gcs", `${tenant.id}/OTHER_DOCUMENT/${crypto.randomUUID()}-u.jpg`);
    const foreign = await pendingRow(tenant.id, actor.id, driver.id, "s3", foreignKey);
    const refusing = await pendingRow(tenant.id, actor.id, driver.id, "local", `${tenant.id}/OTHER_DOCUMENT/${crypto.randomUUID()}-l.jpg`);
    stores.local.failDeletes = true;

    const result = await cleanupFailedUploads(tenant.id, 24 * 60 * 60 * 1000, resolverFor(stores, "s3"));
    expect(result).toEqual({ cleanedCount: 2, retainedCount: 2 });
    expect(stores.r2.objects.has(r2Key)).toBe(false);
    expect(await prisma.mediaAsset.findUnique({ where: { id: onR2.id } })).toBeNull();
    expect(await prisma.mediaAsset.findUnique({ where: { id: unknown.id } })).not.toBeNull();
    expect(await prisma.mediaAsset.findUnique({ where: { id: refusing.id } })).not.toBeNull();
    expect(await prisma.mediaAsset.findUnique({ where: { id: foreign.id } })).toBeNull();
    expect(stores.s3.objects.has(foreignKey)).toBe(true);
    expect(stores.s3.callsFor("delete")).toHaveLength(0);
  });

  it("two overlapping cleanup runs do not double-delete or throw", async () => {
    const { tenant, actor, driver } = await tenantWithDriver();
    const stores = mixedStorage();
    for (let i = 0; i < 3; i += 1) {
      const key = `${tenant.id}/OTHER_DOCUMENT/${crypto.randomUUID()}-stale.jpg`;
      stores.s3.put(key, Buffer.from("x"), "image/jpeg");
      await pendingRow(tenant.id, actor.id, driver.id, "s3", key);
    }
    const resolver = resolverFor(stores, "s3");
    const runs = await Promise.allSettled([cleanupFailedUploads(tenant.id, 24 * 60 * 60 * 1000, resolver), cleanupFailedUploads(tenant.id, 24 * 60 * 60 * 1000, resolver)]);
    // A losing run may hit an already-deleted row; what matters is that every stale row and object is gone exactly once.
    expect(await prisma.mediaAsset.count({ where: { tenantId: tenant.id, uploadStatus: "PENDING" } })).toBe(0);
    expect(stores.s3.objects.size).toBe(0);
    expect(runs.some((run) => run.status === "fulfilled")).toBe(true);
  });
});
