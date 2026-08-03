/**
 * Regression cover for the 03 Aug 2026 "Generate with AI" failure.
 *
 * A provider returned HTTP 200, `finish_reason: "stop"`, and a markdown table
 * for a request carrying a strict JSON schema. Every transport signal said
 * success, so the router returned it and the caller threw a generic error at
 * the user. These tests pin the two behaviours that prevent a repeat: the
 * registry must not offer the non-compliant slug for schema work, and the
 * router must treat a wrong-shaped 200 as this rung's failure and move on.
 *
 * All calls are mocked — no provider traffic, no credits.
 */
import { describe, expect, it, vi, beforeEach } from "vitest";

vi.mock("./aiRoutePreferences", () => ({
  currentRoutes: vi.fn(async () => {
    throw new Error("no persisted preference");
  }),
}));

const invokeLLMMock = vi.fn();
vi.mock("./_core/llm", () => ({ invokeLLM: (...a: unknown[]) => invokeLLMMock(...a) }));

import { adaptRequest, invokeAI } from "./aiRouter";
import { DEFAULT_ROUTES, getModel, getProvider } from "./aiProviders";

const SCHEMA = {
  type: "json_schema" as const,
  json_schema: {
    name: "product_details",
    strict: true,
    schema: {
      type: "object",
      properties: {
        description: { type: "string" },
        valueProposition: { type: "string" },
      },
      required: ["description", "valueProposition"],
      additionalProperties: false,
    },
  },
};

const MARKDOWN_TABLE =
  "**Lead-Generation Tool – Field Set for “LoadGo”**\n\n| # | Field | Purpose |\n|---|---|---|\n| 1 | Company Name | Acme |";

const GOOD_JSON = JSON.stringify({
  description: "LoadGo is a freight matching platform.",
  valueProposition: "Cut empty miles with automated load matching.",
});

describe("registry: schema compliance is claimed only where verified", () => {
  it("does not advertise strict schema support for the slug that ignores it", () => {
    const model = getModel("openrouter", "openai/gpt-oss-20b:free");
    expect(model).toBeDefined();
    expect(model!.capabilities.strictSchema).toBe(false);
  });

  it("keeps the non-compliant slug out of the extraction chain", () => {
    const inChain = DEFAULT_ROUTES.extraction.some(
      r => r.provider === "openrouter" && r.model === "openai/gpt-oss-20b:free"
    );
    expect(inChain).toBe(false);
  });

  it("skips the non-compliant slug when a strict schema is requested", () => {
    const provider = getProvider("openrouter")!;
    const model = getModel("openrouter", "openai/gpt-oss-20b:free")!;
    const adapted = adaptRequest(
      { task: "extraction", messages: [], response_format: SCHEMA } as never,
      provider,
      model
    );
    expect(adapted).toBeNull();
  });

  it("still allows that slug for prose work with no schema", () => {
    const provider = getProvider("openrouter")!;
    const model = getModel("openrouter", "openai/gpt-oss-20b:free")!;
    const adapted = adaptRequest(
      { task: "extraction", messages: [] } as never,
      provider,
      model
    );
    expect(adapted).not.toBeNull();
  });
});

describe("router: a wrong-shaped 200 fails over instead of being returned", () => {
  beforeEach(() => {
    invokeLLMMock.mockReset();
    vi.unstubAllGlobals();
  });

  it("moves to the next rung when a provider ignores the schema", async () => {
    invokeLLMMock
      .mockResolvedValueOnce({
        choices: [{ finish_reason: "stop", message: { role: "assistant", content: MARKDOWN_TABLE } }],
        usage: { total_tokens: 858 },
      })
      .mockResolvedValueOnce({
        choices: [{ finish_reason: "stop", message: { role: "assistant", content: GOOD_JSON } }],
        usage: { total_tokens: 300 },
      });

    const result = await invokeAI({
      task: "extraction",
      messages: [{ role: "user", content: "LoadGo" }],
      response_format: SCHEMA,
      routes: [
        { provider: "manus", model: "gemini-3-flash-preview" },
        { provider: "manus", model: "gemini-3-flash-preview" },
      ],
    } as never);

    expect(invokeLLMMock).toHaveBeenCalledTimes(2);
    expect(result.choices[0].message.content).toBe(GOOD_JSON);
    expect(result.attempts.map(a => a.error).join(" ")).toMatch(/not parseable JSON/i);
  });

  it("fails over when JSON parses but required fields are missing", async () => {
    invokeLLMMock
      .mockResolvedValueOnce({
        choices: [
          {
            finish_reason: "stop",
            message: { role: "assistant", content: JSON.stringify({ description: "only one field" }) },
          },
        ],
      })
      .mockResolvedValueOnce({
        choices: [{ finish_reason: "stop", message: { role: "assistant", content: GOOD_JSON } }],
      });

    const result = await invokeAI({
      task: "extraction",
      messages: [{ role: "user", content: "LoadGo" }],
      response_format: SCHEMA,
      routes: [
        { provider: "manus", model: "gemini-3-flash-preview" },
        { provider: "manus", model: "gemini-3-flash-preview" },
      ],
    } as never);

    expect(result.choices[0].message.content).toBe(GOOD_JSON);
    expect(result.attempts[0].error).toMatch(/omitted required schema fields: valueProposition/);
  });

  it("does not second-guess responses when no strict schema was requested", async () => {
    invokeLLMMock.mockResolvedValueOnce({
      choices: [{ finish_reason: "stop", message: { role: "assistant", content: MARKDOWN_TABLE } }],
    });

    const result = await invokeAI({
      task: "research",
      messages: [{ role: "user", content: "LoadGo" }],
      routes: [{ provider: "manus", model: "gemini-3-flash-preview" }],
    } as never);

    expect(invokeLLMMock).toHaveBeenCalledTimes(1);
    expect(result.choices[0].message.content).toBe(MARKDOWN_TABLE);
    expect(result.attempts).toHaveLength(0);
  });

  it("reports every rung's reason when all of them fail the schema", async () => {
    invokeLLMMock.mockResolvedValue({
      choices: [{ finish_reason: "stop", message: { role: "assistant", content: MARKDOWN_TABLE } }],
    });

    await expect(
      invokeAI({
        task: "extraction",
        messages: [{ role: "user", content: "LoadGo" }],
        response_format: SCHEMA,
        routes: [{ provider: "manus", model: "gemini-3-flash-preview" }],
      } as never)
    ).rejects.toThrow(/not parseable JSON/i);
  });
});
