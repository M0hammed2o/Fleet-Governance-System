import { describe, expect, it, beforeEach } from "vitest";
import os from "node:os";
import path from "node:path";
import fs from "node:fs/promises";
import { S3Client } from "@aws-sdk/client-s3";
import {
  S3StorageProvider,
  InvalidStorageKeyError,
  PENDING_UPLOAD_TAG,
  MAX_SIGNED_URL_SECONDS,
  buildHardenedObjectKey,
  tenantOfStorageKey,
  loadS3ConfigFromEnv,
  type S3StorageConfig,
} from "@/lib/storage/s3-provider";
import { LocalFilesystemStorageProvider } from "@/lib/storage/local-filesystem-provider";
import { supportsLifecycleOperations, type ObjectStorageProvider } from "@/lib/storage/provider";
import { R2CompatibleStorageProvider } from "@/lib/storage/r2-compatible-provider";
import { validateRuntimeConfiguration } from "@/lib/config/runtime-config-core";

/**
 * Storage contract tests for the AWS S3 provider (Fleet V1 AWS readiness, brief §21-27/§64).
 *
 * No AWS account and no network: the provider runs against a real `S3Client` (so presigning is
 * the genuine SigV4 implementation) whose `send` is replaced by an in-memory, S3-shaped bucket.
 * That emulator is intentionally strict about the things that matter — keys, storage classes,
 * tags, 404 semantics — so these tests fail if the provider stops behaving like S3 expects.
 *
 * The shared behaviours (round trip, missing object, delete) also run against the local
 * provider, so both implementations are held to one contract rather than two.
 */

type StoredObject = {
  body: Buffer;
  contentType?: string;
  storageClass: string;
  metadata: Record<string, string>;
  tagging: string;
  sse?: string;
  restore?: string;
};

function notFound(): Error {
  const err = new Error("NotFound") as Error & { name: string; $metadata: { httpStatusCode: number } };
  err.name = "NotFound";
  err.$metadata = { httpStatusCode: 404 };
  return err;
}

/** A real S3Client whose transport is an in-memory bucket. Returns the client and the bucket. */
function emulatedS3(): { client: S3Client; objects: Map<string, StoredObject>; calls: { name: string; input: Record<string, unknown> }[]; bucketUp: { value: boolean } } {
  const client = new S3Client({
    region: "af-south-1",
    credentials: { accessKeyId: "AKIAEXAMPLETESTONLY", secretAccessKey: "test-only-not-a-real-secret" },
  });
  const objects = new Map<string, StoredObject>();
  const calls: { name: string; input: Record<string, unknown> }[] = [];
  const bucketUp = { value: true };

  (client as unknown as { send: (cmd: { constructor: { name: string }; input: Record<string, unknown> }) => Promise<unknown> }).send = async (cmd) => {
    const name = cmd.constructor.name;
    const input = cmd.input;
    calls.push({ name, input });
    const key = input.Key as string;
    switch (name) {
      case "HeadBucketCommand":
        if (!bucketUp.value) throw new Error("AccessDenied: bucket fleet-evidence-prod-af-south-1 in account 123456789012");
        return {};
      case "PutObjectCommand":
        objects.set(key, {
          body: Buffer.from(input.Body as Buffer),
          contentType: input.ContentType as string,
          storageClass: "STANDARD",
          metadata: (input.Metadata as Record<string, string>) ?? {},
          tagging: (input.Tagging as string) ?? "",
          sse: input.ServerSideEncryption as string,
        });
        return {};
      case "HeadObjectCommand": {
        const o = objects.get(key);
        if (!o) throw notFound();
        return { ContentLength: o.body.byteLength, ContentType: o.contentType, StorageClass: o.storageClass === "STANDARD" ? undefined : o.storageClass, Metadata: o.metadata, Restore: o.restore };
      }
      case "GetObjectCommand": {
        const o = objects.get(key);
        if (!o) throw Object.assign(notFound(), { name: "NoSuchKey" });
        return { Body: (async function* () { yield o.body; })(), ContentType: o.contentType };
      }
      case "DeleteObjectCommand":
        objects.delete(key);
        return {};
      case "PutObjectTaggingCommand": {
        const o = objects.get(key);
        if (!o) throw notFound();
        o.tagging = ((input.Tagging as { TagSet: { Key: string; Value: string }[] }).TagSet ?? []).map((t) => `${t.Key}=${t.Value}`).join("&");
        return {};
      }
      case "CopyObjectCommand": {
        const source = String(input.CopySource).split("/").slice(1).join("/");
        const o = objects.get(decodeURI(source));
        if (!o) throw notFound();
        objects.set(key, { ...o, body: Buffer.from(o.body), storageClass: (input.StorageClass as string) ?? o.storageClass, sse: input.ServerSideEncryption as string });
        return {};
      }
      case "RestoreObjectCommand": {
        const o = objects.get(key);
        if (!o) throw notFound();
        o.restore = 'ongoing-request="true"';
        return {};
      }
      default:
        throw new Error(`emulator does not implement ${name}`);
    }
  };
  return { client, objects, calls, bucketUp };
}

