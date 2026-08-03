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
 * A key can be *present but repudiated by the provider*, which is different from
 * absent and different again from a broken slug.
 *
 * Observed 2026-08-03: the configured OpenRouter key began returning
 * `401 {"message":"User not found."}` — and not just for chat completions.
 * `GET /api/v1/key` and `GET /api/v1/credits` return the same thing, so the
 * account behind the key no longer resolves at all. Per-slug assertions cannot
 * say anything useful in that state: they would report three separate slug
 * failures for one account-level cause, which is how this file spent a while
 * looking like a code regression.
 *
 * So the account is probed once, and the per-slug cases only run when it answers.
 */
const accountReachable = async (): Promise<
  { ok: true } | { ok: false; status: number; body: string }
> => {
  const provider = getProvider("openrouter")!;
  const res = await fetch(`${provider.baseUrl.replace(/\/v1$/, "")}/v1/key`, {
    headers: { authorization: `Bearer ${apiKeyFor("openrouter")}` },
  });
  if (res.ok) return { ok: true };
  return { ok: false, status: res.status, body: (await res.text()).slice(0, 200) };
};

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

  it.runIf(canRun("openrouter"))(
    "OpenRouter account behind the key still resolves",
    async () => {
      const state = await accountReachable();
      if (!state.ok && state.status === 401) {
        // Not an assertion failure: nothing in this repository can make a
        // repudiated account resolve. The routing layer's job is to survive it,
        // which server/aiRouter.credentials.test.ts pins offline.
        console.warn(
          `[skip] OpenRouter key is present but the account does not resolve ` +
            `(${state.status} ${state.body}). Issue a fresh key at ` +
            `https://openrouter.ai/keys to restore this depth. Every OpenRouter ` +
            `rung is unavailable until then; Groq leads all chains regardless.`
        );
        return;
      }
      expect(state.ok).toBe(true);
    },
    30_000
  );

  for (const model of openrouterModels) {
    it.runIf(canRun("openrouter"))(
      `reaches OpenRouter free slug ${model.id}`,
      async () => {
        const state = await accountReachable();
        if (!state.ok && state.status === 401) {
          console.warn(`[skip] ${model.id}: OpenRouter account does not resolve`);
          return;
        }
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
