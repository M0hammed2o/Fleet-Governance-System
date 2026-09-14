import "server-only";
import crypto from "node:crypto";
import {
  S3Client,
  PutObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  HeadBucketCommand,
  DeleteObjectCommand,
  CopyObjectCommand,
  RestoreObjectCommand,
  PutObjectTaggingCommand,
  type StorageClass,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { NodeHttpHandler } from "@smithy/node-http-handler";
import type {
  ObjectStorageProvider,
  ObjectLifecycleOperations,
  ObjectMetadata,
  StoredFile,
  ReadFileResult,
  PresignedUpload,
  ConfirmUploadResult,
  StorageProviderCapabilities,
  StorageHealthResult,
  StorageTier,
} from "@/lib/storage/provider";
import type { MediaCategory } from "@/generated/prisma/client";

/**
 * AWS S3 implementation of ObjectStorageProvider (Fleet V1 AWS readiness).
 *
 * Differs from `r2-compatible-provider.ts` in the ways that matter on AWS rather than just in the
 * endpoint it talks to:
 *
 *  - **No static credentials in AWS.** With no endpoint override, the SDK's default credential
 *    chain is used, which on ECS Fargate resolves the task role. Static keys are accepted ONLY
 *    alongside an explicit `S3_ENDPOINT` (an S3-compatible test target), and runtime-config refuses
 *    both in staging/production.
 *  - **Encryption is requested per object**, in addition to bucket default encryption, so an object
 *    cannot land unencrypted because a bucket policy drifted. For presigned uploads the encryption
 *    header is SIGNED and returned to the client — a client that strips it gets a signature failure
 *    rather than an unencrypted object.
 *  - **Object keys carry no client-supplied text at all**:
 *    `tenants/{tenantId}/fleet/{category}/{uuid}`. The original filename is object metadata and a
 *    MediaAsset column, never part of the key, so there is no path traversal, collision, or
 *    filename-derived information disclosure to reason about.
 *  - **Unconfirmed presigned uploads expire.** A presigned PUT cannot bound size, and an upload that
 *    is never confirmed would otherwise sit in the bucket costing money forever. Presigned uploads
 *    are therefore tagged `upload-state=pending` (a signed header), confirmation removes the tag, and
 *    the bucket lifecycle rule in Terraform expires still-pending objects after 2 days. Size is still
 *    enforced server-side on confirmation, as before.
 *  - **Tiering is supported** (`archiveTier: true`), through purpose-named tiers that never encode a
 *    retention period.
 */

export class S3NotConfiguredError extends Error {
  constructor() {
    super("S3StorageProvider is not configured. Set S3_BUCKET (and S3_REGION, default af-south-1).");
    this.name = "S3NotConfiguredError";
  }
}

export class InvalidStorageKeyError extends Error {
  constructor(reason: string) {
    super(`Refusing storage operation: ${reason}`);
    this.name = "InvalidStorageKeyError";
  }
}

export interface S3StorageConfig {
  bucketName: string;
  region: string;
  /** SSE-KMS key id/ARN. When absent, objects use SSE-S3 (AES256). */
  kmsKeyId: string | null;
  /** S3-compatible test target (MinIO / LocalStack). Never set in AWS. */
  endpoint: string | null;
  /** Static credentials — ONLY honoured together with `endpoint`. */
  credentials: { accessKeyId: string; secretAccessKey: string } | null;
}

export const DEFAULT_S3_REGION = "af-south-1";
export const PENDING_UPLOAD_TAG = "upload-state=pending";
/** SigV4's own ceiling. Note: with temporary (IAM role) credentials a URL also dies when those
 * credentials rotate, which is usually far sooner — see AWS_S3_STORAGE_READINESS.md. */
export const MAX_SIGNED_URL_SECONDS = 7 * 24 * 60 * 60;

export function loadS3ConfigFromEnv(
  env: Readonly<Record<string, string | undefined>> = process.env,
): S3StorageConfig | null {
  const bucketName = env.S3_BUCKET;
  if (!bucketName) return null;
  const endpoint = env.S3_ENDPOINT || null;
  const accessKeyId = env.S3_ACCESS_KEY_ID;
  const secretAccessKey = env.S3_SECRET_ACCESS_KEY;
  return {
    bucketName,
    region: env.S3_REGION || env.AWS_REGION || DEFAULT_S3_REGION,
    kmsKeyId: env.S3_KMS_KEY_ID || null,
    endpoint,
    // Static keys without an endpoint override would bypass the IAM task role in AWS. They are
    // ignored here and rejected outright by runtime-config in staging/production.
    credentials: endpoint && accessKeyId && secretAccessKey ? { accessKeyId, secretAccessKey } : null,
  };
}

/* ------------------------------------------ object keys ------------------------------------------ */

const TENANT_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;
const CATEGORY_PATTERN = /^[A-Z0-9_]{1,64}$/;
const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const HARDENED_KEY = new RegExp(`^tenants/([A-Za-z0-9_-]{1,64})/fleet/[a-z0-9_]{1,64}/${UUID}$`);
/** Keys written by the local/R2 providers. Accepted for read/delete so an object copied from R2
 * into S3 under its original key stays readable during a migration. */
const LEGACY_KEY = new RegExp(`^([A-Za-z0-9_-]{1,64})/[A-Z0-9_]{1,64}/${UUID}-[A-Za-z0-9._-]{0,100}$`);

export function buildHardenedObjectKey(tenantId: string, category: MediaCategory): string {
  if (!TENANT_ID_PATTERN.test(tenantId)) throw new InvalidStorageKeyError("tenant id has an unexpected shape");
  if (!CATEGORY_PATTERN.test(category)) throw new InvalidStorageKeyError("media category has an unexpected shape");
  return `tenants/${tenantId}/fleet/${category.toLowerCase()}/${crypto.randomUUID()}`;
}

/** The tenant a key belongs to, or null if the key is not one this provider would ever have written. */
export function tenantOfStorageKey(storageKey: string): string | null {
  return HARDENED_KEY.exec(storageKey)?.[1] ?? LEGACY_KEY.exec(storageKey)?.[1] ?? null;
}

function requireRecognisedKey(storageKey: string): string {
  const tenant = tenantOfStorageKey(storageKey);
  if (!tenant) throw new InvalidStorageKeyError("storage key is not a recognised tenant evidence key");
  return tenant;
}

/* --------------------------------------------- tiers --------------------------------------------- */

const TIER_TO_CLASS: Record<StorageTier, StorageClass> = {
  STANDARD: "STANDARD",
  INFREQUENT_ACCESS: "STANDARD_IA",
  // Glacier Instant Retrieval: archive pricing, but still millisecond reads — evidence stays
  // retrievable without a restore round trip, which matters when an auditor asks for it.
  ARCHIVE: "GLACIER_IR",
  DEEP_ARCHIVE: "DEEP_ARCHIVE",
};

function classToTier(storageClass: string | undefined): StorageTier | "UNKNOWN" {
  switch (storageClass ?? "STANDARD") {
    case "STANDARD":
      return "STANDARD";
    case "STANDARD_IA":
    case "ONEZONE_IA":
    case "INTELLIGENT_TIERING":
      return "INFREQUENT_ACCESS";
    case "GLACIER_IR":
      return "ARCHIVE";
    case "GLACIER":
    case "DEEP_ARCHIVE":
      return "DEEP_ARCHIVE";
    default:
      return "UNKNOWN";
  }
}

/* -------------------------------------------- provider ------------------------------------------- */

function isNotFound(err: unknown): boolean {
  if (typeof err !== "object" || err === null) return false;
  const e = err as { name?: string; $metadata?: { httpStatusCode?: number } };
  return e.name === "NotFound" || e.name === "NoSuchKey" || e.$metadata?.httpStatusCode === 404;
}

async function streamToBuffer(body: unknown): Promise<Buffer> {
  const stream = body as AsyncIterable<Uint8Array>;
  const chunks: Buffer[] = [];
  for await (const chunk of stream) chunks.push(Buffer.from(chunk));
  return Buffer.concat(chunks);
}

function assertSignedUrlLifetime(expiresInSeconds: number): void {
  if (!Number.isInteger(expiresInSeconds) || expiresInSeconds < 1 || expiresInSeconds > MAX_SIGNED_URL_SECONDS) {
    throw new RangeError(`signed URL lifetime must be 1..${MAX_SIGNED_URL_SECONDS} seconds`);
  }
}

export class S3StorageProvider implements ObjectStorageProvider, ObjectLifecycleOperations {
  readonly providerId = "s3";
  readonly capabilities: StorageProviderCapabilities = {
    privateObjects: true,
    tenantPrefixedKeys: true,
    signedReads: true,
    presignedUploads: true,
    integrityMetadata: true,
    deleteObjects: true,
    archiveTier: true,
    // Object Lock is a bucket-level decision made at creation time (see the readiness doc) — this
    // provider does not pretend to offer a legal-hold API it cannot guarantee on every bucket.
    legalHoldApi: false,
    credentialRotation: true,
  };

  private readonly config: S3StorageConfig | null;
  private readonly client: S3Client | null;

  constructor(config: S3StorageConfig | null = loadS3ConfigFromEnv(), client?: S3Client) {
    this.config = config;
    this.client = config
      ? (client ??
        new S3Client({
          region: config.region,
          ...(config.endpoint ? { endpoint: config.endpoint, forcePathStyle: true } : {}),
          ...(config.credentials ? { credentials: config.credentials } : {}),
          maxAttempts: 3,
          requestHandler: new NodeHttpHandler({ connectionTimeout: 5_000, requestTimeout: 30_000 }),
        }))
      : null;
  }

  get isConfigured(): boolean {
    return this.config !== null;
  }

  private require(): { client: S3Client; config: S3StorageConfig } {
    if (!this.client || !this.config) throw new S3NotConfiguredError();
    return { client: this.client, config: this.config };
  }

  private encryption(config: S3StorageConfig) {
    return config.kmsKeyId
      ? { ServerSideEncryption: "aws:kms" as const, SSEKMSKeyId: config.kmsKeyId }
      : { ServerSideEncryption: "AES256" as const };
  }

  async healthCheck(): Promise<StorageHealthResult> {
    if (!this.client || !this.config) {
      return { status: "not_configured", detail: "durable object storage is not configured" };
    }
    try {
      await this.client.send(new HeadBucketCommand({ Bucket: this.config.bucketName }));
      return { status: "healthy", detail: "durable object storage is reachable" };
    } catch {
      // never echo the bucket name, region or error text: this reaches operator dashboards
      return { status: "degraded", detail: "durable object storage is unavailable" };
    }
  }

  async store(
    tenantId: string,
    category: MediaCategory,
    fileName: string,
    data: Buffer,
    contentType: string,
  ): Promise<StoredFile> {
    const { client, config } = this.require();
    const storageKey = buildHardenedObjectKey(tenantId, category);
    const checksumSha256 = crypto.createHash("sha256").update(data).digest("hex");
    await client.send(
      new PutObjectCommand({
        Bucket: config.bucketName,
        Key: storageKey,
        Body: data,
        ContentType: contentType,
        ...this.encryption(config),
        Metadata: {
          // S3 user metadata travels as HTTP headers: ASCII only, and kept short
          "original-filename": encodeURIComponent(fileName).slice(0, 256),
          sha256: checksumSha256,
        },
      }),
    );
    return { storageKey, checksumSha256, fileSizeBytes: data.byteLength };
  }

  async createPresignedUpload(
    tenantId: string,
    category: MediaCategory,
    fileName: string,
    contentType: string,
    expiresInSeconds: number,
  ): Promise<PresignedUpload> {
    const { client, config } = this.require();
    assertSignedUrlLifetime(expiresInSeconds);
    const storageKey = buildHardenedObjectKey(tenantId, category);
    const encryption = this.encryption(config);
    const command = new PutObjectCommand({
      Bucket: config.bucketName,
      Key: storageKey,
      ContentType: contentType,
      Tagging: PENDING_UPLOAD_TAG,
      ...encryption,
      Metadata: { "original-filename": encodeURIComponent(fileName).slice(0, 256) },
    });
    const signedHeaderNames = [
      "x-amz-server-side-encryption",
      "x-amz-tagging",
      "x-amz-meta-original-filename",
      ...(config.kmsKeyId ? ["x-amz-server-side-encryption-aws-kms-key-id"] : []),
    ];
    // Keep these as SIGNED HEADERS rather than hoisting them into the query string: the client
    // must send exactly these values, so it cannot drop encryption or the pending tag.
    const uploadUrl = await getSignedUrl(client, command, {
      expiresIn: expiresInSeconds,
      unhoistableHeaders: new Set(signedHeaderNames),
    });
    const headers: Record<string, string> = {
      "Content-Type": contentType,
      "x-amz-server-side-encryption": encryption.ServerSideEncryption,
      "x-amz-tagging": PENDING_UPLOAD_TAG,
      "x-amz-meta-original-filename": encodeURIComponent(fileName).slice(0, 256),
    };
    if (config.kmsKeyId) headers["x-amz-server-side-encryption-aws-kms-key-id"] = config.kmsKeyId;
    return {
      uploadUrl,
      method: "PUT",
      headers,
      storageKey,
      expiresAt: Math.floor(Date.now() / 1000) + expiresInSeconds,
    };
  }

  async confirmUpload(storageKey: string): Promise<ConfirmUploadResult> {
    const { client, config } = this.require();
    requireRecognisedKey(storageKey);
    try {
      const head = await client.send(new HeadObjectCommand({ Bucket: config.bucketName, Key: storageKey }));
      // confirmed: drop the pending tag so the lifecycle rule no longer expires it
      await client.send(
        new PutObjectTaggingCommand({ Bucket: config.bucketName, Key: storageKey, Tagging: { TagSet: [] } }),
      );
      return { exists: true, fileSizeBytes: head.ContentLength ?? null };
    } catch (err) {
      if (isNotFound(err)) return { exists: false, fileSizeBytes: null };
      throw err;
    }
  }

  async getSignedReadUrl(storageKey: string, expiresInSeconds: number): Promise<string> {
    const { client, config } = this.require();
    requireRecognisedKey(storageKey);
    assertSignedUrlLifetime(expiresInSeconds);
    return getSignedUrl(client, new GetObjectCommand({ Bucket: config.bucketName, Key: storageKey }), {
      expiresIn: expiresInSeconds,
    });
  }

  async read(storageKey: string): Promise<ReadFileResult | null> {
    const { client, config } = this.require();
    requireRecognisedKey(storageKey);
    try {
      const result = await client.send(new GetObjectCommand({ Bucket: config.bucketName, Key: storageKey }));
      if (!result.Body) return null;
      return { data: await streamToBuffer(result.Body), contentType: result.ContentType ?? "application/octet-stream" };
    } catch (err) {
      if (isNotFound(err)) return null;
      throw err;
    }
  }

  async delete(storageKey: string): Promise<void> {
    const { client, config } = this.require();
    requireRecognisedKey(storageKey);
    await client.send(new DeleteObjectCommand({ Bucket: config.bucketName, Key: storageKey }));
  }

  /* ------------------------------------ lifecycle operations ------------------------------------ */

  async getMetadata(storageKey: string): Promise<ObjectMetadata | null> {
    const { client, config } = this.require();
    requireRecognisedKey(storageKey);
    try {
      const head = await client.send(new HeadObjectCommand({ Bucket: config.bucketName, Key: storageKey }));
      const tier = classToTier(head.StorageClass);
      const restore = head.Restore ?? "";
      const expiry = /expiry-date="([^"]+)"/.exec(restore)?.[1];
      return {
        contentType: head.ContentType ?? null,
        fileSizeBytes: head.ContentLength ?? null,
        storageTier: tier,
        requiresRestore: tier === "DEEP_ARCHIVE" && !expiry,
        restoreInProgress: restore.includes('ongoing-request="true"'),
        restoredUntil: expiry ? new Date(expiry) : null,
        metadata: head.Metadata ?? {},
      };
    } catch (err) {
      if (isNotFound(err)) return null;
      throw err;
    }
  }

  async copyObject(sourceKey: string, destinationKey: string): Promise<void> {
    const { client, config } = this.require();
    const sourceTenant = requireRecognisedKey(sourceKey);
    const destinationTenant = requireRecognisedKey(destinationKey);
    if (sourceTenant !== destinationTenant) {
      throw new InvalidStorageKeyError("copy across tenants is never permitted");
    }
    await client.send(
      new CopyObjectCommand({
        Bucket: config.bucketName,
        Key: destinationKey,
        CopySource: `${config.bucketName}/${encodeURI(sourceKey)}`,
        MetadataDirective: "COPY",
        TaggingDirective: "COPY",
        ...this.encryption(config),
      }),
    );
  }

  async archiveObject(storageKey: string, tier: StorageTier): Promise<void> {
    const { client, config } = this.require();
    requireRecognisedKey(storageKey);
    // In-place copy with a new storage class. Metadata and tags are preserved; nothing is deleted,
    // so a legal hold recorded against the MediaAsset is unaffected by tiering.
    await client.send(
      new CopyObjectCommand({
        Bucket: config.bucketName,
        Key: storageKey,
        CopySource: `${config.bucketName}/${encodeURI(storageKey)}`,
        StorageClass: TIER_TO_CLASS[tier],
        MetadataDirective: "COPY",
        TaggingDirective: "COPY",
        ...this.encryption(config),
      }),
    );
  }

  async restoreObject(storageKey: string, days: number): Promise<void> {
    const { client, config } = this.require();
    requireRecognisedKey(storageKey);
    if (!Number.isInteger(days) || days < 1 || days > 30) throw new RangeError("restore days must be 1..30");
    const metadata = await this.getMetadata(storageKey);
    // STANDARD / IA / GLACIER_IR are directly readable — restoring them is an API error on S3
    if (!metadata || metadata.storageTier !== "DEEP_ARCHIVE") return;
    await client.send(
      new RestoreObjectCommand({
        Bucket: config.bucketName,
        Key: storageKey,
        RestoreRequest: { Days: days, GlacierJobParameters: { Tier: "Standard" } },
      }),
    );
  }
}
