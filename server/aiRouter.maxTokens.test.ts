/**
 * `max_tokens` must be sized to the route, not to one global constant.
 *
 * Measured live against Groq: a request asking for more output tokens than the
 * model's per-minute budget is refused before it runs —
 *   HTTP 413 "Request too large ... tokens per minute (TPM): Limit 12000,
 *   Requested 32805"
 * — because the *requested* count is what gets charged against TPM. Since every
 * JSON pass sends JSON_MAX_TOKENS (32768) to avoid truncated JSON, the model
 * with the lowest measured hallucination rate (llama-3.3-70b-versatile, TPM
 * 12000) was unreachable for the JSON work it leads the extraction chain for.
 */

import { describe, expect, it, vi } from "vitest";
import { adaptRequest } from "./aiRouter";
import { getModel, getProvider } from "./aiProviders";
import { JSON_MAX_TOKENS } from "./llmJson";

const groq = getProvider("groq")!;

describe("max_tokens is clamped to what the route can admit", () => {
  it("keeps the 70B JSON request inside its 12k TPM window", () => {
    const model = getModel("groq", "llama-3.3-70b-versatile")!;
    expect(model.tpm).toBe(12000);

    const adapted = adaptRequest(
      {
        task: "extraction",
        max_tokens: JSON_MAX_TOKENS,
        messages: [{ role: "user", content: "distill this" }],
      },
      groq,
      model
    )!;

    expect(adapted.max_tokens).toBeLessThan(model.tpm!);
    // Prompt tokens share the same window, so the clamp must leave headroom
    // rather than spending the entire per-minute budget on output.
    expect(adapted.max_tokens).toBeLessThanOrEqual(model.tpm! * 0.75);
    expect(adapted.max_tokens).toBeGreaterThanOrEqual(1024);
  });

  it("derives the ceiling from the registry, not from a hardcoded number", () => {
    // Two models with different TPM must get different ceilings; if a future edit
    // reintroduces a constant, these collapse to the same value.
    const seventy = adaptRequest(
      { task: "extraction", max_tokens: JSON_MAX_TOKENS, messages: [] },
      groq,
      getModel("groq", "llama-3.3-70b-versatile")!
    )!;
    const oss = adaptRequest(
      { task: "extraction", max_tokens: JSON_MAX_TOKENS, messages: [] },
      groq,
      getModel("groq", "openai/gpt-oss-120b")!
    )!;
    expect(seventy.max_tokens).not.toBe(oss.max_tokens);
  });

  it("leaves a request that already fits untouched", () => {
    const adapted = adaptRequest(
      { task: "extraction", max_tokens: 512, messages: [] },
      groq,
      getModel("groq", "llama-3.3-70b-versatile")!
    )!;
    expect(adapted.max_tokens).toBe(512);
  });

  it("does not invent a max_tokens when the caller omitted one", () => {
    const adapted = adaptRequest(
      { task: "extraction", messages: [] },
      groq,
      getModel("groq", "llama-3.3-70b-versatile")!
    )!;
    expect(adapted.max_tokens).toBeUndefined();
  });
});

describe("413 request-too-large fails over", () => {
  it("walks to the next rung instead of aborting the chain", async () => {
    vi.resetModules();
    process.env.GROQ_API_KEY = "gsk-test";

    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body ?? "{}"));
      if (body.model === "llama-3.3-70b-versatile") {
        return new Response(
          JSON.stringify({
            error: { message: "Request too large ... (TPM): Limit 12000" },
          }),
          { status: 413, statusText: "Payload Too Large" }
        );
      }
      return new Response(
        JSON.stringify({
          choices: [{ message: { content: "ok" }, finish_reason: "stop" }],
          usage: { total_tokens: 12 },
        }),
        { status: 200 }
      );
    });
    vi.stubGlobal("fetch", fetchMock);

    const { invokeAI } = await import("./aiRouter");
    const result = await invokeAI({
      task: "extraction",
      messages: [{ role: "user", content: "hi" }],
      routes: [
        { provider: "groq", model: "llama-3.3-70b-versatile" },
        { provider: "groq", model: "openai/gpt-oss-120b" },
      ],
    });

    expect(result.servedBy.model).toBe("openai/gpt-oss-120b");
    expect(result.attempts[0].error).toMatch(/too large/i);
  });
});