const TENANT_A = "cltenantaaaaaaaaaaaaaaaaa";
const TENANT_B = "cltenantbbbbbbbbbbbbbbbbb";
const CONFIG: S3StorageConfig = { bucketName: "fleet-evidence-test", region: "af-south-1", kmsKeyId: null, endpoint: null, credentials: null };

/* ------------------------------------------------ shared contract ------------------------------------------------ */

function runSharedContract(label: string, make: () => Promise<ObjectStorageProvider>) {
  describe(`storage contract: ${label}`, () => {
    it("round-trips bytes and returns a server-computed checksum", async () => {
      const provider = await make();
      const data = Buffer.from("gate-evidence-bytes");
      const stored = await provider.store(TENANT_A, "DAMAGE_EVIDENCE", "photo.jpg", data, "image/jpeg");
      expect(stored.fileSizeBytes).toBe(data.byteLength);
      expect(stored.checksumSha256).toMatch(/^[0-9a-f]{64}$/);
      const read = await provider.read(stored.storageKey);
      expect(read?.data.equals(data)).toBe(true);
    });

    it("namespaces every key under its tenant", async () => {
      const provider = await make();
      const stored = await provider.store(TENANT_A, "DAMAGE_EVIDENCE", "photo.jpg", Buffer.from("x"), "image/jpeg");
      expect(tenantOfStorageKey(stored.storageKey)).toBe(TENANT_A);
    });

    it("reports a never-uploaded object as missing instead of throwing", async () => {
      const provider = await make();
      const presigned = await provider.createPresignedUpload(TENANT_A, "DAMAGE_EVIDENCE", "clip.mp4", "video/mp4", 900);
      const confirmation = await provider.confirmUpload(presigned.storageKey);
      expect(confirmation.exists).toBe(false);
    });

    it("deletes objects", async () => {
      const provider = await make();
      const stored = await provider.store(TENANT_A, "DAMAGE_EVIDENCE", "photo.jpg", Buffer.from("x"), "image/jpeg");
      await provider.delete(stored.storageKey);
      expect(await provider.read(stored.storageKey)).toBeNull();
    });
  });
}

let localDir: string;
beforeEach(async () => {
  localDir = await fs.mkdtemp(path.join(os.tmpdir(), "fleet-storage-contract-"));
});

runSharedContract("local filesystem", async () => new LocalFilesystemStorageProvider(localDir));
runSharedContract("AWS S3 (emulated transport)", async () => new S3StorageProvider(CONFIG, emulatedS3().client));

/* --------------------------------------------- S3-specific guarantees -------------------------------------------- */

