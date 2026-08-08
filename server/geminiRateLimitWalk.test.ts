import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

import {
  GEMINI_MODEL_LADDER,
  GeminiQuotaExhaustedError,
  geminiJsonCall,
} from "./geminiAi";

/**
 * Gemini's free-tier request budget is metered PER MODEL, not per project.
 *
 * Measured live 09 Aug 2026: `gemini-3.5-flash` returned
 *   429 "Quota exceeded for metric: ...free_tier_requests, limit: 20,
 *        model: gemini-3.5-flash. Please retry in 51.98s"
 * while `gemini-3.1-flash-lite` and `gemini-3.5-flash-lite` both returned 200 in the
 * same probe run.
 *
 * So descending the whole rung on the first 429 abandons a provider that is two-thirds
 * available. These tests pin the walk, because the failure is invisible in normal use:
 * the call still succeeds, just on Groq, and the only symptom is a quota bill the user
 * was trying to avoid.
 */

const QUOTA_BODY = JSON.stringify([
  {
    error: {
      code: 429,
      message:
        "You exceeded your current quota, please check your plan and billing details.\n* Quota exceeded for metric: generativelanguage.googleapis.com/generate_content_free_tier_requests, limit: 20, model: gemini-3.5-flash\nPlease retry in 51.982640689s.",
      status: "RESOURCE_EXHAUSTED",
    },
  },
]);

function okBody(payload: unknown): string {
  return JSON.stringify({ choices: [{ message: { content: JSON.stringify(payload) } }] });
}

const baseOpts = {
  label: "rate-limit-walk-probe",
  system: "Return JSON only.",
  user: "Return the city.",
  validate: (v: unknown) => {
    const city = (v as { city?: unknown })?.city;
    return typeof city === "string" && city.length > 0 ? { city } : null;
  },
};

describe("Gemini rung walks its models on a per-model rate limit", () => {
  beforeEach(() => {
    process.env.GEMINI_API_KEY = "test-key-not-used-for-network";
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("advances to a sibling model when the first is rate-limited, instead of descending", async () => {
    const seen: string[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation((async (_url: string, init?: RequestInit) => {
      const model = (JSON.parse(String(init?.body)) as { model: string }).model;
      seen.push(model);
      // Only the FIRST ladder model is capped; the rest serve.
      if (model === GEMINI_MODEL_LADDER[0]) {
        return new Response(QUOTA_BODY, { status: 429 });
      }
      return new Response(okBody({ city: "Berlin" }), { status: 200 });
    }) as unknown as typeof fetch);

    const res = await geminiJsonCall<{ city: string }>(baseOpts);

    expect(res).toEqual({ city: "Berlin" });
    // Proves the walk happened rather than the rung being abandoned on the 429.
    expect(seen[0]).toBe(GEMINI_MODEL_LADDER[0]);
    expect(seen[1]).toBe(GEMINI_MODEL_LADDER[1]);
  });

  it("raises the quota error only once EVERY model is rate-limited, so the ladder still descends", async () => {
    const seen: string[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation((async (_url: string, init?: RequestInit) => {
      seen.push((JSON.parse(String(init?.body)) as { model: string }).model);
      return new Response(QUOTA_BODY, { status: 429 });
    }) as unknown as typeof fetch);

    await expect(geminiJsonCall<{ city: string }>(baseOpts)).rejects.toBeInstanceOf(
      GeminiQuotaExhaustedError,
    );

    // Every model must be tried before the rung is declared out of capacity.
    expect(new Set(seen)).toEqual(new Set(GEMINI_MODEL_LADDER));
  });

  it("orders the ladder by measured availability, not latency", () => {
    // gemini-3.5-flash is the model observed hitting its per-minute cap, so it must not
    // gate the rung. Leading with it was the original mistake.
    expect(GEMINI_MODEL_LADDER[0]).not.toBe("gemini-3.5-flash");
    expect(GEMINI_MODEL_LADDER).toContain("gemini-3.5-flash");
    // Retired-for-new-users generation must never reappear in the ladder.
    expect(GEMINI_MODEL_LADDER.some(m => m.startsWith("gemini-2."))).toBe(false);
    // A preview model as primary is the failure mode this ladder exists to avoid.
    expect(GEMINI_MODEL_LADDER[0]).not.toContain("preview");
  });
});
