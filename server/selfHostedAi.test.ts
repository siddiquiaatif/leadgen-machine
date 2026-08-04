import { describe, expect, it, vi, afterEach } from "vitest";

const getSetting = vi.fn();
vi.mock("./db", () => ({ getSetting: (k: string) => getSetting(k) }));

import {
  AI_BASE_URL_SETTING,
  AI_MODEL_SETTING,
  DEFAULT_AI_BASE_URL,
  DEFAULT_AI_MODEL,
  LEG_LABEL,
  LOCAL_AI_UNREACHABLE,
  formatSearchResults,
  getAiConfig,
  legEndpoint,
  ollamaChat,
  parseLocalAiJson,
  runSearchQueries,
  searchUrl,
  searxngSearch,
  stripThinkBlock,
  testConnection,
} from "./selfHostedAi";

afterEach(() => {
  vi.unstubAllGlobals();
  getSetting.mockReset();
});

function jsonResponse(body: unknown, ok = true, status = 200) {
  return { ok, status, json: async () => body } as unknown as Response;
}

/**
 * Ollama's NATIVE /api/chat reply shape.
 *
 * `ollamaChat` was moved off the OpenAI-compatible route (`/v1/chat/completions`,
 * `{choices:[...]}`) because only the native route honours `think:false`. Stubbing
 * the old shape yields undefined content, which surfaces as the misleading
 * "empty content" error rather than an obvious shape mismatch.
 */
function nativeChatResponse(content: string) {
  return jsonResponse({ message: { role: "assistant", content }, done_reason: "stop" });
}

describe("getAiConfig", () => {
  it("falls back to the built-in defaults when nothing is stored", async () => {
    getSetting.mockResolvedValue(undefined);
    await expect(getAiConfig()).resolves.toEqual({
      baseUrl: DEFAULT_AI_BASE_URL,
      model: DEFAULT_AI_MODEL,
    });
  });

  it("prefers stored settings and trims a trailing slash", async () => {
    getSetting.mockImplementation(async (key: string) => {
      if (key === AI_BASE_URL_SETTING) return { settingValue: "https://new.ngrok-free.app/" };
      if (key === AI_MODEL_SETTING) return { settingValue: "llama3.1:8b" };
      return undefined;
    });
    await expect(getAiConfig()).resolves.toEqual({
      baseUrl: "https://new.ngrok-free.app",
      model: "llama3.1:8b",
    });
  });

  it("ignores blank stored values instead of pointing at an empty host", async () => {
    getSetting.mockResolvedValue({ settingValue: "   " });
    await expect(getAiConfig()).resolves.toEqual({
      baseUrl: DEFAULT_AI_BASE_URL,
      model: DEFAULT_AI_MODEL,
    });
  });

  it("does not report the stack as broken when the settings read fails", async () => {
    getSetting.mockRejectedValue(new Error("db down"));
    await expect(getAiConfig()).resolves.toEqual({
      baseUrl: DEFAULT_AI_BASE_URL,
      model: DEFAULT_AI_MODEL,
    });
  });
});

describe("searchUrl", () => {
  it("builds an encoded JSON-format SearXNG query", () => {
    const url = searchUrl("https://host.test/", "acme corp & co");
    expect(url).toBe("https://host.test/search/search?q=acme%20corp%20%26%20co&format=json");
  });
});

describe("searxngSearch", () => {
  it("normalizes results, drops entries without a URL and caps the count", async () => {
    vi.stubGlobal("fetch", vi.fn(async () =>
      jsonResponse({
        results: [
          { title: " A ", url: " https://a.test ", content: " snippet " },
          { title: "no url" },
          ...Array.from({ length: 9 }, (_, i) => ({ title: `T${i}`, url: `https://x${i}.test` })),
        ],
      }),
    ));
    const results = await searxngSearch("https://host.test", "acme");
    expect(results).toHaveLength(5);
    expect(results[0]).toEqual({ title: "A", url: "https://a.test", content: "snippet" });
    expect(results.every(r => r.url.length > 0)).toBe(true);
  });

  it("raises the tunnel message on a non-200 response", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse({}, false, 502)));
    await expect(searxngSearch("https://host.test", "acme")).rejects.toThrow(LOCAL_AI_UNREACHABLE);
  });

  it("raises the tunnel message when the body is not JSON (ngrok HTML page)", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => {
        throw new Error("Unexpected token <");
      },
    } as unknown as Response)));
    await expect(searxngSearch("https://host.test", "acme")).rejects.toThrow(LOCAL_AI_UNREACHABLE);
  });
});

