/**
 * Per-tenant provider key resolution.
 *
 * The bug this guards against: before `userId` existed on `app_settings`, one
 * user saving a Groq key overwrote it for everyone, so all tenants shared a
 * single quota pool. Resolution must now prefer the caller's own key, fall back
 * to the platform-wide row, and only then to the env var.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

vi.mock("./db", () => ({
  getSetting: vi.fn(),
  getUserSetting: vi.fn(),
}));

import { getGroqKey, GROQ_KEY_SETTING } from "./groqAi";
import { getOpenRouterKey, isOpenRouterConfigured, OPENROUTER_KEY_SETTING } from "./openRouterAi";
import { encryptSecret } from "./secretCrypto";
import * as db from "./db";

const mockGetUserSetting = db.getUserSetting as ReturnType<typeof vi.fn>;

describe("per-tenant provider keys", () => {
  const originalGroq = process.env.GROQ_API_KEY;
  const originalOr = process.env.OPENROUTER_API_KEY;
  const originalEnc = process.env.ENCRYPTION_KEY;

  beforeEach(() => {
    vi.clearAllMocks();
    process.env.ENCRYPTION_KEY = "test-encryption-key-for-vitest";
    delete process.env.GROQ_API_KEY;
    delete process.env.OPENROUTER_API_KEY;
  });

  afterEach(() => {
    if (originalGroq !== undefined) process.env.GROQ_API_KEY = originalGroq;
    else delete process.env.GROQ_API_KEY;
    if (originalOr !== undefined) process.env.OPENROUTER_API_KEY = originalOr;
    else delete process.env.OPENROUTER_API_KEY;
    if (originalEnc !== undefined) process.env.ENCRYPTION_KEY = originalEnc;
    else delete process.env.ENCRYPTION_KEY;
  });

  describe("getGroqKey", () => {
    it("decrypts and returns the calling tenant's own key", async () => {
      mockGetUserSetting.mockResolvedValueOnce({
        settingKey: GROQ_KEY_SETTING,
        settingValue: encryptSecret("gsk_tenant_seven"),
        userId: 7,
      });
      await expect(getGroqKey(7)).resolves.toBe("gsk_tenant_seven");
      expect(mockGetUserSetting).toHaveBeenCalledWith(7, GROQ_KEY_SETTING);
    });

    it("resolves different keys for two different tenants", async () => {
      mockGetUserSetting
        .mockResolvedValueOnce({ settingValue: encryptSecret("gsk_alice"), userId: 1 })
        .mockResolvedValueOnce({ settingValue: encryptSecret("gsk_bob"), userId: 2 });
      await expect(getGroqKey(1)).resolves.toBe("gsk_alice");
      await expect(getGroqKey(2)).resolves.toBe("gsk_bob");
    });

    it("still reads legacy plaintext rows", async () => {
      mockGetUserSetting.mockResolvedValueOnce({ settingValue: "gsk_plaintext_legacy" });
      await expect(getGroqKey(3)).resolves.toBe("gsk_plaintext_legacy");
    });

    it("falls back to the env var when the tenant has no key", async () => {
      mockGetUserSetting.mockResolvedValueOnce(null);
      process.env.GROQ_API_KEY = "gsk_platform_env";
      await expect(getGroqKey(9)).resolves.toBe("gsk_platform_env");
    });

    it("falls back to the env var when the stored value is blank", async () => {
      mockGetUserSetting.mockResolvedValueOnce({ settingValue: "   " });
      process.env.GROQ_API_KEY = "gsk_platform_env";
      await expect(getGroqKey(9)).resolves.toBe("gsk_platform_env");
    });

    it("falls back to the env var when the DB is unavailable", async () => {
      mockGetUserSetting.mockRejectedValueOnce(new Error("DB down"));
      process.env.GROQ_API_KEY = "gsk_env_fallback";
      await expect(getGroqKey(4)).resolves.toBe("gsk_env_fallback");
    });

    it("returns an empty string when neither a stored key nor env var exists", async () => {
      mockGetUserSetting.mockResolvedValueOnce(null);
      await expect(getGroqKey(5)).resolves.toBe("");
    });

    it("resolves the platform-wide key for system paths that have no tenant", async () => {
      // Cron and other unattended paths pass no userId; getUserSetting is
      // expected to hand back the global row in that case.
      mockGetUserSetting.mockResolvedValueOnce({ settingValue: encryptSecret("gsk_platform_row") });
      await expect(getGroqKey()).resolves.toBe("gsk_platform_row");
      expect(mockGetUserSetting).toHaveBeenCalledWith(undefined, GROQ_KEY_SETTING);
    });

    it("prefers the tenant key over the env var when both exist", async () => {
      mockGetUserSetting.mockResolvedValueOnce({ settingValue: encryptSecret("gsk_tenant_wins") });
      process.env.GROQ_API_KEY = "gsk_env_loses";
      await expect(getGroqKey(6)).resolves.toBe("gsk_tenant_wins");
    });
  });

  describe("getOpenRouterKey", () => {
    it("decrypts and returns the calling tenant's own key", async () => {
      mockGetUserSetting.mockResolvedValueOnce({
        settingKey: OPENROUTER_KEY_SETTING,
        settingValue: encryptSecret("sk-or-v1-tenant"),
      });
      await expect(getOpenRouterKey(11)).resolves.toBe("sk-or-v1-tenant");
      expect(mockGetUserSetting).toHaveBeenCalledWith(11, OPENROUTER_KEY_SETTING);
    });

    it("falls back to the env var when the tenant has no key", async () => {
      mockGetUserSetting.mockResolvedValueOnce(null);
      process.env.OPENROUTER_API_KEY = "sk-or-v1-env";
      await expect(getOpenRouterKey(12)).resolves.toBe("sk-or-v1-env");
    });
  });

  describe("isOpenRouterConfigured", () => {
    it("is true for a tenant with only their own key and no env var", async () => {
      // This is the regression: the old env-only check reported "not configured"
      // and skipped the rung entirely for self-funded users.
      mockGetUserSetting.mockResolvedValueOnce({ settingValue: encryptSecret("sk-or-v1-byok") });
      await expect(isOpenRouterConfigured(13)).resolves.toBe(true);
    });

    it("is false when the tenant has no key and no env var is set", async () => {
      mockGetUserSetting.mockResolvedValueOnce(null);
      await expect(isOpenRouterConfigured(14)).resolves.toBe(false);
    });
  });
});

