/**
 * Tests for the provider abstraction.
 *
 * The rules worth pinning here are the ones that cost money or lose data when
 * they regress, rather than the plumbing:
 *
 *  - a 412 must be classified as "out of credits", not as a transient outage
 *  - descent must run builtin -> groq -> selfhosted and NEVER upward, because
 *    every step up spends money the user did not choose to spend
 *  - `validate()` must run on both paths, so a schema is never treated as a
 *    substitute for validation
 *  - every rung ATTEMPT is audited, not only the one that finally answered, or the
 *    usage table silently understates a failing rung
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

// `vi.hoisted` because the `vi.mock` factories below are lifted above the imports,
// so plain `const`s would not exist yet when the factories run.
const { invokeLLM, localJsonCall, getSetting, recordLlmUsage, groqJsonCall } = vi.hoisted(() => ({
  invokeLLM: vi.fn(),
  localJsonCall: vi.fn(),
  getSetting: vi.fn(),
  recordLlmUsage: vi.fn(),
  groqJsonCall: vi.fn(),
}));

vi.mock("./_core/llm", () => ({ invokeLLM }));
// `recordLlmUsage` is mocked because the real one writes to MySQL. Asserting on it
// also gives the ordering tests a cheap way to prove each attempted rung was
// audited with the right outcome.
vi.mock("./db", () => ({ getSetting, recordLlmUsage }));
vi.mock("./groqAi", async () => {
  const actual = await vi.importActual<typeof import("./groqAi")>("./groqAi");
  return { ...actual, groqJsonCall };
});
vi.mock("./localAiJson", async () => {
  const actual = await vi.importActual<typeof import("./localAiJson")>("./localAiJson");
  return { ...actual, localJsonCall };
});

import {
  BUILTIN_NO_ANSWER,
  BuiltinEmptyAnswerError,
  BuiltinQuotaExhaustedError,
  DEFAULT_AI_PROVIDER,
  builtinJsonCall,
  getAiProvider,
  isQuotaExhausted,
  providerJsonCallWithMeta,
} from "./aiProvider";
import {
  GroqEmptyAnswerError,
  GroqQuotaExhaustedError,
  GroqUnavailableError,
  isGroqQuotaResponse,
} from "./groqAi";
import { LocalAiEmptyAnswerError } from "./selfHostedAi";

/** Minimal well-formed built-in response. */
function reply(content: string) {
  return { choices: [{ message: { content } }] };
}

const baseOpts = {
  label: "test",
  system: "extract things",
  user: "evidence",
  validate: (parsed: unknown) =>
    parsed && typeof parsed === "object" && "ok" in (parsed as Record<string, unknown>)
      ? (parsed as { ok: boolean })
      : null,
};

beforeEach(() => {
  vi.clearAllMocks();
  getSetting.mockResolvedValue(undefined);
  recordLlmUsage.mockResolvedValue(undefined);
  // The Groq rung is skipped when no key is configured, and these tests need it
  // present. Set it explicitly rather than depending on the ambient secret, so the
  // suite behaves the same on a machine that has never had a Groq key.
  process.env.GROQ_API_KEY = "test-key";
});

describe("isQuotaExhausted", () => {
  // The real message observed from the live endpoint, kept verbatim so a reworded
  // upstream error shows up as a failing test rather than as silent misclassification.
  it("recognises the live 412 payload", () => {
    expect(
      isQuotaExhausted(
        new Error('LLM API error: 412 {"code":9,"message":"your account has hit a usage exhausted"}'),
      ),
    ).toBe(true);
  });

  it("does not treat ordinary failures as quota problems", () => {
    expect(isQuotaExhausted(new Error("fetch failed: ECONNRESET"))).toBe(false);
    expect(isQuotaExhausted(new Error("500 internal server error"))).toBe(false);
  });
});

describe("getAiProvider", () => {
  it("falls back to the default when nothing is stored", async () => {
    await expect(getAiProvider()).resolves.toBe(DEFAULT_AI_PROVIDER);
  });

  it("returns the stored preference", async () => {
    getSetting.mockResolvedValue({ settingValue: "builtin" });
    await expect(getAiProvider()).resolves.toBe("builtin");
  });

  it("ignores an unrecognised stored value rather than trusting it", async () => {
    getSetting.mockResolvedValue({ settingValue: "gpt9" });
    await expect(getAiProvider()).resolves.toBe(DEFAULT_AI_PROVIDER);
  });

  // A failing settings read must not be able to change which backend gets billed.
  it("survives a settings read failure", async () => {
    getSetting.mockRejectedValue(new Error("db down"));
    await expect(getAiProvider()).resolves.toBe(DEFAULT_AI_PROVIDER);
  });
});

