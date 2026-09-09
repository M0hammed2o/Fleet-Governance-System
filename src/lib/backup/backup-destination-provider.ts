import { logger } from "@/lib/observability/logger";

/**
 * One transfer attempt of an (optionally encrypted) manifest payload to a
 * tenant-owned destination.
 */
export interface BackupTransferPayload {
  tenantId: string;
  destinationType: "SFTP" | "S3_COMPATIBLE";
  hostOrEndpoint: string;
  remotePath: string | null;
  fileName: string;
  data: Buffer;
  manifestSha256: string;
}

export interface BackupTransferResult {
  delivered: boolean;
  /** True only when the destination echoed back a checksum that matched — the "transfer verification" requirement. Never true for a provider that cannot confirm receipt. */
  remoteChecksumVerified: boolean;
  failureReason?: string;
}

/**
 * Provider-neutral boundary (Phase 9), same "interface + NoOp/DevConsole,
 * real vendor deferred" pattern as every other *Provider in this codebase.
 * No SFTP or S3-compatible customer-destination credentials are configured
 * anywhere (INTEGRATIONS.md) — a real `SftpBackupDestinationProvider` or
 * `S3CompatibleBackupDestinationProvider` (the latter could reuse the same
 * AWS SDK client already used by lib/storage/r2-compatible-provider.ts,
 * pointed at the tenant's own bucket/credentials instead of GenBridge's)
 * implements this same interface and is a drop-in swap; nothing else in
 * this codebase needs to change.
 */
export interface BackupDestinationProvider {
  readonly channel: "DEV_CONSOLE" | "NOOP";
  transfer(payload: BackupTransferPayload): Promise<BackupTransferResult>;
}

/** Dev-visible delivery — logs the transfer instead of calling a real SFTP/S3 destination (no vendor selected yet). Always "succeeds" but never claims remote checksum verification, since no destination is truly involved. */
export class DevConsoleBackupDestinationProvider implements BackupDestinationProvider {
  readonly channel = "DEV_CONSOLE" as const;

  async transfer(payload: BackupTransferPayload): Promise<BackupTransferResult> {
    logger.info("backup.synthetic_transfer", {
      summary: `[backup] Tenant ${payload.tenantId} -> ${payload.destinationType} ${payload.hostOrEndpoint}${payload.remotePath ?? ""}/${payload.fileName} (${payload.data.byteLength} bytes, sha256 ${payload.manifestSha256})`,
    });
    return { delivered: true, remoteChecksumVerified: false };
  }
}

/** Silently discards — for environments (e.g. test runs) where even console output is unwanted noise. */
export class NoOpBackupDestinationProvider implements BackupDestinationProvider {
  readonly channel = "NOOP" as const;

  async transfer(payload: BackupTransferPayload): Promise<BackupTransferResult> {
    void payload; // intentionally discarded — see this module's docstring.
    return { delivered: true, remoteChecksumVerified: false };
  }
}
