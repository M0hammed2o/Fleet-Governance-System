import { LocalFilesystemStorageProvider } from "@/lib/storage/local-filesystem-provider";
import { R2CompatibleStorageProvider } from "@/lib/storage/r2-compatible-provider";
import { S3StorageProvider } from "@/lib/storage/s3-provider";
import type { ObjectStorageProvider } from "@/lib/storage/provider";

/**
 * Storage provider resolution (F2). An evidence row records which provider holds its object
 * (`MediaAsset.storageProvider`). New objects go to the configured provider (`STORAGE_PROVIDER`);
 * every operation on an EXISTING object must go to the provider recorded on its row. Otherwise
 * changing `STORAGE_PROVIDER` (e.g. r2 → s3) would silently point reads, signed links and deletes
 * at a bucket that does not hold the object.
 *
 * Fail-closed rules:
 *   - an unknown recorded provider name is refused, never mapped to a default;
 *   - `local` is refused in production, for new AND existing objects (ephemeral disk is never
 *     durable evidence storage);
 *   - an object key must sit under its row's tenant prefix before any provider is called
 *     (`assertStorageKeyInTenant`), so a tampered or corrupted row cannot aim a read or delete at
 *     another tenant's object.
 * Recorded names are never rewritten here.
 */

export const STORAGE_PROVIDER_NAMES = ["local", "r2", "s3"] as const;
export type StorageProviderName = (typeof STORAGE_PROVIDER_NAMES)[number];

export function isStorageProviderName(value: unknown): value is StorageProviderName {
  return typeof value === "string" && (STORAGE_PROVIDER_NAMES as readonly string[]).includes(value);
}

export class UnknownStorageProviderError extends Error {
  constructor() {
    // The offending value is deliberately not echoed: it comes from a database row or environment.
    super("The evidence record names a storage provider this deployment does not support.");
    this.name = "UnknownStorageProviderError";
  }
}

export class StorageProviderUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "StorageProviderUnavailableError";
  }
}

export class StorageKeyTenantMismatchError extends Error {
  constructor() {
    super("The stored object key does not belong to the evidence record's tenant.");
    this.name = "StorageKeyTenantMismatchError";
  }
}

export interface StorageProviderResolver {
  /** Where NEW objects are written, and the name to record on their row. */
  current(): { provider: ObjectStorageProvider; name: StorageProviderName };
  /** The provider that holds an EXISTING object, from the name recorded on its row. */
  forRecorded(recordedName: string | null | undefined): ObjectStorageProvider;
}

export interface StorageProviderResolverOptions {
  /** Defaults to `process.env.STORAGE_PROVIDER` (empty or unset = local). */
  configured?: string;
  production?: boolean;
  /** Test seam: replace how a named provider is constructed. */
  factories?: Partial<Record<StorageProviderName, () => ObjectStorageProvider>>;
}

const DEFAULT_FACTORIES: Record<StorageProviderName, () => ObjectStorageProvider> = {
  local: () => new LocalFilesystemStorageProvider(),
  r2: () => new R2CompatibleStorageProvider(),
  s3: () => new S3StorageProvider(),
};

export function createStorageProviderResolver(options: StorageProviderResolverOptions = {}): StorageProviderResolver {
  const production = options.production ?? false;
  const configuredRaw = options.configured ?? process.env.STORAGE_PROVIDER ?? "";
  const configured = configuredRaw === "" ? "local" : configuredRaw;
  if (!isStorageProviderName(configured)) throw new UnknownStorageProviderError();
  if (production && configured === "local") {
    throw new StorageProviderUnavailableError("Production evidence storage is fail-closed until a durable object-storage provider is configured.");
  }

  const factories = { ...DEFAULT_FACTORIES, ...options.factories };
  const instances = new Map<StorageProviderName, ObjectStorageProvider>();
  // Lazy: an r2 or s3 client is only built once an object recorded there is actually touched.
  const instance = (name: StorageProviderName) => {
    let provider = instances.get(name);
    if (!provider) {
      provider = factories[name]();
      instances.set(name, provider);
    }
    return provider;
  };

  return {
    current: () => ({ provider: instance(configured), name: configured }),
    forRecorded(recordedName) {
      if (!isStorageProviderName(recordedName)) throw new UnknownStorageProviderError();
      if (production && recordedName === "local") {
        throw new StorageProviderUnavailableError("This evidence is recorded on local disk, which production never reads.");
      }
      return instance(recordedName);
    },
  };
}

/**
 * Every provider writes keys under the tenant: `<tenantId>/...` (local, R2, legacy) or
 * `tenants/<tenantId>/...` (S3 hardened keys).
 */
export function assertStorageKeyInTenant(tenantId: string, storageKey: string): void {
  if (!tenantId || !storageKey || storageKey.includes("..") || storageKey.startsWith("/") || storageKey.includes("\\")) {
    throw new StorageKeyTenantMismatchError();
  }
  const segments = storageKey.split("/");
  const owner = segments[0] === "tenants" ? segments[1] : segments[0];
  const minimumSegments = segments[0] === "tenants" ? 3 : 2;
  if (owner === tenantId && segments.length >= minimumSegments && segments.every((segment) => segment.length > 0)) return;
  throw new StorageKeyTenantMismatchError();
}

export function isStorageKeyInTenant(tenantId: string, storageKey: string): boolean {
  try {
    assertStorageKeyInTenant(tenantId, storageKey);
    return true;
  } catch {
    return false;
  }
}

/** All object keys held by one evidence row: the primary object plus any thumbnail and preserved original. */
export function objectKeysOf(asset: { storageKey: string; thumbnailStorageKey: string | null; originalStorageKey: string | null }): string[] {
  return [asset.storageKey, asset.thumbnailStorageKey, asset.originalStorageKey].filter((key): key is string => Boolean(key));
}