describe("builtinJsonCall", () => {
  it("passes a json_schema response format when a schema is supplied", async () => {
    invokeLLM.mockResolvedValue(reply('{"ok":true}'));
    await builtinJsonCall({
      ...baseOpts,
      schema: { name: "thing", schema: { type: "object" } },
    });
    const sent = invokeLLM.mock.calls[0][0];
    expect(sent.responseFormat.type).toBe("json_schema");
    expect(sent.responseFormat.json_schema.name).toBe("thing");
  });

  it("falls back to json_object when no schema is supplied", async () => {
    invokeLLM.mockResolvedValue(reply('{"ok":true}'));
    await builtinJsonCall({ ...baseOpts });
    expect(invokeLLM.mock.calls[0][0].responseFormat.type).toBe("json_object");
  });

  // The schema constrains shape, not honesty: a schema-valid reply can still be
  // fabricated or empty, so validate() must remain in force on this path too.
  it("still rejects a schema-valid reply that fails validate()", async () => {
    invokeLLM.mockResolvedValue(reply('{"unexpected":1}'));
    await expect(
      builtinJsonCall({ ...baseOpts, schema: { name: "thing", schema: { type: "object" } } }),
    ).rejects.toBeInstanceOf(BuiltinEmptyAnswerError);
  });

  // The user-facing message must not mislead about which backend failed: telling
  // someone to restart their tunnel when the built-in model was at fault wastes
  // their time. The parent class hard-codes local-stack copy, so this is a real risk.
  it("shows built-in copy, not local-stack copy, when its reply is unusable", async () => {
    invokeLLM.mockResolvedValue(reply('{"unexpected":1}'));
    const err = await builtinJsonCall({ ...baseOpts }).catch((e: Error) => e);
    expect(err.message).toBe(BUILTIN_NO_ANSWER);
    expect(err.message).not.toMatch(/local model/i);
    expect(err.message).not.toMatch(/shorter product name/i);
  });

  // Existing catch blocks were written against the local class; inheritance keeps them working.
  it("stays catchable as LocalAiEmptyAnswerError for existing handlers", async () => {
    invokeLLM.mockResolvedValue(reply('{"unexpected":1}'));
    await expect(builtinJsonCall({ ...baseOpts })).rejects.toBeInstanceOf(
      LocalAiEmptyAnswerError,
    );
  });

  it("keeps the no-fabrication contract in the system prompt", async () => {
    invokeLLM.mockResolvedValue(reply('{"ok":true}'));
    await builtinJsonCall({ ...baseOpts });
    const system = invokeLLM.mock.calls[0][0].messages[0].content;
    expect(system).toContain("extract things");
    expect(system.length).toBeGreaterThan("extract things".length);
  });

  it("converts a 412 into BuiltinQuotaExhaustedError", async () => {
    invokeLLM.mockRejectedValue(new Error('412 {"message":"your account has hit a usage exhausted"}'));
    await expect(builtinJsonCall({ ...baseOpts })).rejects.toBeInstanceOf(
      BuiltinQuotaExhaustedError,
    );
  });

  it("lets non-quota errors through unchanged", async () => {
    invokeLLM.mockRejectedValue(new Error("ECONNRESET"));
    await expect(builtinJsonCall({ ...baseOpts })).rejects.toThrow("ECONNRESET");
  });
});