describe("S3 object keys", () => {
  it("never contain client-supplied filename text", async () => {
    const { client } = emulatedS3();
    const provider = new S3StorageProvider(CONFIG, client);
    const stored = await provider.store(TENANT_A, "DAMAGE_EVIDENCE", "../../tenantB/secret passport scan.jpg", Buffer.from("x"), "image/jpeg");
    expect(stored.storageKey).toMatch(/^tenants\/cltenantaaaaaaaaaaaaaaaaa\/fleet\/damage_evidence\/[0-9a-f-]{36}$/);
    expect(stored.storageKey).not.toMatch(/passport|\.\.|tenantB|\.jpg/);
  });

  it("keeps the original filename as metadata, not as the key", async () => {
    const { client, objects } = emulatedS3();
    const provider = new S3StorageProvider(CONFIG, client);
    const stored = await provider.store(TENANT_A, "DAMAGE_EVIDENCE", "front bumper.jpg", Buffer.from("x"), "image/jpeg");
    expect(objects.get(stored.storageKey)?.metadata["original-filename"]).toBe("front%20bumper.jpg");
  });

  it("refuses to build a key from a malformed tenant id or category", () => {
    expect(() => buildHardenedObjectKey("../tenantB", "DAMAGE_EVIDENCE")).toThrow(InvalidStorageKeyError);
    expect(() => buildHardenedObjectKey(TENANT_A, "../../etc" as never)).toThrow(InvalidStorageKeyError);
  });

  it("refuses to operate on a key it would never have written (path traversal / foreign prefix)", async () => {
    const { client } = emulatedS3();
    const provider = new S3StorageProvider(CONFIG, client);
    for (const key of ["../tenants/x", "tenants/../../etc/passwd", "backups/db.dump", "tenants/a/fleet/x/not-a-uuid", ""]) {
      await expect(provider.read(key)).rejects.toThrow(InvalidStorageKeyError);
      await expect(provider.getSignedReadUrl(key, 300)).rejects.toThrow(InvalidStorageKeyError);
      await expect(provider.delete(key)).rejects.toThrow(InvalidStorageKeyError);
    }
  });

  it("still reads a legacy local/R2-format key, so a key-preserving migration stays readable", () => {
    expect(tenantOfStorageKey(`${TENANT_A}/DAMAGE_EVIDENCE/123e4567-e89b-42d3-a456-426614174000-photo.jpg`)).toBe(TENANT_A);
  });
});

describe("S3 encryption and presigned uploads", () => {
  it("requests server-side encryption on every stored object", async () => {
    const { client, objects } = emulatedS3();
    const provider = new S3StorageProvider(CONFIG, client);
    const stored = await provider.store(TENANT_A, "DAMAGE_EVIDENCE", "p.jpg", Buffer.from("x"), "image/jpeg");
    expect(objects.get(stored.storageKey)?.sse).toBe("AES256");
  });

  it("uses SSE-KMS when a key is configured", async () => {
    const { client, objects } = emulatedS3();
    const provider = new S3StorageProvider({ ...CONFIG, kmsKeyId: "arn:aws:kms:af-south-1:000000000000:key/test" }, client);
    const stored = await provider.store(TENANT_A, "DAMAGE_EVIDENCE", "p.jpg", Buffer.from("x"), "image/jpeg");
    expect(objects.get(stored.storageKey)?.sse).toBe("aws:kms");
  });

  it("signs the encryption and pending-tag headers so a client cannot strip them", async () => {
    const provider = new S3StorageProvider(CONFIG, emulatedS3().client);
    const upload = await provider.createPresignedUpload(TENANT_A, "DAMAGE_EVIDENCE", "clip.mp4", "video/mp4", 900);
    const signedHeaders = new URL(upload.uploadUrl).searchParams.get("X-Amz-SignedHeaders") ?? "";
    expect(signedHeaders).toContain("x-amz-server-side-encryption");
    expect(signedHeaders).toContain("x-amz-tagging");
    expect(upload.method).toBe("PUT");
    expect(upload.headers["x-amz-server-side-encryption"]).toBe("AES256");
    expect(upload.headers["x-amz-tagging"]).toBe(PENDING_UPLOAD_TAG);
    // not hoisted into the URL, where they would be optional for the uploader
    expect(upload.uploadUrl).not.toContain("x-amz-server-side-encryption=");
  });

  it("presigned upload URLs expire when asked and carry no credentials", async () => {
    const provider = new S3StorageProvider(CONFIG, emulatedS3().client);
    const upload = await provider.createPresignedUpload(TENANT_A, "DAMAGE_EVIDENCE", "clip.mp4", "video/mp4", 900);
    const url = new URL(upload.uploadUrl);
    expect(url.searchParams.get("X-Amz-Expires")).toBe("900");
    expect(upload.uploadUrl).not.toContain("test-only-not-a-real-secret");
  });

  it("clears the pending tag on confirmation so the lifecycle rule no longer expires the object", async () => {
    const { client, objects } = emulatedS3();
    const provider = new S3StorageProvider(CONFIG, client);
    const upload = await provider.createPresignedUpload(TENANT_A, "DAMAGE_EVIDENCE", "clip.mp4", "video/mp4", 900);
    // simulate the client's direct PUT landing with the signed headers
    objects.set(upload.storageKey, { body: Buffer.from("video"), contentType: "video/mp4", storageClass: "STANDARD", metadata: {}, tagging: PENDING_UPLOAD_TAG });
    const confirmation = await provider.confirmUpload(upload.storageKey);
    expect(confirmation).toEqual({ exists: true, fileSizeBytes: 5 });
    expect(objects.get(upload.storageKey)?.tagging).toBe("");
  });
});

