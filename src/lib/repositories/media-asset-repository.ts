import "server-only";
import crypto from "node:crypto";
import { prisma } from "@/lib/db/prisma";
import { tenantWhere } from "@/lib/db/tenant-scope";
import { recordAudit } from "@/lib/audit/record-audit";
import { verifyResourceAccess } from "@/lib/storage/signed-url";
import {
  assertStorageKeyInTenant,
  createStorageProviderResolver,
  isStorageKeyInTenant,
  objectKeysOf,
  type StorageProviderResolver,
} from "@/lib/storage/provider-registry";
import { classifyContentType, maxBytesForKind, MEDIA_CATEGORY_RULES } from "@/lib/storage/media-categories";
import { compressImage, generateThumbnail } from "@/lib/storage/image-compression";
import { PassthroughVideoCompressionProvider } from "@/lib/storage/video-compression";
import { getEffectiveRetentionPolicy } from "@/lib/repositories/retention-policy-repository";
import { computeScheduledDeletionAt } from "@/lib/retention/deletion-rules";
import type { MediaAssetOwnerType, MediaCategory, Prisma } from "@/generated/prisma/client";
import { isProductionDeployment } from "@/lib/config/runtime-config";

export { classifyContentType, MAX_IMAGE_BYTES, MAX_VIDEO_BYTES } from "@/lib/storage/media-categories";

// F2: new objects go to STORAGE_PROVIDER; existing objects go to the provider recorded on their
// row (see lib/storage/provider-registry.ts). Production refuses `local` either way.
const defaultStorage = createStorageProviderResolver({ production: isProductionDeployment() });
const videoCompressionProvider = new PassthroughVideoCompressionProvider();

/** Shared resolver — reused by retention, billing-email and document-extraction repositories so every read, link and delete of an existing object routes by its recorded provider. */
export function getDefaultStorageResolver(): StorageProviderResolver {
  return defaultStorage;
}

// Short-lived on purpose (SECURITY_AND_POPIA.md "short-lived signed URLs") —
// long enough for a browser to actually load an <img>/<video> src in one
// round trip, short enough that a leaked URL (e.g. copy-pasted, cached
// proxy log) stops working quickly. See DECISIONS.md for the exact value
// chosen and why.
export const SIGNED_URL_DEFAULT_EXPIRY_SECONDS = 300;

// How long a presigned upload URL stays valid before the client must use it.
export const PRESIGNED_UPLOAD_EXPIRY_SECONDS = 900; // 15 minutes

// A PENDING/FAILED row older than this is orphaned — the client either never
// used the presigned URL or the upload never completed — eligible for
// cleanupFailedUploads() (Phase 8B "failed-upload cleanup").
export const FAILED_UPLOAD_CLEANUP_AGE_MS = 24 * 60 * 60 * 1000;
const FAILED_UPLOAD_CLEANUP_BATCH_SIZE = 200;

// --- Typed errors ------------------------------------------------------------
// Every precondition/business-rule violation below is a typed class, not a
// plain Error — this codebase has hit the "untyped Error surfaces as a
// generic 500 instead of a 4xx" bug three times already (BUG-001/002/003,
// see KNOWN_BUGS.md). Every route that calls into this file explicitly
// catches each of these and maps it to the correct status code.

export class InvalidFileTypeError extends Error {
  constructor(contentType: string) {
    super(`Unsupported file type "${contentType}".`);
    this.name = "InvalidFileTypeError";
  }
}

export class MediaDeletionBlockedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "MediaDeletionBlockedError";
  }
}

export class EmptyFileError extends Error {
  constructor() {
    super("The uploaded file is empty.");
    this.name = "EmptyFileError";
  }
}

export class FileTooLargeError extends Error {
  constructor(kind: "image" | "video" | "document", actualBytes: number, maxBytes: number) {
    super(
      `File exceeds the maximum allowed size for ${kind} content ` +
        `(${Math.round(maxBytes / (1024 * 1024))}MB); received ${Math.ceil(actualBytes / (1024 * 1024))}MB.`,
    );
    this.name = "FileTooLargeError";
  }
}

export class ChecksumMismatchError extends Error {
  constructor() {
    super("The uploaded file's server-computed checksum does not match the checksum supplied by the client.");
    this.name = "ChecksumMismatchError";
  }
}

// Phase 11 (storage discipline) — "prevent oversized/repeated media abuse".
// Oversized is already covered by FileTooLargeError above; this is the
// "repeated" half: a deliberately generous per-actor ceiling that no real
// single officer/driver workflow could ever reach (even a very busy gate
// officer processing many vehicles back-to-back uploads a handful of
// photos per vehicle, not dozens per minute) but that catches a genuinely
// runaway or scripted client. Never applied to system/job-generated
// uploads (actorUserId null) — see UploadMediaAssetInput's own doc comment
// for why those have no human actor to rate-limit.
const UPLOAD_RATE_LIMIT_WINDOW_MS = 5 * 60 * 1000;
const UPLOAD_RATE_LIMIT_MAX_PER_ACTOR = 200;

export class MediaUploadRateLimitExceededError extends Error {
  constructor() {
    super("Too many uploads from this account in a short period. Wait a few minutes and try again.");
    this.name = "MediaUploadRateLimitExceededError";
  }
}