describe("providerJsonCallWithMeta", () => {
  it("uses the local stack when self-hosted is selected, without touching the built-in model", async () => {
    localJsonCall.mockResolvedValue({ ok: true });
    const result = await providerJsonCallWithMeta({ ...baseOpts, provider: "selfhosted" });
    expect(result).toMatchObject({ provider: "selfhosted", fellBack: false });
    expect(invokeLLM).not.toHaveBeenCalled();
  });

  it("uses the built-in model when selected, without touching the local stack", async () => {
    invokeLLM.mockResolvedValue(reply('{"ok":true}'));
    const result = await providerJsonCallWithMeta({ ...baseOpts, provider: "builtin" });
    expect(result).toMatchObject({ provider: "builtin", fellBack: false });
    expect(localJsonCall).not.toHaveBeenCalled();
  });

  // Groq now sits between built-in and self-hosted, so an exhausted built-in quota
  // must land on Groq — not skip past it to the user's laptop, which is usually off.
  it("falls back to Groq when built-in credits are exhausted", async () => {
    invokeLLM.mockRejectedValue(new Error("412 usage exhausted"));
    groqJsonCall.mockResolvedValue({ ok: true });
    const result = await providerJsonCallWithMeta({ ...baseOpts, provider: "builtin" });
    expect(result).toMatchObject({ provider: "groq", fellBack: true });
    expect(groqJsonCall).toHaveBeenCalledTimes(1);
    expect(localJsonCall).not.toHaveBeenCalled();
  });

  // The state that motivated this whole rung: built-in out of credits AND Groq
  // refusing. The click must still be served rather than failing.
  it("descends past Groq to self-hosted when Groq is also out of quota", async () => {
    invokeLLM.mockRejectedValue(new Error("412 usage exhausted"));
    groqJsonCall.mockRejectedValue(new GroqQuotaExhaustedError("429 rate limit"));
    localJsonCall.mockResolvedValue({ ok: true });
    const result = await providerJsonCallWithMeta({ ...baseOpts, provider: "builtin" });
    expect(result).toMatchObject({ provider: "selfhosted", fellBack: true });
  });

  it("descends past Groq to self-hosted when Groq is unreachable", async () => {
    invokeLLM.mockRejectedValue(new Error("412 usage exhausted"));
    groqJsonCall.mockRejectedValue(new GroqUnavailableError("fetch failed"));
    localJsonCall.mockResolvedValue({ ok: true });
    const result = await providerJsonCallWithMeta({ ...baseOpts, provider: "builtin" });
    expect(result).toMatchObject({ provider: "selfhosted", fellBack: true });
  });

  // A Groq answer that fails validation is NOT a reason to descend: the 7B local
  // model is very unlikely to do better, so descending would only add tens of
  // seconds of latency before the user sees the same error.
  it("does not descend when Groq answers but the answer is unusable", async () => {
    invokeLLM.mockRejectedValue(new Error("412 usage exhausted"));
    groqJsonCall.mockRejectedValue(new GroqEmptyAnswerError("no usable JSON"));
    await expect(
      providerJsonCallWithMeta({ ...baseOpts, provider: "builtin" }),
    ).rejects.toBeInstanceOf(GroqEmptyAnswerError);
    expect(localJsonCall).not.toHaveBeenCalled();
  });

  // With no key the rung does not exist; the ladder must step over it silently
  // instead of throwing a configuration error at the user.
  it("skips the Groq rung entirely when no key is configured", async () => {
    delete process.env.GROQ_API_KEY;
    invokeLLM.mockRejectedValue(new Error("412 usage exhausted"));
    localJsonCall.mockResolvedValue({ ok: true });
    const result = await providerJsonCallWithMeta({ ...baseOpts, provider: "builtin" });
    expect(result).toMatchObject({ provider: "selfhosted", fellBack: true });
    expect(groqJsonCall).not.toHaveBeenCalled();
  });

  it("uses Groq directly when it is the selected provider", async () => {
    groqJsonCall.mockResolvedValue({ ok: true });
    const result = await providerJsonCallWithMeta({ ...baseOpts, provider: "groq" });
    expect(result).toMatchObject({ provider: "groq", fellBack: false });
    expect(invokeLLM).not.toHaveBeenCalled();
    expect(localJsonCall).not.toHaveBeenCalled();
  });

  it("falls back from Groq down to self-hosted, never up to the metered provider", async () => {
    groqJsonCall.mockRejectedValue(new GroqQuotaExhaustedError("429"));
    localJsonCall.mockResolvedValue({ ok: true });
    const result = await providerJsonCallWithMeta({ ...baseOpts, provider: "groq" });
    expect(result).toMatchObject({ provider: "selfhosted", fellBack: true });
    // The money-losing regression, in its new form.
    expect(invokeLLM).not.toHaveBeenCalled();
  });

  it("does not fall back for a non-quota built-in failure", async () => {
    invokeLLM.mockRejectedValue(new Error("ECONNRESET"));
    await expect(
      providerJsonCallWithMeta({ ...baseOpts, provider: "builtin" }),
    ).rejects.toThrow("ECONNRESET");
    expect(localJsonCall).not.toHaveBeenCalled();
    expect(groqJsonCall).not.toHaveBeenCalled();
  });

  // The money-losing regression: if a local failure ever fell through to the metered
  // provider, an offline laptop would start spending credits silently.
  it("never falls back from local to the metered built-in model", async () => {
    localJsonCall.mockRejectedValue(new Error("Local AI stack unreachable"));
    await expect(
      providerJsonCallWithMeta({ ...baseOpts, provider: "selfhosted" }),
    ).rejects.toThrow(/unreachable/);
    expect(invokeLLM).not.toHaveBeenCalled();
  });

  it("honours the stored preference when no per-call override is given", async () => {
    getSetting.mockResolvedValue({ settingValue: "builtin" });
    invokeLLM.mockResolvedValue(reply('{"ok":true}'));
    const result = await providerJsonCallWithMeta({ ...baseOpts });
    expect(result.provider).toBe("builtin");
  });

  it("honours a stored groq preference", async () => {
    getSetting.mockResolvedValue({ settingValue: "groq" });
    groqJsonCall.mockResolvedValue({ ok: true });
    const result = await providerJsonCallWithMeta({ ...baseOpts });
    expect(result.provider).toBe("groq");
  });
});

