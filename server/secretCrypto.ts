/**
 * Symmetric encryption for tenant-supplied secrets (API keys) at rest.
 *
 * Why this exists: with per-tenant tokenization, users paste their own Groq and
 * OpenRouter keys into Settings and we persist them in `app_settings`. A key in
 * plaintext in a shared table is a liability that grows with every new tenant —
 * a single read of that table would leak every customer's provider credentials.
 * Encrypting on write means a database dump alone is not enough to use the keys.
 *
 * Design notes:
 * - AES-256-CBC with a random 16-byte IV per value. The IV is stored alongside
 *   the ciphertext (`<iv-hex>:<ciphertext-hex>`) because CBC needs it to decrypt
 *   and it is not secret — only unpredictable, which `randomBytes` guarantees.
 * - The key is derived with scrypt from `ENCRYPTION_KEY`, falling back to
 *   `JWT_SECRET`, so existing deployments get encryption without a new secret.
 *   scrypt (not a raw hash) so a weak/short env value is still expensive to
 *   brute-force.
 * - `decryptSecret` returns its input unchanged when the value does not look
 *   encrypted. Keys saved before this module existed are plaintext, and a
 *   migration that fails closed would silently break every tenant's AI calls.
 *   Reading legacy plaintext and re-encrypting on next save is the safer path.
 */
import crypto from "crypto";

const IV_LENGTH = 16;
const ALGORITHM = "aes-256-cbc";

/** Hex-encoded IV, a colon, then hex-encoded ciphertext. */
const ENCRYPTED_SHAPE = /^[0-9a-f]{32}:[0-9a-f]+$/i;

function encryptionSecret(): string {
  return (
    process.env.ENCRYPTION_KEY ||
    process.env.JWT_SECRET ||
    // Last resort so local dev without secrets still round-trips. Never used in
    // a deployed environment, where JWT_SECRET is always injected.
    "leadline-local-dev-encryption-fallback"
  );
}

function derivedKey(): Buffer {
  return crypto.scryptSync(encryptionSecret(), "leadline-secret-salt", 32);
}

/** True when `value` was produced by `encryptSecret`. */
export function isEncrypted(value: string): boolean {
  return ENCRYPTED_SHAPE.test(value);
}

/**
 * Encrypt a secret for storage. Empty input passes through unchanged so callers
 * can clear a key by saving an empty string without special-casing it.
 */
export function encryptSecret(plaintext: string): string {
  if (!plaintext) return plaintext;
  const iv = crypto.randomBytes(IV_LENGTH);
  const cipher = crypto.createCipheriv(ALGORITHM, derivedKey(), iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  return `${iv.toString("hex")}:${encrypted.toString("hex")}`;
}

/**
 * Decrypt a stored secret. Values that are not in encrypted form — legacy
 * plaintext rows — are returned as-is rather than throwing, so pre-encryption
 * keys keep working until their next save re-encrypts them.
 */
export function decryptSecret(stored: string): string {
  if (!stored || !isEncrypted(stored)) return stored;
  try {
    const [ivHex, payloadHex] = stored.split(":");
    const decipher = crypto.createDecipheriv(ALGORITHM, derivedKey(), Buffer.from(ivHex, "hex"));
    const decrypted = Buffer.concat([
      decipher.update(Buffer.from(payloadHex, "hex")),
      decipher.final(),
    ]);
    return decrypted.toString("utf8");
  } catch {
    // Wrong ENCRYPTION_KEY, or a corrupted row. Returning "" (rather than the
    // ciphertext) keeps a garbage value from being sent to a provider as a
    // bearer token, which would look like an auth failure instead of a config
    // problem.
    return "";
  }
}

/**
 * Last-4 preview for the Settings UI, e.g. `••••••••avnz`. The UI must never
 * receive a full stored key back — only enough to confirm which key is saved.
 */
export function maskSecret(plaintext: string): string {
  if (!plaintext) return "";
  const tail = plaintext.slice(-4);
  return `${"•".repeat(8)}${tail}`;
}