async function assertUploadRateLimitNotExceeded(tenantId: string, actorUserId: string, now: Date): Promise<void> {
  const since = new Date(now.getTime() - UPLOAD_RATE_LIMIT_WINDOW_MS);
  const recentCount = await prisma.mediaAsset.count({
    where: { tenantId, capturedByUserId: actorUserId, createdAt: { gte: since } },
  });
  if (recentCount >= UPLOAD_RATE_LIMIT_MAX_PER_ACTOR) throw new MediaUploadRateLimitExceededError();
}

/**
 * Same idempotency key was already used for genuinely different content —
 * distinct from a normal retry (same key, same content, which is a
 * no-op success, not an error — see uploadMediaAsset()).
 */
export class IdempotencyKeyConflictError extends Error {
  constructor() {
    super("This idempotency key was already used for a different upload. Use a new key for different content.");
    this.name = "IdempotencyKeyConflictError";
  }
}

export class MediaOwnerNotFoundError extends Error {
  constructor(ownerType: string, ownerId: string) {
    super(`No ${ownerType} record with id "${ownerId}" was found in your company.`);
    this.name = "MediaOwnerNotFoundError";
  }
}

export class InvalidOrExpiredSignedUrlError extends Error {
  reason: "expired" | "invalid_signature";
  constructor(reason: "expired" | "invalid_signature") {
    super(reason === "expired" ? "This signed media URL has expired." : "This signed media URL is invalid.");
    this.name = "InvalidOrExpiredSignedUrlError";
    this.reason = reason;
  }
}

export class MediaAssetNotFoundForStorageKeyError extends Error {
  constructor() {
    super("No media asset was found for this storage key.");
    this.name = "MediaAssetNotFoundForStorageKeyError";
  }
}

export class MediaProcessingError extends Error {
  constructor(reason: string) {
    super(`Could not process the uploaded file: ${reason}`);
    this.name = "MediaProcessingError";
  }
}

export class PendingUploadNotFoundError extends Error {
  constructor() {
    super("No pending upload was found for this media asset (already confirmed, or never initiated).");
    this.name = "PendingUploadNotFoundError";
  }
}

export class UploadNeverCompletedError extends Error {
  constructor() {
    super("The presigned upload was never completed — no object exists at the reserved storage location.");
    this.name = "UploadNeverCompletedError";
  }
}

function isUniqueConstraintViolation(err: unknown, target: string): boolean {
  return (
    typeof err === "object" &&
    err !== null &&
    "code" in err &&
    (err as { code?: string }).code === "P2002" &&
    JSON.stringify((err as { meta?: unknown }).meta ?? "").includes(target)
  );
}

/**
 * Confirms `ownerId` genuinely belongs to the caller's tenant before letting
 * a MediaAsset attach to it — same "verify before FK" defense-in-depth
 * pattern already used at every route that accepts a foreign tenant-owned id
 * (e.g. compliance-documents route confirming driverId/vehicleId ownership).
 * Kept here (not the route) per D-007, so it's directly unit-testable and
 * applies to every caller, including future ones.
 */
async function assertOwnerExistsInTenant(tenantId: string, ownerType: MediaAssetOwnerType, ownerId: string): Promise<void> {
  let found: unknown = null;
  switch (ownerType) {
    case "GATE_EVENT":
    case "GATE_EVENT_INSPECTION_ITEM":
      found = await prisma.gateEvent.findFirst({ where: tenantWhere(tenantId, { id: ownerId }) });
      break;
    case "MANUAL_FACIAL_VERIFICATION_FALLBACK":
      found = await prisma.manualFacialVerificationFallback.findFirst({ where: tenantWhere(tenantId, { id: ownerId }) });
      break;
    case "DRIVER_PORTRAIT":
      found = await prisma.driver.findFirst({ where: tenantWhere(tenantId, { id: ownerId }) });
      break;
    case "VEHICLE_IMAGE":
      found = await prisma.vehicle.findFirst({ where: tenantWhere(tenantId, { id: ownerId }) });
      break;
    case "STAFF_PROFILE":
      found = await prisma.user.findFirst({ where: tenantWhere(tenantId, { id: ownerId }) });
      break;
    case "COMPLIANCE_DOCUMENT":
      found = await prisma.complianceDocument.findFirst({ where: tenantWhere(tenantId, { id: ownerId }) });
      break;
    case "MOVEMENT_DOCUMENT":
      found = await prisma.movementAuthorisation.findFirst({ where: tenantWhere(tenantId, { id: ownerId }) });
      break;
    case "INVOICE":
      found = await prisma.invoice.findFirst({ where: tenantWhere(tenantId, { id: ownerId }) });
      break;
    // Phase 11 — both many-to-one against InvestigationCase (a case can have
    // several directly-uploaded evidence files and several generated report
    // versions), same pattern as MOVEMENT_DOCUMENT above, not a 1:1 like INVOICE.
    case "INVESTIGATION_CASE":
    case "INVESTIGATION_REPORT":
      found = await prisma.investigationCase.findFirst({ where: tenantWhere(tenantId, { id: ownerId }) });
      break;
    case "GOVERNANCE_ANALYTICS_REPORT":
    case "PILOT_GOVERNANCE_SUMMARY":
      // Analytics/governance reports are tenant-level snapshots rather than
      // evidence owned by one operational record. ownerId is therefore the
      // tenant ID and must match the already-authenticated tenant argument
      // exactly.
      found = ownerId === tenantId;
      break;
  }
  if (!found) throw new MediaOwnerNotFoundError(ownerType, ownerId);
}

