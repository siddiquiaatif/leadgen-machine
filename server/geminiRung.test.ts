/**
 * Tests for the Gemini rung.
 *
 * The cases worth pinning here are the ones that cost money or lose data if they
 * regress, not the happy path:
 *
 * - Web-search grounding must never be requested. It is the one metered part of
 *   Gemini ($35/1,000 grounded prompts), and it duplicates retrieval Jina already
 *   does for free. A stray `tools` key would be an invisible bill, so it is asserted
 *   on the outgoing request body rather than trusted to code review.
 * - A quota refusal must DESCEND to Groq, and an unusable answer must NOT. Getting
 *   this backwards either fails clicks that could have been served, or burns a
 *   second provider's quota re-asking a question the first answered badly.
 * - Depleted prepay credits arrive as a 429 and must be classified as a quota
 *   refusal, because that is what the ladder needs to know; the *user-facing*
 *   distinction between "resets tomorrow" and "never resets" is the router's job.
 */
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  GEMINI_PREPAY_DEPLETED,
  GEMINI_QUOTA_EXHAUSTED,
  GeminiQuotaExhaustedError,
  GeminiUnavailableError,
  geminiJsonCall,
  isGeminiPrepayDepleted,
  isGeminiQuotaResponse,
} from "./geminiAi";

const OK_BODY = JSON.stringify({
  choices: [{ message: { content: '{"ok":true}' } }],
});

function mockFetchOnce(status: number, body: string) {
  const spy = vi.fn(async () => new Response(body, { status }));
  vi.stubGlobal("fetch", spy);
  return spy;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("Gemini quota classification", () => {
  it("treats a 429 as a quota refusal", () => {
    expect(isGeminiQuotaResponse(429, "whatever")).toBe(true);
  });

  it("recognises depleted prepay credits, which arrive as RESOURCE_EXHAUSTED", () => {
    // Measured verbatim from a live key whose project was on prepaid billing.
    const body = JSON.stringify({
      error: { code: 429, status: "RESOURCE_EXHAUSTED", message: "Your prepayment credits are depleted." },
    });
    expect(isGeminiQuotaResponse(429, body)).toBe(true);
  });

  it("does not treat a 500 as a quota refusal", () => {
    // A 500 is an outage: the ladder should report unavailability, not quota, so
    // the UI never tells a user to wait out a limit they have not reached.
    expect(isGeminiQuotaResponse(500, "internal error")).toBe(false);
  });
});

describe("Gemini request shape", () => {
  it("never requests Google Search grounding", async () => {
    const spy = mockFetchOnce(200, OK_BODY);
    await geminiJsonCall<{ ok: boolean }>({
      label: "test",
      system: "s",
      user: "u",
      apiKey: "k",
      validate: parsed => (parsed && typeof parsed === "object" ? { ok: true } : null),
    });

    const body = JSON.parse((spy.mock.calls[0]![1] as RequestInit).body as string);
    // Asserted three ways because each would be billed: a tools array, the tool
    // name anywhere in the payload, or Google's native grounding key.
    expect(body.tools).toBeUndefined();
    expect(JSON.stringify(body)).not.toContain("google_search");
    expect(body.tool_config).toBeUndefined();
  });

  it("sends json_schema when a schema is supplied", async () => {
    const spy = mockFetchOnce(200, OK_BODY);
    await geminiJsonCall<{ ok: boolean }>({
      label: "test",
      system: "s",
      user: "u",
      apiKey: "k",
      schema: { name: "probe", schema: { type: "object" } },
      validate: parsed => (parsed && typeof parsed === "object" ? { ok: true } : null),
    });
    const body = JSON.parse((spy.mock.calls[0]![1] as RequestInit).body as string);
    expect(body.response_format.type).toBe("json_schema");
  });

  it("raises a quota error, not a generic failure, on 429", async () => {
    mockFetchOnce(429, '{"error":{"status":"RESOURCE_EXHAUSTED"}}');
    await expect(
      geminiJsonCall<{ ok: boolean }>({
        label: "test",
        system: "s",
        user: "u",
        apiKey: "k",
        validate: () => ({ ok: true }),
      }),
    ).rejects.toBeInstanceOf(GeminiQuotaExhaustedError);
  });

  it("raises an unavailable error on a 5xx", async () => {
    mockFetchOnce(503, "upstream down");
    await expect(
      geminiJsonCall<{ ok: boolean }>({
        label: "test",
        system: "s",
        user: "u",
        apiKey: "k",
        validate: () => ({ ok: true }),
      }),
    ).rejects.toBeInstanceOf(GeminiUnavailableError);
  });

  it("fails clearly when no key is configured rather than calling with an empty bearer", async () => {
    const spy = mockFetchOnce(200, OK_BODY);
    const prior = process.env.GEMINI_API_KEY;
    delete process.env.GEMINI_API_KEY;
    try {
      await expect(
        geminiJsonCall<{ ok: boolean }>({
          label: "test",
          system: "s",
          user: "u",
          validate: () => ({ ok: true }),
        }),
      ).rejects.toBeInstanceOf(GeminiUnavailableError);
      expect(spy).not.toHaveBeenCalled();
    } finally {
      if (prior !== undefined) process.env.GEMINI_API_KEY = prior;
    }
  });
});

describe("quota refusal wording", () => {
  // Google returns an identical 429 RESOURCE_EXHAUSTED for two situations with
  // opposite remedies: a free-tier daily cap (clears at midnight US Pacific) and a
  // prepaid project with no credits (never clears with the clock). Telling a prepay
  // user their "free allowance is used up" sends them to wait out a reset that is
  // never coming, which is worse than saying nothing.
  it("tells a prepaid-depleted project it will not reset", () => {
    const err = new GeminiQuotaExhaustedError(
      'probe: Gemini refused (429) — {"error":{"code":429,"message":"Your prepayment credits are depleted."}}',
    );
    expect(err.message).toBe(GEMINI_PREPAY_DEPLETED);
    expect(err.message).toMatch(/not reset/i);
  });

  it("keeps the free-tier wording for a genuine daily cap", () => {
    const err = new GeminiQuotaExhaustedError(
      'probe: Gemini refused (429) — {"error":{"message":"Quota exceeded for quota metric generate_requests_per_model_per_day"}}',
    );
    expect(err.message).toBe(GEMINI_QUOTA_EXHAUSTED);
  });

  it("classifies the two bodies distinctly", () => {
    expect(isGeminiPrepayDepleted("Your prepayment credits are depleted.")).toBe(true);
    expect(isGeminiPrepayDepleted("Quota exceeded for quota metric requests_per_day")).toBe(false);
  });

  // Both shapes must still count as quota refusals, or the ladder would record one
  // as an outage and the descent reason in the audit table would be wrong.
  it("treats both shapes as quota responses so the ladder descends either way", () => {
    expect(isGeminiQuotaResponse(429, "Your prepayment credits are depleted.")).toBe(true);
    expect(isGeminiQuotaResponse(429, "Quota exceeded for quota metric requests_per_day")).toBe(true);
  });
});
