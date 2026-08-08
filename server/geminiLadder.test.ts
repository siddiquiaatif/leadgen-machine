/**
 * Ladder-level tests for the Gemini rung.
 *
 * `geminiRung.test.ts` covers the client in isolation; this covers the decision the
 * ladder makes when that client fails. The two failure modes must behave in
 * opposite ways, and conflating them is the expensive mistake:
 *
 * - Quota refusal / outage → DESCEND. The rung cannot serve, so another must.
 * - Unusable answer → THROW. The rung served fine and the prompt is at fault, so
 *   re-asking on Groq spends a second quota to get the same bad answer.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Partial mocks throughout: only the outbound network calls and key lookups are
// replaced. Hand-written module stubs were tried first and were the wrong tool —
// omitting a single real export (OpenRouterUnavailableError) made the ladder throw
// a mock-resolution error that masqueraded as a ladder bug. Keeping the real module
// and overriding two functions cannot drift from the source that way.
vi.mock("./geminiAi", async importOriginal => ({
  ...(await importOriginal<typeof import("./geminiAi")>()),
  geminiJsonCall: vi.fn(),
  getGeminiKey: vi.fn(async () => "test-key"),
  isGeminiConfigured: vi.fn(async () => true),
}));

vi.mock("./groqAi", async importOriginal => ({
  ...(await importOriginal<typeof import("./groqAi")>()),
  groqJsonCall: vi.fn(async () => ({ from: "groq" })),
  getGroqKey: vi.fn(async () => "groq-key"),
  isGroqConfigured: vi.fn(() => true),
}));

vi.mock("./openRouterAi", async importOriginal => ({
  ...(await importOriginal<typeof import("./openRouterAi")>()),
  openRouterJsonCall: vi.fn(async () => ({ from: "openrouter" })),
  getOpenRouterKey: vi.fn(async () => "or-key"),
  isOpenRouterConfigured: vi.fn(async () => true),
}));

import { providerJsonCallWithMeta } from "./aiProvider";
import { GeminiQuotaExhaustedError, GeminiUnavailableError, geminiJsonCall } from "./geminiAi";

const baseOpts = {
  label: "test",
  system: "s",
  user: "u",
  provider: "gemini" as const,
  validate: (parsed: unknown) => (parsed && typeof parsed === "object" ? (parsed as { from: string }) : null),
};

beforeEach(() => {
  vi.clearAllMocks();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("Gemini rung inside the ladder", () => {
  it("returns Gemini's answer without falling back when it succeeds", async () => {
    vi.mocked(geminiJsonCall).mockResolvedValueOnce({ from: "gemini" } as never);
    const result = await providerJsonCallWithMeta({ ...baseOpts });
    expect(result.provider).toBe("gemini");
    expect(result.fellBack).toBe(false);
  });

  it("descends to Groq when Gemini's quota is exhausted", async () => {
    vi.mocked(geminiJsonCall).mockRejectedValueOnce(new GeminiQuotaExhaustedError("quota"));
    const result = await providerJsonCallWithMeta({ ...baseOpts });
    // The click is served rather than failed, which is the entire point of a ladder.
    expect(result.provider).toBe("groq");
    expect(result.fellBack).toBe(true);
  });

  it("descends to Groq when Gemini is unreachable", async () => {
    vi.mocked(geminiJsonCall).mockRejectedValueOnce(new GeminiUnavailableError("down"));
    const result = await providerJsonCallWithMeta({ ...baseOpts });
    expect(result.provider).toBe("groq");
  });

  it("does NOT descend when Gemini returns an unusable answer", async () => {
    // A validation failure means the rung worked and the prompt did not. Descending
    // here would spend Groq's quota re-asking a question Gemini already answered.
    vi.mocked(geminiJsonCall).mockRejectedValueOnce(new Error("unusable response"));
    await expect(providerJsonCallWithMeta({ ...baseOpts })).rejects.toThrow(/unusable/i);
  });
});