describe("S3 signed reads", () => {
  it("are time-limited and never a permanent public URL", async () => {
    const { client } = emulatedS3();
    const provider = new S3StorageProvider(CONFIG, client);
    const stored = await provider.store(TENANT_A, "DAMAGE_EVIDENCE", "p.jpg", Buffer.from("x"), "image/jpeg");
    const url = new URL(await provider.getSignedReadUrl(stored.storageKey, 300));
    expect(url.searchParams.get("X-Amz-Expires")).toBe("300");
    expect(url.searchParams.get("X-Amz-Signature")).toMatch(/^[0-9a-f]{64}$/);
  });

  it("refuses non-positive, fractional or over-long lifetimes", async () => {
    const { client } = emulatedS3();
    const provider = new S3StorageProvider(CONFIG, client);
    const stored = await provider.store(TENANT_A, "DAMAGE_EVIDENCE", "p.jpg", Buffer.from("x"), "image/jpeg");
    await expect(provider.getSignedReadUrl(stored.storageKey, 0)).rejects.toThrow(RangeError);
    await expect(provider.getSignedReadUrl(stored.storageKey, 1.5)).rejects.toThrow(RangeError);
    await expect(provider.getSignedReadUrl(stored.storageKey, MAX_SIGNED_URL_SECONDS + 1)).rejects.toThrow(RangeError);
    // the existing 24h retention-export lifetime remains accepted
    await expect(provider.getSignedReadUrl(stored.storageKey, 24 * 60 * 60)).resolves.toContain("X-Amz-Expires=86400");
  });
});

describe("S3 lifecycle operations", () => {
  it("is recognised as lifecycle-capable, while local and R2 are not", () => {
    expect(supportsLifecycleOperations(new S3StorageProvider(CONFIG, emulatedS3().client))).toBe(true);
    expect(supportsLifecycleOperations(new LocalFilesystemStorageProvider(localDir))).toBe(false);
    expect(supportsLifecycleOperations(new R2CompatibleStorageProvider(null))).toBe(false);
  });

  it("refuses to copy an object across tenants", async () => {
    const { client } = emulatedS3();
    const provider = new S3StorageProvider(CONFIG, client);
    const stored = await provider.store(TENANT_A, "DAMAGE_EVIDENCE", "p.jpg", Buffer.from("x"), "image/jpeg");
    const foreign = buildHardenedObjectKey(TENANT_B, "DAMAGE_EVIDENCE");
    await expect(provider.copyObject(stored.storageKey, foreign)).rejects.toThrow(/across tenants/);
    const own = buildHardenedObjectKey(TENANT_A, "DAMAGE_EVIDENCE");
    await expect(provider.copyObject(stored.storageKey, own)).resolves.toBeUndefined();
  });

  it("archives in place to the mapped storage class without losing the object or its encryption", async () => {
    const { client, objects } = emulatedS3();
    const provider = new S3StorageProvider(CONFIG, client);
    const stored = await provider.store(TENANT_A, "DAMAGE_EVIDENCE", "p.jpg", Buffer.from("evidence"), "image/jpeg");
    await provider.archiveObject(stored.storageKey, "ARCHIVE");
    expect(objects.get(stored.storageKey)?.storageClass).toBe("GLACIER_IR");
    expect(objects.get(stored.storageKey)?.sse).toBe("AES256");
    expect((await provider.read(stored.storageKey))?.data.toString()).toBe("evidence");
    const metadata = await provider.getMetadata(stored.storageKey);
    expect(metadata?.storageTier).toBe("ARCHIVE");
    expect(metadata?.requiresRestore).toBe(false);
  });

  it("restores only what needs restoring", async () => {
    const { client, calls } = emulatedS3();
    const provider = new S3StorageProvider(CONFIG, client);
    const instant = await provider.store(TENANT_A, "DAMAGE_EVIDENCE", "a.jpg", Buffer.from("a"), "image/jpeg");
    await provider.archiveObject(instant.storageKey, "ARCHIVE");
    await provider.restoreObject(instant.storageKey, 7);
    expect(calls.filter((c) => c.name === "RestoreObjectCommand")).toHaveLength(0);

    const deep = await provider.store(TENANT_A, "DAMAGE_EVIDENCE", "b.jpg", Buffer.from("b"), "image/jpeg");
    await provider.archiveObject(deep.storageKey, "DEEP_ARCHIVE");
    expect((await provider.getMetadata(deep.storageKey))?.requiresRestore).toBe(true);
    await provider.restoreObject(deep.storageKey, 7);
    expect(calls.filter((c) => c.name === "RestoreObjectCommand")).toHaveLength(1);
    expect((await provider.getMetadata(deep.storageKey))?.restoreInProgress).toBe(true);
  });
});

