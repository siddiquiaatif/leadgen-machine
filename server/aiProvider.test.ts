/**
 * Tests for the provider abstraction.
 *
 * The rules worth pinning here are the ones that cost money or lose data when
 * they regress, rather than the plumbing:
 *
 *  - a 412 must be classified as "out of credits", not as a transient outage
 *  - fallback must run built-in -> local and NEVER local -> built-in, because the
 *    latter spends credits the user did not choose to spend
 *  - `validate()` must run on both paths, so a schema is never treated as a
 *    substitute for validation
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

// `vi.hoisted` because the `vi.mock` factories below are lifted above the imports,
// so plain `const`s would not exist yet when the factories run.
const { invokeLLM, localJsonCall, getSetting } = vi.hoisted(() => ({
  invokeLLM: vi.fn(),
  localJsonCall: vi.fn(),
  getSetting: vi.fn(),
}));

vi.mock("./_core/llm", () => ({ invokeLLM }));
vi.mock("./db", () => ({ getSetting }));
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

  it("falls back to the local stack when built-in credits are exhausted", async () => {
    invokeLLM.mockRejectedValue(new Error("412 usage exhausted"));
    localJsonCall.mockResolvedValue({ ok: true });
    const result = await providerJsonCallWithMeta({ ...baseOpts, provider: "builtin" });
    expect(result).toMatchObject({ provider: "selfhosted", fellBack: true });
    expect(localJsonCall).toHaveBeenCalledTimes(1);
  });

  it("does not fall back for a non-quota built-in failure", async () => {
    invokeLLM.mockRejectedValue(new Error("ECONNRESET"));
    await expect(
      providerJsonCallWithMeta({ ...baseOpts, provider: "builtin" }),
    ).rejects.toThrow("ECONNRESET");
    expect(localJsonCall).not.toHaveBeenCalled();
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
});