describe("runSearchQueries", () => {
  it("dedupes by URL across queries", async () => {
    vi.stubGlobal("fetch", vi.fn(async () =>
      jsonResponse({ results: [{ title: "A", url: "https://a.test", content: "x" }] }),
    ));
    const merged = await runSearchQueries("https://host.test", ["one", "two", "three"]);
    expect(merged).toHaveLength(1);
  });

  it("throws only when every query fails", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => {
      throw new Error("ECONNREFUSED");
    }));
    await expect(runSearchQueries("https://host.test", ["a", "b"])).rejects.toThrow(
      LOCAL_AI_UNREACHABLE,
    );
  });

  it("skips blank queries without treating them as failures", async () => {
    const fetchMock = vi.fn(async () => jsonResponse({ results: [] }));
    vi.stubGlobal("fetch", fetchMock);
    await expect(runSearchQueries("https://host.test", ["  ", ""])).resolves.toEqual([]);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("stripThinkBlock", () => {
  it("removes a complete think block", () => {
    expect(stripThinkBlock("<think>reasoning</think>answer")).toBe("answer");
  });

  it("removes repeated blocks", () => {
    expect(stripThinkBlock("<think>a</think>x<think>b</think>y")).toBe("xy");
  });

  it("drops an unterminated block truncated by the token limit", () => {
    expect(stripThinkBlock("partial<think>never closed")).toBe("partial");
  });

  it("leaves plain text untouched", () => {
    expect(stripThinkBlock('{"a":1}')).toBe('{"a":1}');
  });
});

describe("parseLocalAiJson", () => {
  it("parses a bare object", () => {
    expect(parseLocalAiJson<{ a: number }>('{"a":1}')).toEqual({ a: 1 });
  });

  it("parses through think block, fences and trailing prose", () => {
    const text = '<think>hmm</think>\n```json\n{"a":1}\n```\nHope that helps!';
    expect(parseLocalAiJson<{ a: number }>(text)).toEqual({ a: 1 });
  });

  it("returns null for a refusal with no JSON at all", () => {
    expect(parseLocalAiJson("I cannot help with that.")).toBeNull();
  });

  it("returns null for truncated JSON rather than a partial object", () => {
    expect(parseLocalAiJson('{"a": "unclosed')).toBeNull();
  });
});

describe("formatSearchResults", () => {
  it("numbers results and keeps the URL for grounding", () => {
    const text = formatSearchResults([
      { title: "Acme", url: "https://acme.test", content: "Acme builds things" },
      { title: "", url: "https://b.test", content: "" },
    ]);
    expect(text).toContain("[1] Acme");
    expect(text).toContain("URL: https://acme.test");
    expect(text).toContain("[2] (untitled)");
  });

  it("returns an empty string for no results", () => {
    expect(formatSearchResults([])).toBe("");
  });
});

describe("per-leg failure reporting", () => {
  it("names the search leg and its endpoint when search fails", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse({}, false, 404)));
    await expect(searxngSearch("https://host.test", "acme")).rejects.toThrow(
      /SearXNG web search \(https:\/\/host\.test\/search\/search\)/,
    );
  });

  it("names the model leg and its endpoint when the model fails", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse({}, false, 404)));
    await expect(ollamaChat("https://host.test", "qwen3:8b", [])).rejects.toThrow(
      /Ollama model \(https:\/\/host\.test\/ollama\/api\/chat\)/,
    );
  });

  it("still carries the base unreachable sentence so existing copy stays true", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse({}, false, 404)));
    await expect(ollamaChat("https://host.test", "m", [])).rejects.toThrow(LOCAL_AI_UNREACHABLE);
  });

  it("keeps the two legs distinguishable so one message cannot be mistaken for the other", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse({}, false, 404)));
    const searchErr = await searxngSearch("https://host.test", "q").catch(e => e as Error);
    const modelErr = await ollamaChat("https://host.test", "m", []).catch(e => e as Error);
    expect(searchErr.message).not.toBe(modelErr.message);
    expect(searchErr.message).toContain(LEG_LABEL.search);
    expect(modelErr.message).toContain(LEG_LABEL.model);
  });
});

