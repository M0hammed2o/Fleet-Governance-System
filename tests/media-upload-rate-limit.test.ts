import crypto from "node:crypto";
import { describe, it, expect } from "vitest";
import { prisma } from "@/lib/db/prisma";
import { uploadMediaAsset, MediaUploadRateLimitExceededError } from "@/lib/repositories/media-asset-repository";
import { createTenant, createRole, createUser, createDriver, fakeImageBytes } from "./helpers/fixtures";

async function makeActor(tenantId: string) {
  const role = await createRole(tenantId);
  return createUser({ tenantId, roleId: role.id, email: `${crypto.randomUUID()}@example.test` });
}

describe("Phase 11: media upload abuse prevention (rate limit)", () => {
  it("rejects an upload once the same actor has uploaded 200 assets within the 5-minute window", async () => {
    const tenant = await createTenant();
    const actor = await makeActor(tenant.id);
    const driver = await createDriver(tenant.id);
    const now = new Date();

    // Seed 200 pre-existing MediaAsset rows directly (bypassing the real
    // upload pipeline for test speed) attributed to this actor within the window.
    await prisma.mediaAsset.createMany({
      data: Array.from({ length: 200 }, (_, i) => ({
        tenantId: tenant.id,
        ownerType: "DRIVER_PORTRAIT" as const,
        ownerId: driver.id,
        capturedByUserId: actor.id,
        capturedAt: now,
        fileName: `seed-${i}.jpg`,
        contentType: "image/jpeg",
        fileSizeBytes: 1024,
        storageKey: `rate-limit-test/${crypto.randomUUID()}`,
        checksumSha256: crypto.randomBytes(32).toString("hex"),
        idempotencyKey: crypto.randomUUID(),
        category: "DRIVER_PORTRAIT" as const,
        uploadStatus: "READY" as const,
      })),
    });

    await expect(
      uploadMediaAsset({
        tenantId: tenant.id,
        actorUserId: actor.id,
        ownerType: "DRIVER_PORTRAIT",
        ownerId: driver.id,
        fileName: "one-too-many.jpg",
        contentType: "image/jpeg",
        data: await fakeImageBytes(1),
        idempotencyKey: crypto.randomUUID(),
      }),
    ).rejects.toBeInstanceOf(MediaUploadRateLimitExceededError);
  });

  it("does not rate-limit a different actor in the same tenant", async () => {
    const tenant = await createTenant();
    const busyActor = await makeActor(tenant.id);
    const otherActor = await makeActor(tenant.id);
    const driver = await createDriver(tenant.id);
    const now = new Date();

    await prisma.mediaAsset.createMany({
      data: Array.from({ length: 200 }, (_, i) => ({
        tenantId: tenant.id,
        ownerType: "DRIVER_PORTRAIT" as const,
        ownerId: driver.id,
        capturedByUserId: busyActor.id,
        capturedAt: now,
        fileName: `seed-${i}.jpg`,
        contentType: "image/jpeg",
        fileSizeBytes: 1024,
        storageKey: `rate-limit-test/${crypto.randomUUID()}`,
        checksumSha256: crypto.randomBytes(32).toString("hex"),
        idempotencyKey: crypto.randomUUID(),
        category: "DRIVER_PORTRAIT" as const,
        uploadStatus: "READY" as const,
      })),
    });

    const asset = await uploadMediaAsset({
      tenantId: tenant.id,
      actorUserId: otherActor.id,
      ownerType: "DRIVER_PORTRAIT",
      ownerId: driver.id,
      fileName: "fine.jpg",
      contentType: "image/jpeg",
      data: await fakeImageBytes(2),
      idempotencyKey: crypto.randomUUID(),
    });
    expect(asset.id).toBeDefined();
  });

  it("never rate-limits a system/job-generated upload with no actorUserId", async () => {
    const tenant = await createTenant();
    const driver = await createDriver(tenant.id);
    const now = new Date();

    // Seed 200 prior uploads with NO actor (system-generated) — should never gate a subsequent system upload.
    await prisma.mediaAsset.createMany({
      data: Array.from({ length: 200 }, (_, i) => ({
        tenantId: tenant.id,
        ownerType: "DRIVER_PORTRAIT" as const,
        ownerId: driver.id,
        capturedByUserId: null,
        capturedAt: now,
        fileName: `seed-${i}.jpg`,
        contentType: "image/jpeg",
        fileSizeBytes: 1024,
        storageKey: `rate-limit-test/${crypto.randomUUID()}`,
        checksumSha256: crypto.randomBytes(32).toString("hex"),
        idempotencyKey: crypto.randomUUID(),
        category: "DRIVER_PORTRAIT" as const,
        uploadStatus: "READY" as const,
      })),
    });

    const asset = await uploadMediaAsset({
      tenantId: tenant.id,
      actorUserId: null,
      ownerType: "DRIVER_PORTRAIT",
      ownerId: driver.id,
      fileName: "system-generated.jpg",
      contentType: "image/jpeg",
      data: await fakeImageBytes(3),
      idempotencyKey: crypto.randomUUID(),
    });
    expect(asset.id).toBeDefined();
  });
});
