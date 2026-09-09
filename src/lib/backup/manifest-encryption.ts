import "server-only";
import crypto from "node:crypto";

/**
 * Encrypts a backup manifest payload before transfer to a customer-owned
 * destination (Phase 9). Same AES-256-GCM / env-provided-key / keyId
 * pattern as lib/facial-verification/template-encryption.ts, deliberately
 * using its own dedicated key — a backup-transfer key compromise must
 * never also expose biometric templates, and vice versa.
 */

export class BackupEncryptionKeyNotConfiguredError extends Error {
  constructor() {
    super("BACKUP_MANIFEST_ENCRYPTION_KEY is not configured — backup transfers cannot be encrypted until it is set.");
    this.name = "BackupEncryptionKeyNotConfiguredError";
  }
}

export const ACTIVE_BACKUP_KEY_ID = "env-v1";
export const BACKUP_ENCRYPTION_ALGORITHM = "aes-256-gcm";

function loadKey(): Buffer {
  const raw = process.env.BACKUP_MANIFEST_ENCRYPTION_KEY;
  if (!raw) throw new BackupEncryptionKeyNotConfiguredError();
  const key = Buffer.from(raw, "base64");
  if (key.length !== 32) {
    throw new Error("BACKUP_MANIFEST_ENCRYPTION_KEY must decode (base64) to exactly 32 bytes for AES-256-GCM.");
  }
  return key;
}

export interface EncryptedManifest {
  ciphertext: Buffer;
  iv: Buffer;
  authTag: Buffer;
  keyId: string;
  algorithm: string;
}

export function encryptManifest(manifestJson: string): EncryptedManifest {
  const key = loadKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv(BACKUP_ENCRYPTION_ALGORITHM, key, iv);
  const ciphertext = Buffer.concat([cipher.update(Buffer.from(manifestJson, "utf8")), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return { ciphertext, iv, authTag, keyId: ACTIVE_BACKUP_KEY_ID, algorithm: BACKUP_ENCRYPTION_ALGORITHM };
}

export function decryptManifest(encrypted: { ciphertext: Buffer; iv: Buffer; authTag: Buffer; keyId: string }): string {
  if (encrypted.keyId !== ACTIVE_BACKUP_KEY_ID) throw new Error(`No configured key matches encryption key id "${encrypted.keyId}".`);
  const key = loadKey();
  const decipher = crypto.createDecipheriv(BACKUP_ENCRYPTION_ALGORITHM, key, encrypted.iv);
  decipher.setAuthTag(encrypted.authTag);
  return Buffer.concat([decipher.update(encrypted.ciphertext), decipher.final()]).toString("utf8");
}

/** SHA-256 integrity hash over the plaintext manifest — the "integrity hash" requirement, computed regardless of whether encryption is configured. */
export function hashManifest(manifestJson: string): string {
  return crypto.createHash("sha256").update(manifestJson, "utf8").digest("hex");
}

export function isBackupEncryptionConfigured(): boolean {
  return Boolean(process.env.BACKUP_MANIFEST_ENCRYPTION_KEY);
}
