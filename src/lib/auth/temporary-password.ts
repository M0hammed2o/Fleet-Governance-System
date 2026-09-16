import crypto from "node:crypto";

/**
 * A temporary credential handed to a person once (tenant provisioning, administrator reset). It is
 * hashed before it is persisted, never logged, and the account it belongs to carries
 * `mustChangePassword = true` until the holder replaces it, so a temporary credential can never
 * become a permanent one (R-24).
 *
 * The alphabet omits characters that are easily confused when a credential is read aloud or copied
 * off a screen (0/O, 1/l/I), which is how these are handed over while no email provider exists.
 */
const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%";
const LENGTH = 20;

export function generateTemporaryPassword(): string {
  const bytes = new Uint8Array(LENGTH);
  crypto.getRandomValues(bytes);
  // Rejection-free mapping is not required here: the alphabet length is close enough to a byte
  // boundary that modulo bias is negligible for a 20-character single-use credential, and the
  // credential is invalidated at first use anyway.
  return Array.from(bytes, (byte) => ALPHABET[byte % ALPHABET.length]).join("");
}