describe("isGroqQuotaResponse", () => {
  it("treats a 429 as a quota refusal", () => {
    expect(isGroqQuotaResponse(429, "")).toBe(true);
  });

  // Matched on body text too, so a 4xx reworded upstream does not silently become
  // an "unknown error" that fails the click instead of descending the ladder.
  it("recognises quota wording on other status codes", () => {
    expect(isGroqQuotaResponse(400, "Rate limit reached for model")).toBe(true);
    expect(isGroqQuotaResponse(403, "insufficient credit balance")).toBe(true);
  });

  it("does not treat ordinary failures as quota problems", () => {
    expect(isGroqQuotaResponse(500, "internal server error")).toBe(false);
    expect(isGroqQuotaResponse(400, "invalid model")).toBe(false);
  });
});

describe("ladder usage auditing", () => {
  it("records a success against the rung that actually answered", async () => {
    groqJsonCall.mockResolvedValue({ ok: true });
    await providerJsonCallWithMeta({ ...baseOpts, provider: "groq" });
    expect(recordLlmUsage).toHaveBeenCalledTimes(1);
    expect(recordLlmUsage.mock.calls[0][0]).toMatchObject({
      provider: "groq",
      ok: true,
      label: "test",
    });
  });

  // The point of the table: a failed rung must leave a row. Without this the
  // dashboard would show only successes and imply the ladder never struggled.
  it("records every attempted rung when the ladder descends twice", async () => {
    invokeLLM.mockRejectedValue(new Error("412 usage exhausted"));
    groqJsonCall.mockRejectedValue(new GroqQuotaExhaustedError("429"));
    localJsonCall.mockResolvedValue({ ok: true });
    await providerJsonCallWithMeta({ ...baseOpts, provider: "builtin" });
    const rows = recordLlmUsage.mock.calls.map(c => c[0]);
    expect(rows).toHaveLength(3);
    expect(rows.map(r => r.provider)).toEqual(["builtin", "groq", "selfhosted"]);
    expect(rows.map(r => r.ok)).toEqual([false, false, true]);
  });

  it("classifies a quota refusal distinctly from an outage", async () => {
    groqJsonCall.mockRejectedValue(new GroqQuotaExhaustedError("429"));
    localJsonCall.mockResolvedValue({ ok: true });
    await providerJsonCallWithMeta({ ...baseOpts, provider: "groq" });
    expect(recordLlmUsage.mock.calls[0][0].outcome).toBe("quota");
  });

  it("classifies an unreachable self-hosted tunnel as unreachable", async () => {
    localJsonCall.mockRejectedValue(new Error("fetch failed: ECONNREFUSED"));
    await providerJsonCallWithMeta({ ...baseOpts, provider: "selfhosted" }).catch(() => {});
    expect(recordLlmUsage.mock.calls[0][0].outcome).toBe("unreachable");
  });

  // An audit write must never be able to fail a good answer — the table exists to
  // observe the ladder, and observability that can break the thing it observes is
  // worse than none.
  it("still returns the answer when the audit write itself fails", async () => {
    recordLlmUsage.mockRejectedValue(new Error("db down"));
    groqJsonCall.mockResolvedValue({ ok: true });
    await expect(
      providerJsonCallWithMeta({ ...baseOpts, provider: "groq" }),
    ).resolves.toMatchObject({ provider: "groq" });
  });
});