describe("legEndpoint", () => {
  it("builds both endpoints from one base URL, tolerating a trailing slash", () => {
    expect(legEndpoint("https://host.test/", "search")).toBe("https://host.test/search/search");
    expect(legEndpoint("https://host.test", "model")).toBe(
      "https://host.test/ollama/api/chat",
    );
  });
});

describe("testConnection", () => {
  it("reports both legs OK when the stack answers", async () => {
    getSetting.mockResolvedValue(undefined);
    vi.stubGlobal("fetch", vi.fn(async (url: string) =>
      String(url).includes("/search/search")
        ? jsonResponse({ results: [{ title: "A", url: "https://a.test", content: "x" }] })
        : nativeChatResponse("OK"),
    ));
    const report = await testConnection();
    expect(report.ok).toBe(true);
    expect(report.legs.map(l => l.leg)).toEqual(["search", "model"]);
    expect(report.legs.every(l => l.ok)).toBe(true);
  });

  it("isolates a dead model route while search still works", async () => {
    getSetting.mockResolvedValue(undefined);
    vi.stubGlobal("fetch", vi.fn(async (url: string) =>
      String(url).includes("/search/search")
        ? jsonResponse({ results: [] })
        : jsonResponse({}, false, 404),
    ));
    const report = await testConnection();
    expect(report.ok).toBe(false);
    const search = report.legs.find(l => l.leg === "search")!;
    const model = report.legs.find(l => l.leg === "model")!;
    expect(search.ok).toBe(true);
    expect(model.ok).toBe(false);
    // The HTTP status must survive into the detail: an ngrok "offline" page is a
    // 404, and that number is what makes the case diagnosable.
    expect(model.detail).toContain("404");
  });

  it("reports both legs down without throwing, so the UI can render the diagnosis", async () => {
    getSetting.mockResolvedValue(undefined);
    vi.stubGlobal("fetch", vi.fn(async () => {
      throw new Error("ENOTFOUND");
    }));
    const report = await testConnection();
    expect(report.ok).toBe(false);
    expect(report.legs.every(l => !l.ok)).toBe(true);
  });

  it("probes the stored tunnel URL and model, not the defaults", async () => {
    getSetting.mockImplementation(async (key: string) => {
      if (key === AI_BASE_URL_SETTING) return { settingValue: "https://other.test" };
      if (key === AI_MODEL_SETTING) return { settingValue: "llama3.1:8b" };
      return undefined;
    });
    const fetchMock = vi.fn(async (url: string) =>
      String(url).includes("/search/search")
        ? jsonResponse({ results: [] })
        : nativeChatResponse("OK"),
    );
    vi.stubGlobal("fetch", fetchMock);
    const report = await testConnection();
    expect(report.baseUrl).toBe("https://other.test");
    expect(report.model).toBe("llama3.1:8b");
    expect(fetchMock.mock.calls.every(c => String(c[0]).startsWith("https://other.test"))).toBe(true);
    expect(report.baseUrl).not.toBe(DEFAULT_AI_BASE_URL);
    expect(report.model).not.toBe(DEFAULT_AI_MODEL);
  });

  it("strips the think block out of the model's probe reply", async () => {
    getSetting.mockResolvedValue(undefined);
    vi.stubGlobal("fetch", vi.fn(async (url: string) =>
      String(url).includes("/search/search")
        ? jsonResponse({ results: [] })
        : nativeChatResponse("<think>hmm</think>OK"),
    ));
    const report = await testConnection();
    const model = report.legs.find(l => l.leg === "model")!;
    expect(model.detail).toContain("OK");
    expect(model.detail).not.toContain("<think>");
  });
});
