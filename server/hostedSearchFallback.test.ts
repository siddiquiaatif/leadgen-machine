/**
 * Tests for the Jina Reader-based search in `runSearchQueries`.
 *
 * SearXNG and Tavily have been removed. Jina Reader (r.jina.ai) is now the sole
 * search path. These tests verify the Jina-based grounding behaviour:
 *   - deduplication across searchViaJina + groundCompanyViaJina
 *   - graceful degradation when Jina is unreachable
 *   - correct engine label in citeSources
 */
import { describe, expect, it, vi, afterEach, beforeEach } from "vitest";

const getSetting = vi.fn();
vi.mock("./db", () => ({ getSetting: (k: string) => getSetting(k) }));

import { runSearchQueries, getLastSearchEngine } from "./selfHostedAi";
import { citeSources } from "./localAiJson";

const BASE = "https://host.test";
const QUERIES = ["acme corp", "acme corp site:acme.com"];

afterEach(() => {
  vi.unstubAllGlobals();
  getSetting.mockReset();
});

beforeEach(() => {
  getSetting.mockResolvedValue(undefined);
});

function jinaMarkdown(urls: string[]): string {
  return urls
    .map(
      u =>
        `## [Title for ${u}](${u})\nSnippet for ${u}. This is a longer snippet to ensure the content length exceeds the minimum useful-page threshold enforced by jinaFetch, which discards suspiciously short bodies because they usually indicate an anti-bot interstitial rather than a real page. Real company pages carry navigation, headings, body copy and a footer, so several hundred characters is the realistic floor for anything worth handing to the model. This filler exists purely to make the stub representative of that reality.`,
    )
    .join("\n\n");
}

function jinaOk(urls: string[]): Response {
  return { ok: true, status: 200, text: async () => jinaMarkdown(urls) } as unknown as Response;
}

function jinaFail(): Response {
  return { ok: false, status: 503, text: async () => "Service Unavailable" } as unknown as Response;
}

describe("runSearchQueries Jina-based grounding", () => {
  it("returns results when Jina answers", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => jinaOk(["https://a.example"])));
    const results = await runSearchQueries(BASE, QUERIES);
    expect(results.length).toBeGreaterThan(0);
  });

  it("dedupes results by URL across both search strategies", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => jinaOk(["https://same.example"])));
    const results = await runSearchQueries(BASE, QUERIES);
    const urls = results.map(r => r.url);
    const unique = new Set(urls);
    expect(unique.size).toBe(urls.length);
  });

  it("returns empty array gracefully when Jina is unreachable", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => {
      throw new Error("ECONNREFUSED");
    }));
    const results = await runSearchQueries(BASE, QUERIES);
    expect(results).toEqual([]);
  });

  it("returns empty array gracefully when Jina returns non-200", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => jinaFail()));
    const results = await runSearchQueries(BASE, QUERIES);
    expect(results).toEqual([]);
  });

  it("returns empty array for blank queries without calling fetch", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const results = await runSearchQueries(BASE, ["", "   "]);
    expect(results).toEqual([]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("records 'jina' as the engine after a successful search", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => jinaOk(["https://a.example"])));
    await runSearchQueries(BASE, QUERIES);
    expect(getLastSearchEngine()).toBe("jina");
  });

  it("records 'jina' as the engine even when results are empty", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => {
      throw new Error("network error");
    }));
    await runSearchQueries(BASE, QUERIES);
    expect(getLastSearchEngine()).toBe("jina");
  });
});

describe("citeSources engine provenance", () => {
  const chosen = [{ title: "Acme", url: "https://acme.com", content: "c" }];

  it("labels citations as 'Jina web search' when engine is jina", () => {
    expect(citeSources(chosen, chosen, "jina")).toContain("via Jina web search");
  });

  it("labels citations as 'hosted web search' when engine is hosted", () => {
    expect(citeSources(chosen, chosen, "hosted")).toContain("via hosted web search");
  });

  it("does not contain 'self-hosted search' or 'SearXNG' in any label", () => {
    expect(citeSources(chosen, chosen, "jina")).not.toContain("self-hosted");
    expect(citeSources(chosen, chosen, "jina")).not.toContain("SearXNG");
    expect(citeSources(chosen, chosen, "hosted")).not.toContain("self-hosted");
  });

  it("returns empty string when no results were chosen", () => {
    expect(citeSources([], [], "jina")).toBe("");
  });

  it("uses getLastSearchEngine() as default when no engine arg is passed", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => jinaOk(["https://a.example"])));
    const results = await runSearchQueries(BASE, QUERIES);
    const citation = citeSources(results, results);
    expect(citation).toContain("via Jina web search");
  });
});