describe("S3 health and configuration", () => {
  it("never leaks the bucket name, account or error text in health detail", async () => {
    const emulator = emulatedS3();
    const provider = new S3StorageProvider(CONFIG, emulator.client);
    expect((await provider.healthCheck()).status).toBe("healthy");
    emulator.bucketUp.value = false;
    const degraded = await provider.healthCheck();
    expect(degraded.status).toBe("degraded");
    expect(degraded.detail).not.toMatch(/fleet-evidence|123456789012|AccessDenied|af-south-1/);
  });

  it("is not configured without a bucket, and defaults to af-south-1", () => {
    expect(loadS3ConfigFromEnv({})).toBeNull();
    expect(loadS3ConfigFromEnv({ S3_BUCKET: "b" })?.region).toBe("af-south-1");
  });

  it("ignores static keys unless an S3-compatible endpoint override is set", () => {
    const withoutEndpoint = loadS3ConfigFromEnv({ S3_BUCKET: "b", S3_ACCESS_KEY_ID: "k", S3_SECRET_ACCESS_KEY: "s" });
    expect(withoutEndpoint?.credentials).toBeNull();
    const withEndpoint = loadS3ConfigFromEnv({ S3_BUCKET: "b", S3_ENDPOINT: "http://localhost:9000", S3_ACCESS_KEY_ID: "k", S3_SECRET_ACCESS_KEY: "s" });
    expect(withEndpoint?.credentials).toEqual({ accessKeyId: "k", secretAccessKey: "s" });
  });

  it("production refuses an endpoint override, static keys, and a missing KMS key", () => {
    const issues = validateRuntimeConfiguration({
      APP_ENV: "production",
      STORAGE_PROVIDER: "s3",
      S3_ENDPOINT: "http://localhost:9000",
      S3_ACCESS_KEY_ID: "k",
      S3_SECRET_ACCESS_KEY: "s",
    }).issues.map((i) => i.variable);
    expect(issues).toEqual(expect.arrayContaining(["S3_BUCKET", "S3_ENDPOINT", "S3_ACCESS_KEY_ID", "S3_KMS_KEY_ID"]));
  });

  it("production accepts a properly configured S3 provider", () => {
    const issues = validateRuntimeConfiguration({
      APP_ENV: "production",
      STORAGE_PROVIDER: "s3",
      S3_BUCKET: "fleet-evidence",
      S3_REGION: "af-south-1",
      S3_KMS_KEY_ID: "arn:aws:kms:af-south-1:000000000000:key/test",
    }).issues.map((i) => i.variable);
    expect(issues.filter((v) => v.startsWith("S3_") || v === "STORAGE_PROVIDER")).toEqual([]);
  });
});
