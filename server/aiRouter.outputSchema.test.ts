/**
 * `outputSchema` and `responseFormat` carry the SAME information in DIFFERENT
 * shapes, per `server/_core/llm.ts`:
 *
 *   responseFormat: { type: "json_schema", json_schema: { name, schema, strict } }
 *   outputSchema:   { name, schema, strict }                    ← flat
 *
 * The router used to assume the nested form for both. A caller using the flat
 * (type-correct) form therefore had `strict: true` ignored — so a rung with no
 * schema support was treated as eligible — and got the flat object serialised
 * straight into `response_format`, which providers reject.
 *
 * Found by type-checking the specs: the old test asserted the nested shape under
 * `outputSchema`, i.e. it pinned the bug instead of the contract.
 */

import { beforeEach, describe, expect, it, vi } from "vitest";
import { invokeAI } from "./aiRouter";
import { __resetThrottle } from "./aiThrottle";

const FLAT_STRICT = {
  name: "lead",
  schema: {
    type: "object",
    properties: { email: { type: "string" } },
    required: ["email"],
  },
  strict: true,
};

const okJson = (payload: unknown) =>
  new Response(
    JSON.stringify({
      choices: [
        { message: { content: JSON.stringify(payload) }, finish_reason: "stop" },
      ],
      usage: { total_tokens: 12 },
    }),
    { status: 200 }
  );

describe("flat outputSchema is honoured like a nested responseFormat", () => {
  beforeEach(() => {
    __resetThrottle();
    vi.restoreAllMocks();
    process.env.GROQ_API_KEY = "gsk-test";
  });

  it("wraps a flat schema into the nested response_format sent on the wire", async () => {
    const bodies: Array<Record<string, unknown>> = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_u: string, init?: RequestInit) => {
        bodies.push(JSON.parse(String(init?.body ?? "{}")));
        return okJson({ email: "a@b.com" });
      })
    );

    await invokeAI({
      task: "extraction",
      messages: [{ role: "user", content: "hi" }],
      outputSchema: FLAT_STRICT,
      routes: [{ provider: "groq", model: "openai/gpt-oss-120b" }],
    });

    expect(bodies).toHaveLength(1);
    // Must be wrapped, not passed through flat.
    expect(bodies[0].response_format).toEqual({
      type: "json_schema",
      json_schema: FLAT_STRICT,
    });
  });

  it("gates capability on a flat schema, skipping a rung that cannot honour it", async () => {
    const models: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_u: string, init?: RequestInit) => {
        const body = JSON.parse(String(init?.body ?? "{}"));
        models.push(body.model);
        return okJson({ email: "a@b.com" });
      })
    );

    const result = await invokeAI({
      task: "extraction",
      messages: [{ role: "user", content: "hi" }],
      outputSchema: FLAT_STRICT,
      routes: [
        // Registered as NOT honouring strict schemas.
        { provider: "groq", model: "llama-3.3-70b-versatile" },
        { provider: "groq", model: "openai/gpt-oss-120b" },
      ],
    });

    // The incapable rung must never be dialled at all.
    expect(models).toEqual(["openai/gpt-oss-120b"]);
    expect(result.servedBy.model).toBe("openai/gpt-oss-120b");
  });

  it("still enforces the required keys declared by a flat schema", async () => {
    // Answer 200 but omit the required `email`: the post-flight shape check must
    // reject it rather than hand malformed data downstream.
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => okJson({ phone: "123" }))
    );

    await expect(
      invokeAI({
        task: "extraction",
        messages: [{ role: "user", content: "hi" }],
        outputSchema: FLAT_STRICT,
        routes: [{ provider: "groq", model: "openai/gpt-oss-120b" }],
      })
    ).rejects.toThrow(/All AI providers unavailable/);
  });
});