const ALLOWED_EXTENSIONS: Record<string, ReadonlySet<string>> = {
  "image/jpeg": new Set(["jpg", "jpeg"]),
  "image/png": new Set(["png"]),
  "image/webp": new Set(["webp"]),
  "image/heic": new Set(["heic"]),
  "application/pdf": new Set(["pdf"]),
  "video/mp4": new Set(["mp4"]),
  "video/quicktime": new Set(["mov"]),
  "video/webm": new Set(["webm"]),
};
const DECEPTIVE_EXTENSION = /\.(?:exe|com|bat|cmd|ps1|msi|scr|jar|js|vbs|sh)(?:\.|$)/i;

export function hasExpectedFileSignature(contentType: string, data: Uint8Array): boolean {
  const ascii = (start: number, end: number) => Buffer.from(data.subarray(start, end)).toString("ascii");
  if (contentType === "application/pdf") return ascii(0, 5) === "%PDF-";
  if (contentType === "image/jpeg") return data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff;
  if (contentType === "image/png") return data.length >= 8 && Buffer.from(data.subarray(0, 8)).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  if (contentType === "image/webp") return ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP";
  if (contentType === "video/webm") return data[0] === 0x1a && data[1] === 0x45 && data[2] === 0xdf && data[3] === 0xa3;
  if (["video/mp4", "video/quicktime", "image/heic"].includes(contentType)) return ascii(4, 8) === "ftyp";
  return false;
}

export function validateUploadIdentity(fileName: string, contentType: string, data: Uint8Array): void {
  if (!fileName || fileName.includes("/") || fileName.includes("\\") || fileName.includes("\0") || DECEPTIVE_EXTENSION.test(fileName)) {
    throw new InvalidFileTypeError("unsafe or deceptive filename");
  }
  const extension = fileName.toLowerCase().split(".").pop() ?? "";
  if (!ALLOWED_EXTENSIONS[contentType.toLowerCase()]?.has(extension)) throw new InvalidFileTypeError("filename extension does not match the declared content type");
  if (!hasExpectedFileSignature(contentType.toLowerCase(), data)) throw new InvalidFileTypeError("file signature does not match the declared content type");
}

/**
 * Runs the category-appropriate compression pipeline (Phase 8B) against
 * already-validated bytes, and returns the *final* bytes/content-type that
 * should actually be persisted and checksummed — compression always runs
 * before the checksum is computed (ARCHITECTURE.md "Do not silently alter
 * previously uploaded evidence... generate the checksum after the final
 * evidence file is created"), never after.
 */
async function runCompressionPipeline(
  kind: "image" | "video" | "document",
  category: MediaCategory,
  data: Buffer,
  contentType: string,
): Promise<{ data: Buffer; contentType: string; compressionProfile: string | null; thumbnail: Buffer | null; original: Buffer | null }> {
  const rule = MEDIA_CATEGORY_RULES[category];

  if (kind === "image") {
    let compressed;
    try {
      compressed = await compressImage(data, rule.imageCompressionProfile);
    } catch (err) {
      throw new MediaProcessingError(err instanceof Error ? err.message : "image compression failed");
    }
    const thumbnail = await generateThumbnail(compressed.data).catch(() => null);
    const original = rule.preserveOriginalByDefault ? data : null;
    return { data: compressed.data, contentType: compressed.contentType, compressionProfile: compressed.profile, thumbnail, original };
  }

  if (kind === "video") {
    const result = await videoCompressionProvider.compress(data, contentType, rule.imageCompressionProfile);
    return { data: result.data, contentType: result.contentType, compressionProfile: result.transcoded ? result.profile : null, thumbnail: null, original: null };
  }

  return { data, contentType, compressionProfile: null, thumbnail: null, original: null };
}

export interface UploadMediaAssetInput {
  tenantId: string;
  /** Null/omitted for a system/job-generated artifact (e.g. a recurring-billing-job invoice PDF) — no human captured it. */
  actorUserId?: string | null;
  ownerType: MediaAssetOwnerType;
  ownerId: string;
  fileName: string;
  contentType: string;
  data: Buffer;
  idempotencyKey: string;
  clientChecksumSha256?: string | null;
  /** Phase 8B — defaults to OTHER_DOCUMENT for callers that haven't been updated to pass one yet. */
  category?: MediaCategory;
  captureMetadata?: Record<string, unknown> | null;
}

/**
 * Uploads and records one piece of evidence (EVID-001/003), through the
 * app server (multipart/form-data) — see `initiatePresignedUpload()` /
 * `confirmPresignedUpload()` for the direct-to-storage path large files
 * should prefer instead (ARCHITECTURE.md "Technical constraints"). Order
 * matters: owner existence → type/size validation (against the original,
 * pre-compression bytes) → compression → checksum (always computed over the
 * *final*, post-compression bytes) → idempotency-key lookup (a genuine
 * retry returns the existing row unchanged, no second store() call, no
 * second DB row) → store → create.
 */
