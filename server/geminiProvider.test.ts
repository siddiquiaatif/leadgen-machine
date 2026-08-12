import { afterEach, describe, expect, it } from "vitest";
import {
  GEMINI_MODELS,
  GeminiExhaustedError,
  buildGeminiPayload,
  invokeGemini,
} from "./geminiProvider";

const originalKey = process.env.GEMINI_API_KEY;

afterEach(() => {
  if (originalKey === undefined) delete process.env.GEMINI_API_KEY;
  else process.env.GEMINI_API_KEY = originalKey;
});

function response(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

describe("Gemini-only provider", () => {
  it("strips unsupported web_search without ever enabling paid Google grounding", () => {
    const { payload, webSearchStripped } = buildGeminiPayload(
      {
        messages: [{ role: "user", content: "Research Acme" }],
        tools: [{ type: "web_search" } as never],
        response_format: {
          type: "json_schema",
          json_schema: {
            name: "answer",
            schema: { type: "object", properties: {} },
          },
        },
      },
      GEMINI_MODELS[0],
    );

    const serialized = JSON.stringify(payload);
    expect(webSearchStripped).toBe(true);
    expect(payload).not.toHaveProperty("tools");
    expect(payload).not.toHaveProperty("tool_config");
    expect(serialized).not.toContain("web_search");
    expect(serialized).not.toContain("google_search");
    expect(payload.response_format).toEqual({ type: "json_object" });
  });

  it("walks to the next Gemini model when a single model's free-tier quota is exhausted", async () => {
    process.env.GEMINI_API_KEY = "test-key";
    const calls: Array<Record<string, unknown>> = [];
    const fakeFetch: typeof fetch = async (_url, init) => {
      calls.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
      if (calls.length === 1) {
        return response({ error: { message: "quota exceeded" } }, 429);
      }
      return response({
        id: "gemini-test",
        created: 1,
        model: GEMINI_MODELS[1],
        choices: [{ index: 0, message: { role: "assistant", content: "OK" }, finish_reason: "stop" }],
      });
    };

    const result = await invokeGemini(
      { messages: [{ role: "user", content: "reply OK" }] },
      fakeFetch,
    );

    expect(calls).toHaveLength(2);
    expect(calls[0].model).toBe(GEMINI_MODELS[0]);
    expect(calls[1].model).toBe(GEMINI_MODELS[1]);
    expect(result.servedBy).toBe(GEMINI_MODELS[1]);
    expect(result.choices[0]?.message.content).toBe("OK");
  });

  it("reports Gemini capacity honestly only after every model rejects", async () => {
    process.env.GEMINI_API_KEY = "test-key";
    let calls = 0;
    const alwaysQuota: typeof fetch = async () => {
      calls += 1;
      return response({ error: { message: "quota exceeded" } }, 429);
    };

    await expect(
      invokeGemini({ messages: [{ role: "user", content: "hello" }] }, alwaysQuota),
    ).rejects.toBeInstanceOf(GeminiExhaustedError);
    expect(calls).toBe(GEMINI_MODELS.length);
  });
});
