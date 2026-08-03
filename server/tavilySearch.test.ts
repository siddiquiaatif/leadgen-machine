import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { hasTavilyKey, tavilySearch, TavilyKeyMissingError } from "./tavilySearch";

/**
 * Every test here mocks `fetch`. Tavily's free tier is 1,000 credits/month and a
 * test suite runs far more often than that budget tolerates, so the recorded
 * response shape below (captured from one live probe, see
 * docs/ai-provider-findings.md) is what we assert against.
 */
const recordedResponse = {
  query: "Balaji Wafers founder and current directors",
  follow_up_questions: null,
  answer:
    "Balaji Wafers was founded by the three Virani brothers — Chandubhai, Bhikhubhai and Kanubhai.",
  images: [],
  results: [
    {
      url: "https://en.wikipedia.org/wiki/Balaji_Wafers",
      title: "Balaji Wafers - Wikipedia",
      content: "Balaji Wafers is an Indian snack food company founded in 1982.",
      score: 0.93,
    },
    {
      url: "https://www.zaubacorp.com/company/BALAJI-WAFERS",
      title: "Balaji Wafers Private Limited",
      content: "Directors are Chandubhai Virani, Bhikhubhai Virani.",
      score: 0.81,
    },
  ],
  response_time: 2.58,
};

const mockFetch = (body: unknown, init: { ok?: boolean; status?: number } = {}) => {
  const fn = vi.fn().mockResolvedValue({
    ok: init.ok ?? true,
    status: init.status ?? 200,
    statusText: init.ok === false ? "Unauthorized" : "OK",
    json: async () => body,
    text: async () => JSON.stringify(body),
  });
  vi.stubGlobal("fetch", fn);
  return fn;
};

describe("tavilySearch", () => {
  beforeEach(() => {
    process.env.TAVILY_API_KEY = "tvly-test-key";
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("throws a named error when the key is missing, so the caller can say 'not configured' rather than 'search failed'", async () => {
    delete process.env.TAVILY_API_KEY;
    const fetchSpy = mockFetch(recordedResponse);

    await expect(tavilySearch("anything")).rejects.toBeInstanceOf(TavilyKeyMissingError);
    // The important half: no network call and therefore no credit risk.
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("treats a blank key the same as an absent one", () => {
    process.env.TAVILY_API_KEY = "   ";
    expect(hasTavilyKey()).toBe(false);
  });

  it("parses the recorded response into hits and an answer", async () => {
    mockFetch(recordedResponse);

    const outcome = await tavilySearch("Balaji Wafers founder and current directors");

    expect(outcome.answer).toContain("Virani");
    expect(outcome.hits).toHaveLength(2);
    expect(outcome.hits[0]).toMatchObject({
      url: "https://en.wikipedia.org/wiki/Balaji_Wafers",
      title: "Balaji Wafers - Wikipedia",
      score: 0.93,
    });
  });

  it("drops results with empty content instead of passing blank sources into a prompt", async () => {
    mockFetch({
      ...recordedResponse,
      results: [
        ...recordedResponse.results,
        { url: "https://example.com/dead", title: "Dead page", content: "   " },
        { title: "No url at all", content: "orphan text" },
      ],
    });

    const outcome = await tavilySearch("q");

    expect(outcome.hits).toHaveLength(2);
    expect(outcome.hits.map(h => h.url)).not.toContain("https://example.com/dead");
  });

  it("charges 1 credit for basic depth and 2 for advanced", async () => {
    mockFetch(recordedResponse);
    expect((await tavilySearch("q")).creditsUsed).toBe(1);

    mockFetch(recordedResponse);
    expect((await tavilySearch("q", { depth: "advanced" })).creditsUsed).toBe(2);
  });

  it("defaults to basic depth so the expensive mode is never reached by accident", async () => {
    const fetchSpy = mockFetch(recordedResponse);

    await tavilySearch("q");

    const body = JSON.parse(fetchSpy.mock.calls[0][1].body as string);
    expect(body.search_depth).toBe("basic");
  });

  it("surfaces the HTTP status when Tavily rejects the call", async () => {
    mockFetch({ detail: "invalid api key" }, { ok: false, status: 401 });

    await expect(tavilySearch("q")).rejects.toThrow(/401/);
  });
});
