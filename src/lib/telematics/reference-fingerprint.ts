import crypto from "node:crypto";

/**
 * Shared one-way fingerprint for raw provider references (tracker asset
 * IDs, tracker driver references) — never the value itself. Used anywhere
 * a raw provider-supplied identifier would otherwise be persisted or
 * returned beyond the tenant's provider-mapping-management boundary
 * (telematics:CONFIGURE). Deliberately truncated (16 hex chars) — this is
 * for display/log correlation, not a security-grade digest.
 */
export function fingerprintProviderReference(value: string): string {
  return crypto.createHash("sha256").update(value).digest("hex").slice(0, 16);
}