export async function uploadMediaAsset(input: UploadMediaAssetInput, storage: StorageProviderResolver = defaultStorage) {
  if (input.actorUserId) await assertUploadRateLimitNotExceeded(input.tenantId, input.actorUserId, new Date());
  await assertOwnerExistsInTenant(input.tenantId, input.ownerType, input.ownerId);

  if (input.data.byteLength === 0) throw new EmptyFileError();

  const kind = classifyContentType(input.contentType);
  if (!kind) throw new InvalidFileTypeError(input.contentType);
  const maxBytes = maxBytesForKind(kind);
  if (input.data.byteLength > maxBytes) throw new FileTooLargeError(kind, input.data.byteLength, maxBytes);
  validateUploadIdentity(input.fileName, input.contentType, input.data);

  const category = input.category ?? "OTHER_DOCUMENT";
  const processed = await runCompressionPipeline(kind, category, input.data, input.contentType);

  const checksumSha256 = crypto.createHash("sha256").update(processed.data).digest("hex");
  if (input.clientChecksumSha256 && input.clientChecksumSha256.toLowerCase() !== checksumSha256) {
    throw new ChecksumMismatchError();
  }

  const existing = await prisma.mediaAsset.findUnique({
    where: { tenantId_idempotencyKey: { tenantId: input.tenantId, idempotencyKey: input.idempotencyKey } },
  });
  if (existing) {
    if (existing.checksumSha256 !== checksumSha256) throw new IdempotencyKeyConflictError();
    return existing;
  }

  const { provider, name: providerName } = storage.current();
  const stored = await provider.store(input.tenantId, category, input.fileName, processed.data, processed.contentType);
  const thumbnailStored = processed.thumbnail
    ? await provider.store(input.tenantId, category, `${input.fileName}.thumb.webp`, processed.thumbnail, "image/webp")
    : null;
  const originalStored = processed.original
    ? await provider.store(input.tenantId, category, `${input.fileName}.original`, processed.original, input.contentType)
    : null;

  // 8E-001: every MediaAsset that reaches READY must get a non-null
  // scheduledDeletionAt — computed here (not left to a later job) so it can
  // never be forgotten for the direct-upload path.
  const capturedAt = new Date();
  const retentionPolicy = await getEffectiveRetentionPolicy(input.tenantId, category);
  const scheduledDeletionAt = computeScheduledDeletionAt(capturedAt, retentionPolicy.retentionDays);

  try {
    const created = await prisma.mediaAsset.create({
      data: {
        tenantId: input.tenantId,
        ownerType: input.ownerType,
        ownerId: input.ownerId,
        capturedByUserId: input.actorUserId ?? null,
        capturedAt,
        fileName: input.fileName,
        contentType: processed.contentType,
        fileSizeBytes: processed.data.byteLength,
        storageKey: stored.storageKey,
        checksumSha256: stored.checksumSha256,
        idempotencyKey: input.idempotencyKey,
        category,
        uploadStatus: "READY",
        scheduledDeletionAt,
        storageProvider: providerName,
        thumbnailStorageKey: thumbnailStored?.storageKey ?? null,
        originalStorageKey: originalStored?.storageKey ?? null,
        compressionProfile: processed.compressionProfile,
        captureMetadata: (input.captureMetadata ?? undefined) as Prisma.InputJsonValue | undefined,
      },
    });

    await recordAudit({
      tenantId: input.tenantId,
      userId: input.actorUserId,
      action: "mediaAsset.uploaded",
      entityType: "MediaAsset",
      entityId: created.id,
      afterValue: {
        ownerType: input.ownerType,
        ownerId: input.ownerId,
        category,
        contentType: processed.contentType,
        fileSizeBytes: processed.data.byteLength,
        checksumSha256,
        compressionProfile: processed.compressionProfile,
      },
    });

    return created;
  } catch (err) {
    // Two concurrent requests racing the same idempotency key (e.g. a
    // double-tap over a flaky gate connection) — the loser's create()
    // P2002s; return the winner's row instead of erroring, same
    // server-side-enforcement spirit as DuplicateVehicleIdentifierError in
    // vehicle-repository.ts.
    if (isUniqueConstraintViolation(err, "idempotencyKey")) {
      const race = await prisma.mediaAsset.findUnique({
        where: { tenantId_idempotencyKey: { tenantId: input.tenantId, idempotencyKey: input.idempotencyKey } },
      });
      if (race) {
        // The winner's row references its own objects; the ones this request just wrote are unreferenced.
        const orphanKeys = [stored.storageKey, thumbnailStored?.storageKey, originalStored?.storageKey].filter((key): key is string => Boolean(key));
        await Promise.allSettled(orphanKeys.map((key) => provider.delete(key)));
        if (race.checksumSha256 !== checksumSha256) throw new IdempotencyKeyConflictError();
        return race;
      }
    }
    throw err;
  }
}

// --- Phase 8B: presigned direct-to-storage upload ---------------------------

export interface InitiatePresignedUploadInput {
  tenantId: string;
  actorUserId: string;
  ownerType: MediaAssetOwnerType;
  ownerId: string;
  fileName: string;
  contentType: string;
  idempotencyKey: string;
  category?: MediaCategory;
  captureMetadata?: Record<string, unknown> | null;
}

