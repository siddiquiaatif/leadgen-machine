/**
 * Tests for the getGroqKey() helper: DB setting takes priority over env var.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

// We mock the db module before importing groqAi so the dynamic import inside
// getGroqKey() resolves to our mock.
vi.mock("./db", () => ({
  getSetting: vi.fn(),
}));

import { getGroqKey, GROQ_KEY_SETTING } from "./groqAi";
import * as db from "./db";

const mockGetSetting = db.getSetting as ReturnType<typeof vi.fn>;

describe("getGroqKey", () => {
  const originalEnv = process.env.GROQ_API_KEY;

  beforeEach(() => {
    vi.clearAllMocks();
    delete process.env.GROQ_API_KEY;
  });

  afterEach(() => {
    if (originalEnv !== undefined) {
      process.env.GROQ_API_KEY = originalEnv;
    } else {
      delete process.env.GROQ_API_KEY;
    }
  });

  it("returns the DB-stored key when one is set", async () => {
    mockGetSetting.mockResolvedValueOnce({ settingKey: GROQ_KEY_SETTING, settingValue: "gsk_db_key_123" });
    const key = await getGroqKey();
    expect(key).toBe("gsk_db_key_123");
    expect(mockGetSetting).toHaveBeenCalledWith(GROQ_KEY_SETTING);
  });

  it("falls back to the env var when DB setting is null", async () => {
    mockGetSetting.mockResolvedValueOnce({ settingKey: GROQ_KEY_SETTING, settingValue: null });
    process.env.GROQ_API_KEY = "gsk_env_key_456";
    const key = await getGroqKey();
    expect(key).toBe("gsk_env_key_456");
  });

  it("falls back to the env var when DB setting is an empty string", async () => {
    mockGetSetting.mockResolvedValueOnce({ settingKey: GROQ_KEY_SETTING, settingValue: "   " });
    process.env.GROQ_API_KEY = "gsk_env_key_789";
    const key = await getGroqKey();
    expect(key).toBe("gsk_env_key_789");
  });

  it("returns empty string when neither DB nor env is set", async () => {
    mockGetSetting.mockResolvedValueOnce(null);
    const key = await getGroqKey();
    expect(key).toBe("");
  });

  it("falls back to env when DB throws", async () => {
    mockGetSetting.mockRejectedValueOnce(new Error("DB unavailable"));
    process.env.GROQ_API_KEY = "gsk_env_fallback";
    const key = await getGroqKey();
    expect(key).toBe("gsk_env_fallback");
  });

  it("DB key takes priority over env var when both are set", async () => {
    mockGetSetting.mockResolvedValueOnce({ settingKey: GROQ_KEY_SETTING, settingValue: "gsk_db_wins" });
    process.env.GROQ_API_KEY = "gsk_env_loses";
    const key = await getGroqKey();
    expect(key).toBe("gsk_db_wins");
  });
});
