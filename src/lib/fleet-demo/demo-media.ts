import type { MediaAssetOwnerType, MediaCategory, PrismaClient } from "../../generated/prisma/client";
import { assertStorageKeyInTenant, createStorageProviderResolver, objectKeysOf } from "../storage/provider-registry";

/** Demo files go through the app's own storage providers: local disk on a laptop, R2/S3 when hosted. */
const storage = createStorageProviderResolver();

export interface DemoMediaInput {
  id: string; tenantId: string; ownerType: MediaAssetOwnerType; ownerId: string; category: MediaCategory;
  capturedByUserId: string; capturedAt: Date; fileName: string; contentType: string; data: Buffer; metadata: Record<string, unknown>;
}

export async function storeDemoMedia(prisma: PrismaClient, input: DemoMediaInput) {
  const { provider, name } = storage.current();
  const stored = await provider.store(input.tenantId, input.category, input.fileName, input.data, input.contentType);
  return prisma.mediaAsset.create({
    data: {
      id: input.id, tenantId: input.tenantId, ownerType: input.ownerType, ownerId: input.ownerId, category: input.category, capturedByUserId: input.capturedByUserId,
      capturedAt: input.capturedAt, fileName: input.fileName, contentType: input.contentType, fileSizeBytes: stored.fileSizeBytes, storageKey: stored.storageKey,
      checksumSha256: stored.checksumSha256, storageProvider: name, idempotencyKey: `demo:${input.id}`, uploadStatus: "READY",
      captureMetadata: { simulatedDemo: true, containsRealPerson: false, ...input.metadata },
    },
  });
}

/** Lists the tenant's stored objects before a reset; call the returned function after the rows are gone. */
export async function planDemoMediaRemoval(prisma: PrismaClient, tenantId: string): Promise<() => Promise<void>> {
  const assets = await prisma.mediaAsset.findMany({ where: { tenantId }, select: { storageKey: true, thumbnailStorageKey: true, originalStorageKey: true, storageProvider: true } });
  return async () => {
    let failed = 0;
    for (const asset of assets) {
      for (const key of objectKeysOf(asset)) {
        try {
          assertStorageKeyInTenant(tenantId, key);
          await storage.forRecorded(asset.storageProvider).delete(key);
        } catch {
          failed += 1; // an orphaned demo object is harmless
        }
      }
    }
    if (failed > 0) process.stderr.write(`  ${failed} old demo file(s) could not be deleted from storage.\n`);
  };
}