export interface InitiatePresignedUploadResult {
  mediaAsset: Awaited<ReturnType<typeof prisma.mediaAsset.create>>;
  uploadUrl: string;
  method: "PUT" | "POST";
  headers: Record<string, string>;
  expiresAt: Date;
}

/**
 * Reserves a storage key and mints a presigned upload URL (Phase 8B) —
 * nothing is validated about file size/type here because the bytes haven't
 * arrived yet; that happens in `confirmPresignedUpload()`, after the object
 * actually exists. The MediaAsset row is created immediately in `PENDING`
 * status so a client that never completes the upload leaves a discoverable,
 * cleanable trace (`cleanupFailedUploads()`) rather than a silent orphaned
 * storage key with no record at all.
 */
export async function initiatePresignedUpload(
  input: InitiatePresignedUploadInput,
  storage: StorageProviderResolver = defaultStorage,
): Promise<InitiatePresignedUploadResult> {
  await assertUploadRateLimitNotExceeded(input.tenantId, input.actorUserId, new Date());
  await assertOwnerExistsInTenant(input.tenantId, input.ownerType, input.ownerId);

  const existing = await prisma.mediaAsset.findUnique({
    where: { tenantId_idempotencyKey: { tenantId: input.tenantId, idempotencyKey: input.idempotencyKey } },
  });
  if (existing) {
    // A retry of an already-initiated upload never hands out a link: before confirmation the
    // object is unverified client input, and once READY reads go through mintSignedUrlForMediaAsset.
    return {
      mediaAsset: existing,
      uploadUrl: "",
      method: "PUT",
      headers: {},
      expiresAt: new Date(),
    };
  }

  const category = input.category ?? "OTHER_DOCUMENT";
  const { provider, name: providerName } = storage.current();
  const presigned = await provider.createPresignedUpload(input.tenantId, category, input.fileName, input.contentType, PRESIGNED_UPLOAD_EXPIRY_SECONDS);

  const mediaAsset = await prisma.mediaAsset.create({
    data: {
      tenantId: input.tenantId,
      ownerType: input.ownerType,
      ownerId: input.ownerId,
      capturedByUserId: input.actorUserId,
      fileName: input.fileName,
      contentType: input.contentType,
      fileSizeBytes: 0,
      storageKey: presigned.storageKey,
      // Not yet known — filled in by confirmPresignedUpload() once the
      // object actually exists and its final bytes can be checksummed.
      checksumSha256: "",
      idempotencyKey: input.idempotencyKey,
      category,
      uploadStatus: "PENDING",
      storageProvider: providerName,
      captureMetadata: (input.captureMetadata ?? undefined) as Prisma.InputJsonValue | undefined,
    },
  });

  await recordAudit({
    tenantId: input.tenantId,
    userId: input.actorUserId,
    action: "mediaAsset.uploadInitiated",
    entityType: "MediaAsset",
    entityId: mediaAsset.id,
    afterValue: { ownerType: input.ownerType, ownerId: input.ownerId, category },
  });

  return { mediaAsset, uploadUrl: presigned.uploadUrl, method: presigned.method, headers: presigned.headers, expiresAt: new Date(presigned.expiresAt * 1000) };
}

/**
 * Confirms a presigned upload actually completed (Phase 8B): verifies the
 * object exists (never trusts the client's own claim), reads it back to run
 * the same compression pipeline `uploadMediaAsset()` uses, re-stores the
 * *final* (post-compression) bytes under a fresh key, and updates the
 * MediaAsset row from PENDING to READY — or FAILED if the object never
 * arrived or processing fails, both audit-logged and typed so the calling
 * route never falls through to a generic 500.
 */
