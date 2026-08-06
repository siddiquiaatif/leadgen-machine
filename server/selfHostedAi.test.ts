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

function jinaTextResponse(markdown: string) {
  return { ok: true, status: 200, text: async () => markdown } as unknown as Response;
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
  it("builds an encoded JSON-format search query URL (legacy SearXNG shape kept for compat)", () => {
    const url = searchUrl("https://host.test/", "acme corp & co");
    expect(url).toBe("https://host.test/search/search?q=acme%20corp%20%26%20co&format=json");
  });
});

describe("runSearchQueries (Jina-based)", () => {
  it("returns empty array for blank queries without calling fetch", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const results = await runSearchQueries("https://host.test", ["  ", ""]);
    expect(results).toEqual([]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("dedupes results by URL across both Jina strategies", async () => {
    // Both searchViaJina and groundCompanyViaJina may return the same URL.
    vi.stubGlobal("fetch", vi.fn(async () =>
      jinaTextResponse("## [Acme Corp](https://acme.test)\nSnippet about Acme."),
    ));
    const results = await runSearchQueries("https://host.test", ["acme corp"]);
    const urls = results.map(r => r.url);
    const unique = new Set(urls);
    expect(unique.size).toBe(urls.length);
  });

  it("returns empty array gracefully when all Jina fetches fail", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => {
      throw new Error("network error");
    }));
    const results = await runSearchQueries("https://host.test", ["acme"]);
    expect(results).toEqual([]);
  });

  it("returns empty array for empty query list", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const results = await runSearchQueries("https://host.test", []);
    expect(results).toEqual([]);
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
  it("names the search leg as Jina web search in LEG_LABEL", () => {
    expect(LEG_LABEL.search).toBe("Jina web search");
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

  it("model leg label is distinct from search leg label", () => {
    expect(LEG_LABEL.search).not.toBe(LEG_LABEL.model);
    expect(LEG_LABEL.search).toContain("Jina");
    expect(LEG_LABEL.model).toContain("Ollama");
  });
});

describe("legEndpoint", () => {
  it("returns r.jina.ai for search leg regardless of base URL", () => {
    expect(legEndpoint("https://host.test/", "search")).toBe("https://r.jina.ai");
    expect(legEndpoint("https://other.test", "search")).toBe("https://r.jina.ai");
  });

  it("builds model endpoint from base URL, tolerating a trailing slash", () => {
    expect(legEndpoint("https://host.test/", "model")).toBe("https://host.test/ollama/api/chat");
    expect(legEndpoint("https://host.test", "model")).toBe("https://host.test/ollama/api/chat");
  });
});

describe("testConnection", () => {
  it("reports both legs OK when the stack answers", async () => {
    getSetting.mockResolvedValue(undefined);
    vi.stubGlobal("fetch", vi.fn(async (url: string) =>
      String(url).includes("r.jina.ai") || String(url).includes("bing.com") || String(url).includes("wikipedia.org") || String(url).includes("datanyze.com") || String(url).includes("tracxn.com")
        ? jinaTextResponse("## [A](https://a.test)\nSnippet.")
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
      String(url).includes("ollama")
        ? jsonResponse({}, false, 404)
        : jinaTextResponse(""),
    ));
    const report = await testConnection();
    expect(report.ok).toBe(false);
    const search = report.legs.find(l => l.leg === "search")!;
    const model = report.legs.find(l => l.leg === "model")!;
    expect(search.ok).toBe(true);
    expect(model.ok).toBe(false);
    expect(model.detail).toContain("404");
  });

  it("reports model leg down without throwing, so the UI can render the diagnosis", async () => {
    // Note: Jina Reader gracefully degrades to empty results rather than throwing,
    // so the search leg is always reported as ok=true (with 0 results).
    // Only the Ollama model leg can report ok=false.
    getSetting.mockResolvedValue(undefined);
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      if (String(url).includes("ollama")) throw new Error("ENOTFOUND");
      return jinaTextResponse("");
    }));
    const report = await testConnection();
    expect(report.ok).toBe(false);
    const search = report.legs.find(l => l.leg === "search")!;
    const model = report.legs.find(l => l.leg === "model")!;
    expect(search.ok).toBe(true); // Jina degrades gracefully
    expect(model.ok).toBe(false);
  });

  it("probes the stored tunnel URL and model, not the defaults", async () => {
    getSetting.mockImplementation(async (key: string) => {
      if (key === AI_BASE_URL_SETTING) return { settingValue: "https://other.test" };
      if (key === AI_MODEL_SETTING) return { settingValue: "llama3.1:8b" };
      return undefined;
    });
    const fetchMock = vi.fn(async (url: string) =>
      String(url).includes("ollama")
        ? nativeChatResponse("OK")
        : jinaTextResponse(""),
    );
    vi.stubGlobal("fetch", fetchMock);
    const report = await testConnection();
    expect(report.baseUrl).toBe("https://other.test");
    expect(report.model).toBe("llama3.1:8b");
    expect(report.baseUrl).not.toBe(DEFAULT_AI_BASE_URL);
    expect(report.model).not.toBe(DEFAULT_AI_MODEL);
  });

  it("strips the think block out of the model's probe reply", async () => {
    getSetting.mockResolvedValue(undefined);
    vi.stubGlobal("fetch", vi.fn(async (url: string) =>
      String(url).includes("ollama")
        ? nativeChatResponse("<think>hmm</think>OK")
        : jinaTextResponse(""),
    ));
    const report = await testConnection();
    const model = report.legs.find(l => l.leg === "model")!;
    expect(model.detail).toContain("OK");
    expect(model.detail).not.toContain("<think>");
  });
});
