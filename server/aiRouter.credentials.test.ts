/**
 * A dead API key on ONE rung must not take down the whole chain.
 *
 * Found live, not by review: OpenRouter started answering `401 {"message":
 * "User not found."}` for a key that had worked earlier the same day. 401 was
 * being handled by the "4xx means our request is malformed, surface it" branch,
 * which is correct for a bad schema or an unknown model id but exactly wrong for
 * a credential problem — the error is provider-local, so the remaining rungs are
 * still viable. The observable effect was an end-to-end extraction dying on the
 * FOURTH rung while Groq, the first rung, was healthy.
 */

import { beforeEach, describe, expect, it, vi } from "vitest";

const invokeLLM = vi.fn();
vi.mock("./_core/llm", () => ({ invokeLLM: (p: unknown) => invokeLLM(p) }));

import { invokeAI } from "./aiRouter";
// Must be `__resetThrottle` — the module exports no `resetThrottle`. Importing
// the wrong name resolved to `undefined` and the old `resetThrottle?.()` call
// silently skipped every reset (tests excluded from tsc, so nothing caught it).
import { __resetThrottle } from "./aiThrottle";

const okResponse = (text: string) => ({
  choices: [{ message: { content: text }, finish_reason: "stop" }],
  usage: { total_tokens: 10 },
});

describe("credential rejections fail over instead of aborting", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    invokeLLM.mockReset();
    __resetThrottle();
    process.env.GROQ_API_KEY = "gsk-test";
    process.env.OPENROUTER_API_KEY = "sk-or-test";
  });

  it("continues to the next rung when a provider rejects the key with 401", async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (String(url).includes("openrouter")) {
        return new Response(
          JSON.stringify({ error: { message: "User not found.", code: 401 } }),
          { status: 401, statusText: "Unauthorized" }
        );
      }
      return new Response(JSON.stringify(okResponse("groq answered")), {
        status: 200,
      });
    });
    vi.stubGlobal("fetch", fetchMock);

    const result = await invokeAI({
      task: "extraction",
      messages: [{ role: "user", content: "hi" }],
      routes: [
        { provider: "openrouter", model: "google/gemma-4-26b-a4b-it:free" },
        { provider: "groq", model: "llama-3.3-70b-versatile" },
      ],
    });

    expect(result.servedBy.provider).toBe("groq");
    expect(result.attempts).toHaveLength(1);
    expect(result.attempts[0].error).toMatch(/User not found/);
  });

  it("still surfaces a malformed-request 4xx rather than walking the chain", async () => {
    // The opposite case, kept adjacent so the distinction cannot rot: a 400 will
    // reproduce on every rung, so spending the rest of the chain on it is waste.
    const fetchMock = vi.fn(
      async () =>
        new Response(JSON.stringify({ error: { message: "unknown model" } }), {
          status: 400,
          statusText: "Bad Request",
        })
    );
    vi.stubGlobal("fetch", fetchMock);

    await expect(
      invokeAI({
        task: "extraction",
        messages: [{ role: "user", content: "hi" }],
        routes: [
          { provider: "groq", model: "llama-3.3-70b-versatile" },
          { provider: "groq", model: "openai/gpt-oss-120b" },
        ],
      })
    ).rejects.toThrow(/rejected by Groq \(400\)/);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("reports every rung's reason when all of them are unusable", async () => {
    const fetchMock = vi.fn(
      async () =>
        new Response(JSON.stringify({ error: { message: "User not found." } }), {
          status: 401,
          statusText: "Unauthorized",
        })
    );
    vi.stubGlobal("fetch", fetchMock);

    await expect(
      invokeAI({
        task: "extraction",
        messages: [{ role: "user", content: "hi" }],
        routes: [
          { provider: "openrouter", model: "google/gemma-4-26b-a4b-it:free" },
          { provider: "groq", model: "llama-3.3-70b-versatile" },
        ],
      })
    ).rejects.toThrow(/All AI providers unavailable/);
  });
});