export async function confirmPresignedUpload(
  tenantId: string,
  actorUserId: string,
  mediaAssetId: string,
  storage: StorageProviderResolver = defaultStorage,
) {
  const asset = await prisma.mediaAsset.findFirst({ where: tenantWhere(tenantId, { id: mediaAssetId }) });
  if (!asset || asset.uploadStatus !== "PENDING") throw new PendingUploadNotFoundError();

  // The object, its re-stored final bytes and its thumbnail all live on the provider recorded when
  // the upload was initiated, even if STORAGE_PROVIDER has changed since (F2).
  assertStorageKeyInTenant(tenantId, asset.storageKey);
  const provider = storage.forRecorded(asset.storageProvider);
  const confirmation = await provider.confirmUpload(asset.storageKey);
  if (!confirmation.exists) {
    await prisma.mediaAsset.update({ where: { id: asset.id }, data: { uploadStatus: "FAILED" } });
    await recordAudit({ tenantId, userId: actorUserId, action: "mediaAsset.uploadFailed", entityType: "MediaAsset", entityId: asset.id, reason: "object never arrived at the reserved storage key" });
    throw new UploadNeverCompletedError();
  }

  await prisma.mediaAsset.update({ where: { id: asset.id }, data: { uploadStatus: "PROCESSING" } });

  try {
    // Bound memory BEFORE reading: the read below loads the whole object. The size comes from the
    // provider's own metadata, never from the client, and the declared content type is signed into
    // S3/R2 presigned uploads.
    const declaredKind = classifyContentType(asset.contentType);
    if (!declaredKind) throw new InvalidFileTypeError(asset.contentType);
    if (confirmation.fileSizeBytes === null) throw new MediaProcessingError("the stored object's size could not be verified");
    const declaredMaxBytes = maxBytesForKind(declaredKind);
    if (confirmation.fileSizeBytes > declaredMaxBytes) throw new FileTooLargeError(declaredKind, confirmation.fileSizeBytes, declaredMaxBytes);

    const uploaded = await provider.read(asset.storageKey);
    if (!uploaded) throw new UploadNeverCompletedError();

    if (uploaded.data.byteLength === 0) throw new EmptyFileError();
    const kind = classifyContentType(uploaded.contentType) ?? classifyContentType(asset.contentType);
    if (!kind) throw new InvalidFileTypeError(uploaded.contentType || asset.contentType);
    validateUploadIdentity(asset.fileName, uploaded.contentType || asset.contentType, uploaded.data);
    const maxBytes = maxBytesForKind(kind);
    if (uploaded.data.byteLength > maxBytes) throw new FileTooLargeError(kind, uploaded.data.byteLength, maxBytes);

    const processed = await runCompressionPipeline(kind, asset.category, uploaded.data, uploaded.contentType);
    const checksumSha256 = crypto.createHash("sha256").update(processed.data).digest("hex");

    // The uploaded object is the "original"; if the final bytes differ
    // (compression actually changed something), store the compressed
    // version under a new key and either keep or discard the original per
    // category policy — never mutate the object already at asset.storageKey
    // in place (ARCHITECTURE.md "do not silently alter previously uploaded
    // evidence").
    const bytesChanged = processed.data.length !== uploaded.data.length || processed.contentType !== uploaded.contentType;
    let finalStorageKey = asset.storageKey;
    let originalStorageKey: string | null = null;
    if (bytesChanged) {
      const final = await provider.store(tenantId, asset.category, asset.fileName, processed.data, processed.contentType);
      finalStorageKey = final.storageKey;
      const rule = MEDIA_CATEGORY_RULES[asset.category];
      if (rule.preserveOriginalByDefault) {
        originalStorageKey = asset.storageKey;
      } else {
        await provider.delete(asset.storageKey).catch(() => {});
      }
    }

    const thumbnailStored = processed.thumbnail
      ? await provider.store(tenantId, asset.category, `${asset.fileName}.thumb.webp`, processed.thumbnail, "image/webp")
      : null;

    // 8E-001: this is the READY transition for the presigned-upload path —
    // must also get a non-null scheduledDeletionAt, computed from this
    // asset's own capturedAt (set at initiation time), same as the direct
    // upload path in uploadMediaAsset().
    const retentionPolicy = await getEffectiveRetentionPolicy(tenantId, asset.category);
    const scheduledDeletionAt = computeScheduledDeletionAt(asset.capturedAt, retentionPolicy.retentionDays);

    const updated = await prisma.mediaAsset.update({
      where: { id: asset.id },
      data: {
        storageKey: finalStorageKey,
        checksumSha256,
        fileSizeBytes: processed.data.byteLength,
        contentType: processed.contentType,
        compressionProfile: processed.compressionProfile,
        thumbnailStorageKey: thumbnailStored?.storageKey ?? null,
        originalStorageKey,
        uploadStatus: "READY",
        scheduledDeletionAt,
      },
    });

    await recordAudit({
      tenantId,
      userId: actorUserId,
      action: "mediaAsset.uploadConfirmed",
      entityType: "MediaAsset",
      entityId: asset.id,
      afterValue: { fileSizeBytes: processed.data.byteLength, checksumSha256, compressionProfile: processed.compressionProfile },
    });

    return updated;
  } catch (err) {
    await prisma.mediaAsset.update({ where: { id: asset.id }, data: { uploadStatus: "FAILED" } });
    await recordAudit({ tenantId, userId: actorUserId, action: "mediaAsset.uploadFailed", entityType: "MediaAsset", entityId: asset.id, reason: err instanceof Error ? err.message : "unknown error" });
    throw err;
  }
}

/**
 * Deletes any PENDING/FAILED MediaAsset row older than `olderThanMs` — a
 * presigned upload that was never confirmed, or one that failed processing
 * (Phase 8B "failed-upload cleanup"). Best-effort deletes the underlying
 * storage object too (ignoring "not found" — a PENDING row's object may
 * never have existed at all). A never-completed upload has no evidentiary
 * value to keep as a tombstone, so the row itself is removed, not just
 * marked — audit-logged before deletion so the cleanup itself is
 * traceable.
 */
