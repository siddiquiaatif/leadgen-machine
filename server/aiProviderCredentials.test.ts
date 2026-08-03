/**
 * Live credential check for the free-tier providers.
 *
 * These hit the real endpoints, so each case is skipped when its key is absent
 * rather than failing — a contributor without a Groq account should still get a
 * green suite. When the key *is* present, a failure here is meaningful: it means
 * the pipeline would silently fall through to the paid proxy on every call.
 */

import { describe, expect, it } from "vitest";

import { apiKeyFor, getProvider, type ProviderId } from "./aiProviders";
import { invokeAI } from "./aiRouter";

const canRun = (id: ProviderId) => Boolean(apiKeyFor(id));

/**
 * `max_tokens` has to be generous here. Reasoning models (gpt-oss, Nemotron)
 * spend the budget on hidden reasoning tokens first, so a tight cap returns
 * `finish_reason: "length"` with `content: null` — indistinguishable from a
 * broken model unless you look at the reasoning field. 300 is enough for the
 * reasoning pass plus a one-word answer.
 */
const ping = async (provider: ProviderId, model: string) => {
  const result = await invokeAI({
    task: "extraction",
    routes: [{ provider, model }],
    max_tokens: 300,
    messages: [{ role: "user", content: "Reply with the single word: ready" }],
  });
  return result;
};

describe("provider credentials (live)", () => {
  it.runIf(canRun("groq"))(
    "authenticates against Groq and is served by the pinned model",
    async () => {
      const result = await ping("groq", "llama-3.3-70b-versatile");
      // servedBy proves no failover happened: a green result via a different
      // provider would mean the Groq key is broken but the test still passed.
      expect(result.servedBy).toEqual({
        provider: "groq",
        model: "llama-3.3-70b-versatile",
      });
      expect(String(result.choices[0]?.message?.content ?? "")).not.toBe("");
    },
    30_000
  );

  it.runIf(canRun("groq"))(
    "authenticates against the Groq strict-schema model used for research",
    async () => {
      const result = await ping("groq", "openai/gpt-oss-120b");
      expect(result.servedBy.provider).toBe("groq");
    },
    30_000
  );

  // Every registered OpenRouter slug is checked, not just the one in the default
  // chain. `:free` slugs get retired without notice (the previous Llama 3.3 entry
  // started returning 404 "unavailable for free"), and a dead slug in the registry
  // is a fallback that silently never fires.
  const openrouterModels = getProvider("openrouter")?.models ?? [];
  for (const model of openrouterModels) {
    it.runIf(canRun("openrouter"))(
      `reaches OpenRouter free slug ${model.id}`,
      async () => {
        const result = await ping("openrouter", model.id);
        expect(result.servedBy.provider).toBe("openrouter");
        expect(String(result.choices[0]?.message?.content ?? "")).not.toBe("");
      },
      45_000
    );
  }

  it("keeps every registered provider's key env var name stable", () => {
    // The settings page tells the operator which variable to set; a rename that
    // is not reflected there would send them to the wrong place.
    expect(getProvider("groq")!.apiKeyEnv).toBe("GROQ_API_KEY");
    expect(getProvider("openrouter")!.apiKeyEnv).toBe("OPENROUTER_API_KEY");
  });
});
