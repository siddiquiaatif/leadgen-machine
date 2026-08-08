import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import {
  GEMINI_NO_ANSWER,
  GEMINI_TRUNCATED,
  GeminiEmptyAnswerError,
  isGeminiTruncated,
} from "./geminiAi";

/**
 * Regression cover for the "Test Gemini" failure reported from the published site:
 * the button said "replied but produced no usable answer" while the same rung was
 * serving the real pipeline fine.
 *
 * The probe passed maxTokens 16. Measured against gemini-3.1-flash-lite with only
 * the budget varied: 16 -> finish_reason=length after a single token (`{"`),
 * 64 -> `{\n  "ok": true\n}`, 256 -> `{"ok": true}`. So the parse failure was
 * genuine; the budget simply could not express the answer being demanded. The 16
 * came from the Groq/OpenRouter probes, where it is adequate — Gemini pretty-prints
 * JSON under responseMimeType=application/json, so the identical payload costs more
 * tokens on this rung. A budget is not transferable between providers.
 */
describe("Gemini truncation is distinguished from a bad answer", () => {
  it("recognises both spellings of the token-ceiling stop reason", () => {
    // The OpenAI-compatible envelope says `length`; the native endpoint says
    // `MAX_TOKENS`. This client uses the former and the probes used the latter,
    // so both must be understood or the diagnosis depends on which door we came in.
    expect(isGeminiTruncated("length")).toBe(true);
    expect(isGeminiTruncated("MAX_TOKENS")).toBe(true);
    expect(isGeminiTruncated("max_tokens")).toBe(true);
  });

  it("does not treat a normal or absent stop reason as truncation", () => {
    // Guards the interesting direction: over-eager matching here would relabel
    // every malformed reply as a budget problem and send users to raise a limit
    // that was never the constraint.
    expect(isGeminiTruncated("stop")).toBe(false);
    expect(isGeminiTruncated("STOP")).toBe(false);
    expect(isGeminiTruncated("content_filter")).toBe(false);
    expect(isGeminiTruncated(null)).toBe(false);
    expect(isGeminiTruncated(undefined)).toBe(false);
    expect(isGeminiTruncated("")).toBe(false);
  });

  it("reports a truncated reply as a budget problem, not a model problem", () => {
    const err = new GeminiEmptyAnswerError("geminiProbe: cut off at 2 chars", true);
    expect(err.truncated).toBe(true);
    expect(err.message).toBe(GEMINI_TRUNCATED);
    // The remedy must be actionable: raising the budget is something the caller
    // controls, whereas "try again" is not a remedy for a deterministic cut-off.
    expect(err.message).toMatch(/token budget|token limit/i);
  });

  it("still reports a malformed reply as an answer problem", () => {
    const err = new GeminiEmptyAnswerError("geminiProbe: prose instead of JSON");
    expect(err.truncated).toBe(false);
    expect(err.message).toBe(GEMINI_NO_ANSWER);
  });

  it("keeps the ladder's instanceof contract intact for both variants", () => {
    // The rung's descent logic branches on the error type. If subclassing broke,
    // a truncation would escape the ladder instead of being handled as an
    // unusable answer, which is the fault this file exists to prevent.
    for (const truncated of [true, false]) {
      const err = new GeminiEmptyAnswerError("detail", truncated);
      expect(err).toBeInstanceOf(GeminiEmptyAnswerError);
      expect(err.name).toBe("GeminiEmptyAnswerError");
    }
  });
});

describe("the Gemini key probe budget clears the measured floor", () => {
  beforeEach(() => {
    vi.resetModules();
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("sends a max_tokens well above the 16 that measured as truncating", async () => {
    // Asserts the outgoing request rather than the stored constant, because the
    // bug was in what reached Google, and a constant can be right while the call
    // site passes something else.
    const seen: number[] = [];
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body ?? "{}")) as { max_tokens?: number };
      seen.push(body.max_tokens ?? -1);
      return new Response(
        JSON.stringify({
          choices: [{ message: { content: '{"ok": true}' }, finish_reason: "stop" }],
        }),
        { status: 200 },
      );
    });
    vi.stubGlobal("fetch", fetchMock as unknown as typeof fetch);

    const { geminiJsonCall } = await import("./geminiAi");
    await geminiJsonCall<{ ok: boolean }>({
      label: "geminiProbe",
      maxTokens: 128,
      system: `Reply with {"ok": true}.`,
      user: "ping",
      apiKey: "test-key",
      validate: parsed => (parsed && typeof parsed === "object" ? { ok: true } : null),
    });

    expect(seen.length).toBeGreaterThan(0);
    // 64 was the measured floor for this payload; require real headroom above it
    // so pretty-printed indentation cannot push a valid reply back over the edge.
    expect(seen[0]).toBeGreaterThanOrEqual(64);
    expect(seen[0]).not.toBe(16);
  });
});