export async function cleanupFailedUploads(
  tenantId?: string,
  olderThanMs: number = FAILED_UPLOAD_CLEANUP_AGE_MS,
  storage: StorageProviderResolver = defaultStorage,
): Promise<{ cleanedCount: number; retainedCount: number }> {
  const cutoff = new Date(Date.now() - olderThanMs);
  const stale = await prisma.mediaAsset.findMany({
    where: {
      ...(tenantId ? { tenantId } : {}),
      uploadStatus: { in: ["PENDING", "FAILED"] },
      createdAt: { lt: cutoff },
    },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    take: FAILED_UPLOAD_CLEANUP_BATCH_SIZE,
  });

  let cleanedCount = 0;
  let retainedCount = 0;
  for (const asset of stale) {
    const keys = objectKeysOf(asset);
    // A key outside the row's tenant is never sent to any provider. The row itself is only a failed
    // upload record, so it is still removed, and the skip is recorded.
    const keysInTenant = keys.every((key) => isStorageKeyInTenant(asset.tenantId, key));
    if (keysInTenant) {
      let provider;
      try {
        provider = storage.forRecorded(asset.storageProvider);
      } catch {
        // Unknown or unavailable provider: keep the row so the object stays findable by an operator.
        retainedCount += 1;
        continue;
      }
      const results = await Promise.allSettled(keys.map((key) => provider.delete(key)));
      if (results.some((result) => result.status === "rejected")) {
        // Deletes are idempotent for missing objects, so this is a real failure. Keep the row and
        // retry on the next run rather than orphaning an object with no record pointing at it.
        retainedCount += 1;
        continue;
      }
    }
    await recordAudit({
      tenantId: asset.tenantId,
      userId: asset.capturedByUserId,
      action: "mediaAsset.failedUploadCleaned",
      entityType: "MediaAsset",
      entityId: asset.id,
      beforeValue: { uploadStatus: asset.uploadStatus, createdAt: asset.createdAt, storageProvider: asset.storageProvider },
      afterValue: keysInTenant ? undefined : { objectDeleteSkipped: "storage key outside the record's tenant" },
    });
    await prisma.mediaAsset.delete({ where: { id: asset.id } });
    cleanedCount += 1;
  }

  return { cleanedCount, retainedCount };
}

// --- Phase 8B: storage usage accounting -------------------------------------

export interface StorageUsageByCategory {
  category: MediaCategory;
  totalBytes: number;
  assetCount: number;
}

export interface StorageUsageSummary {
  totalBytes: number;
  byCategory: StorageUsageByCategory[];
  failedUploadCount: number;
  pendingUploadCount: number;
}

/**
 * Real DB aggregate queries only (same "no static/mock values" discipline as
 * security-dashboard-repository.ts/support-access-repository.ts). Only
 * `READY` assets count toward billable storage — a PENDING upload's actual
 * bytes-on-disk aren't reliably known without an extra provider call per
 * asset, and a FAILED one is cleanup-eligible, not billable.
 */
export async function getStorageUsageForTenant(tenantId: string): Promise<StorageUsageSummary> {
  const [byCategory, failedUploadCount, pendingUploadCount] = await Promise.all([
    prisma.mediaAsset.groupBy({
      by: ["category"],
      where: { tenantId, uploadStatus: "READY" },
      _sum: { fileSizeBytes: true },
      _count: { _all: true },
    }),
    prisma.mediaAsset.count({ where: { tenantId, uploadStatus: "FAILED" } }),
    prisma.mediaAsset.count({ where: { tenantId, uploadStatus: "PENDING" } }),
  ]);

  const categories: StorageUsageByCategory[] = byCategory.map((row) => ({
    category: row.category,
    totalBytes: row._sum.fileSizeBytes ?? 0,
    assetCount: row._count._all,
  }));

  return {
    totalBytes: categories.reduce((sum, c) => sum + c.totalBytes, 0),
    byCategory: categories,
    failedUploadCount,
    pendingUploadCount,
  };
}

export async function getMediaAssetInTenant(tenantId: string, mediaAssetId: string) {
  return prisma.mediaAsset.findFirst({ where: tenantWhere(tenantId, { id: mediaAssetId }) });
}

const REPLACEABLE_OWNER_TYPES = new Set<MediaAssetOwnerType>(["DRIVER_PORTRAIT", "VEHICLE_IMAGE", "STAFF_PROFILE", "COMPLIANCE_DOCUMENT"]);

export async function deleteReplaceableMediaAsset(
  tenantId: string,
  actorUserId: string,
  mediaAssetId: string,
  reason: string,
  storage: StorageProviderResolver = defaultStorage,
) {
  const asset = await prisma.mediaAsset.findFirst({ where: tenantWhere(tenantId, { id: mediaAssetId }) });
  if (!asset) return null;
  if (!REPLACEABLE_OWNER_TYPES.has(asset.ownerType)) throw new MediaDeletionBlockedError("This evidence type must use the formal retention deletion workflow.");
  if (asset.legalHold || asset.investigationHold) throw new MediaDeletionBlockedError("This file is protected by a legal or investigation hold.");
  // Resolve and validate before any state change, so an unknown provider or a foreign key fails
  // closed with the record untouched (F2).
  const keys = objectKeysOf(asset);
  keys.forEach((key) => assertStorageKeyInTenant(tenantId, key));
  const provider = storage.forRecorded(asset.storageProvider);
  if (asset.binaryDeletedAt) {
    await Promise.all(keys.map((key) => provider.delete(key)));
    return asset;
  }

  await prisma.$transaction(async (tx) => {
    if (asset.ownerType === "DRIVER_PORTRAIT") await tx.driver.updateMany({ where: { tenantId, portraitMediaAssetId: asset.id }, data: { portraitMediaAssetId: null } });
    if (asset.ownerType === "VEHICLE_IMAGE") await tx.vehicle.updateMany({ where: { tenantId, imageMediaAssetId: asset.id }, data: { imageMediaAssetId: null } });
    if (asset.ownerType === "STAFF_PROFILE") await tx.user.updateMany({ where: { tenantId, profileMediaAssetId: asset.id }, data: { profileMediaAssetId: null } });
    if (asset.ownerType === "COMPLIANCE_DOCUMENT") await tx.complianceDocument.updateMany({ where: { tenantId, attachmentMediaAssetId: asset.id }, data: { attachmentMediaAssetId: null } });
    await tx.mediaAsset.update({ where: { id: asset.id }, data: { binaryDeletedAt: new Date(), retentionStatus: "DELETED" } });
    await recordAudit({ tenantId, userId: actorUserId, action: "mediaAsset.replaceableBinaryDeleted", entityType: "MediaAsset", entityId: asset.id, reason, beforeValue: { ownerType: asset.ownerType, ownerId: asset.ownerId }, afterValue: { binaryDeleted: true, structuredRecordPreserved: true } }, tx);
  });
  await Promise.all(keys.map((key) => provider.delete(key)));
  return prisma.mediaAsset.findUnique({ where: { id: asset.id } });
}

