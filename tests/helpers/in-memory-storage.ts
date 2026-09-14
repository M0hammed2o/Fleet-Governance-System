import crypto from "node:crypto";
import type { MediaCategory } from "@/generated/prisma/client";
import type {
  ConfirmUploadResult,
  ObjectStorageProvider,
  PresignedUpload,
  ReadFileResult,
  StorageHealthResult,
  StorageProviderCapabilities,
  StoredFile,
} from "@/lib/storage/provider";
import { createStorageProviderResolver, type StorageProviderName, type StorageProviderResolver } from "@/lib/storage/provider-registry";

export interface StorageCall {
  op: "store" | "presign" | "confirm" | "sign" | "read" | "delete";
  key: string;
  expiresInSeconds?: number;
}

/**
 * Test double for any object store: keeps objects in memory and records every call, so a test can
 * prove WHICH provider an operation reached. Keys follow the local/R2 shape
 * (`<tenantId>/<CATEGORY>/<uuid>-<name>`).
 */
export class InMemoryStorageProvider implements ObjectStorageProvider {
  readonly capabilities: StorageProviderCapabilities = {
    privateObjects: true,
    tenantPrefixedKeys: true,
    signedReads: true,
    presignedUploads: true,
    integrityMetadata: true,
    deleteObjects: true,
    archiveTier: false,
    legalHoldApi: false,
    credentialRotation: false,
  };
  readonly objects = new Map<string, { data: Buffer; contentType: string }>();
  readonly calls: StorageCall[] = [];
  failDeletes = false;
  failSigning = false;
  /** Overrides the size confirmUpload reports (undefined = real size; null = unknown). */
  reportedSize: number | null | undefined = undefined;

  constructor(readonly providerId: string) {}

  callsFor(op: StorageCall["op"]): StorageCall[] {
    return this.calls.filter((call) => call.op === op);
  }

  put(key: string, data: Buffer, contentType: string): void {
    this.objects.set(key, { data, contentType });
  }

  async healthCheck(): Promise<StorageHealthResult> {
    return { status: "healthy", detail: "in-memory" };
  }

  private key(tenantId: string, category: MediaCategory, fileName: string): string {
    return `${tenantId}/${category}/${crypto.randomUUID()}-${fileName.replace(/[^a-zA-Z0-9._-]/g, "_").slice(-100)}`;
  }

  async store(tenantId: string, category: MediaCategory, fileName: string, data: Buffer, contentType: string): Promise<StoredFile> {
    const storageKey = this.key(tenantId, category, fileName);
    this.calls.push({ op: "store", key: storageKey });
    this.put(storageKey, data, contentType);
    return { storageKey, checksumSha256: crypto.createHash("sha256").update(data).digest("hex"), fileSizeBytes: data.byteLength };
  }

  async createPresignedUpload(tenantId: string, category: MediaCategory, fileName: string, _contentType: string, expiresInSeconds: number): Promise<PresignedUpload> {
    const storageKey = this.key(tenantId, category, fileName);
    this.calls.push({ op: "presign", key: storageKey, expiresInSeconds });
    return { uploadUrl: `https://${this.providerId}.example.test/upload`, method: "PUT", headers: {}, storageKey, expiresAt: Math.floor(Date.now() / 1000) + expiresInSeconds };
  }

  async confirmUpload(storageKey: string): Promise<ConfirmUploadResult> {
    this.calls.push({ op: "confirm", key: storageKey });
    const object = this.objects.get(storageKey);
    if (!object) return { exists: false, fileSizeBytes: null };
    return { exists: true, fileSizeBytes: this.reportedSize === undefined ? object.data.byteLength : this.reportedSize };
  }

  async getSignedReadUrl(storageKey: string, expiresInSeconds: number): Promise<string> {
    this.calls.push({ op: "sign", key: storageKey, expiresInSeconds });
    if (this.failSigning) throw new Error(`${this.providerId} unavailable`);
    return `https://${this.providerId}.example.test/${encodeURIComponent(storageKey)}?expires-in=${expiresInSeconds}`;
  }

  async read(storageKey: string): Promise<ReadFileResult | null> {
    this.calls.push({ op: "read", key: storageKey });
    const object = this.objects.get(storageKey);
    return object ? { data: object.data, contentType: object.contentType } : null;
  }

  async delete(storageKey: string): Promise<void> {
    this.calls.push({ op: "delete", key: storageKey });
    if (this.failDeletes) throw new Error(`${this.providerId} refused delete`);
    this.objects.delete(storageKey);
  }
}

export function mixedStorage() {
  return {
    local: new InMemoryStorageProvider("local"),
    r2: new InMemoryStorageProvider("r2"),
    s3: new InMemoryStorageProvider("s3"),
  };
}

export function resolverFor(
  providers: Record<StorageProviderName, ObjectStorageProvider>,
  configured: StorageProviderName,
  production = false,
): StorageProviderResolver {
  return createStorageProviderResolver({
    configured,
    production,
    factories: { local: () => providers.local, r2: () => providers.r2, s3: () => providers.s3 },
  });
}
