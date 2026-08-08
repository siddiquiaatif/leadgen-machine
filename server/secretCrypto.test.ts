/**
 * Tests for at-rest encryption of tenant-supplied provider keys.
 *
 * The two behaviours that matter most for correctness are covered explicitly:
 * a round-trip must be lossless (otherwise every saved key silently breaks), and
 * legacy plaintext rows must survive decryption untouched (otherwise turning
 * encryption on would break every tenant who saved a key before it existed).
 */
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { encryptSecret, decryptSecret, isEncrypted, maskSecret } from "./secretCrypto";

describe("secretCrypto", () => {
  const originalKey = process.env.ENCRYPTION_KEY;

  beforeEach(() => {
    process.env.ENCRYPTION_KEY = "test-encryption-key-for-vitest";
  });

  afterEach(() => {
    if (originalKey !== undefined) process.env.ENCRYPTION_KEY = originalKey;
    else delete process.env.ENCRYPTION_KEY;
  });

  it("round-trips a provider key without loss", () => {
    const plain = "gsk_live_abcdefghijklmnopqrstuvwxyz0123456789";
    const stored = encryptSecret(plain);
    expect(stored).not.toContain(plain);
    expect(decryptSecret(stored)).toBe(plain);
  });

  it("produces a different ciphertext each time for the same input", () => {
    // A fresh random IV per write means two tenants who happen to paste the same
    // key do not produce identical rows, which would leak that fact.
    const plain = "sk-or-v1-same-key-both-times";
    expect(encryptSecret(plain)).not.toBe(encryptSecret(plain));
  });

  it("recognises its own output as encrypted", () => {
    expect(isEncrypted(encryptSecret("gsk_abc"))).toBe(true);
  });

  it("does not mistake a plaintext key for encrypted", () => {
    expect(isEncrypted("gsk_plain_text_key")).toBe(false);
    expect(isEncrypted("")).toBe(false);
  });

  it("returns legacy plaintext rows unchanged", () => {
    // Pre-encryption rows must keep working rather than failing closed.
    expect(decryptSecret("gsk_legacy_plaintext")).toBe("gsk_legacy_plaintext");
  });

  it("passes an empty value through both directions", () => {
    expect(encryptSecret("")).toBe("");
    expect(decryptSecret("")).toBe("");
  });

  it("returns empty string when the stored value cannot be decrypted", () => {
    // Right shape, wrong bytes: must not hand garbage to a provider as a token.
    const corrupted = `${"a".repeat(32)}:${"b".repeat(32)}`;
    expect(decryptSecret(corrupted)).toBe("");
  });

  it("cannot decrypt a value written under a different encryption key", () => {
    const stored = encryptSecret("gsk_written_under_key_one");
    process.env.ENCRYPTION_KEY = "a-completely-different-key";
    expect(decryptSecret(stored)).toBe("");
  });

  it("masks a key down to the last four characters", () => {
    expect(maskSecret("gsk_secret_tail_avnz")).toBe("••••••••avnz");
    expect(maskSecret("")).toBe("");
  });
});