/**
 * Lists every MediaAsset recorded against one polymorphic (ownerType,
 * ownerId) pair — e.g. every delivery-note document uploaded against a
 * movement (DISPATCH-003). Never returns a usable URL itself; callers still
 * go through `mintSignedUrlForMediaAsset()` per asset (EVID-002).
 */
export async function listMediaAssetsForOwner(tenantId: string, ownerType: MediaAssetOwnerType, ownerId: string) {
  return prisma.mediaAsset.findMany({
    where: tenantWhere(tenantId, { ownerType, ownerId }),
    orderBy: { capturedAt: "desc" },
  });
}

export interface MintSignedUrlResult {
  url: string;
  expiresAt: Date;
}

/**
 * Mints a short-lived signed read URL for a MediaAsset (EVID-002). The
 * caller (the route) must already have checked mediaAsset:VIEW; this
 * function re-verifies tenant ownership itself via tenantWhere() — defense
 * in depth, same principle as every other repository function in this
 * codebase, not just a route-level check. Records one audit entry at mint
 * time — see DECISIONS.md for why "mint time", not "every raw byte fetch",
 * is the chosen granularity for SECURITY_AND_POPIA.md's audit-on-read
 * requirement.
 */
export async function mintSignedUrlForMediaAsset(
  tenantId: string,
  actorUserId: string,
  mediaAssetId: string,
  expiresInSeconds: number = SIGNED_URL_DEFAULT_EXPIRY_SECONDS,
  storage: StorageProviderResolver = defaultStorage,
): Promise<MintSignedUrlResult | null> {
  const asset = await prisma.mediaAsset.findFirst({ where: tenantWhere(tenantId, { id: mediaAssetId, binaryDeletedAt: null }) });
  if (!asset) return null;

  assertStorageKeyInTenant(tenantId, asset.storageKey);
  const url = await storage.forRecorded(asset.storageProvider).getSignedReadUrl(asset.storageKey, expiresInSeconds);

  await recordAudit({
    tenantId,
    userId: actorUserId,
    action: "mediaAsset.readAccessGranted",
    entityType: "MediaAsset",
    entityId: asset.id,
    reason: `Signed URL minted, expires in ${expiresInSeconds}s`,
  });

  return { url, expiresAt: new Date(Date.now() + expiresInSeconds * 1000) };
}

export interface ServeRawMediaInput {
  storageKey: string;
  expiresAt: number;
  signature: string;
  requestingTenantId: string;
}

/**
 * Verifies a signed raw-media request end to end (EVID-002 / TESTING.md
 * "media cannot be accessed using a public permanent URL"): signature +
 * expiry first (cheap, DB-free), then confirms the resource actually belongs
 * to the requesting session's tenant (defense in depth beyond the signature
 * alone — a signature can only ever have been minted for the tenant that
 * held mediaAsset:VIEW at mint time, but this closes the loop even if that
 * ever changed). Only on success does it read the bytes from disk.
 */
export async function serveRawMediaAsset(input: ServeRawMediaInput, storage: StorageProviderResolver = defaultStorage) {
  const verification = verifyResourceAccess(input.storageKey, input.expiresAt, input.signature, "read");
  if (!verification.valid) throw new InvalidOrExpiredSignedUrlError(verification.reason);

  const asset = await prisma.mediaAsset.findUnique({ where: { storageKey: input.storageKey } });
  if (!asset || asset.binaryDeletedAt) throw new MediaAssetNotFoundForStorageKeyError();
  if (asset.tenantId !== input.requestingTenantId) {
    // Deliberately the same error/shape as an invalid signature — this
    // endpoint must not reveal "the key was valid but you're the wrong
    // tenant" as a distinguishable response.
    throw new InvalidOrExpiredSignedUrlError("invalid_signature");
  }

  // This route verifies signatures minted by the LOCAL provider only. A valid-looking signature for
  // an object recorded on r2/s3 cannot have come from this deployment's own link minting, so it is
  // answered exactly like a bad signature (F2).
  if (asset.storageProvider !== "local" || !isStorageKeyInTenant(asset.tenantId, input.storageKey)) {
    throw new InvalidOrExpiredSignedUrlError("invalid_signature");
  }
  const file = await storage.forRecorded(asset.storageProvider).read(input.storageKey);
  if (!file) throw new MediaAssetNotFoundForStorageKeyError();

  return { file, asset };
}
