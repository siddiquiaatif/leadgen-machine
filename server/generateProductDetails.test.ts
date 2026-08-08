/**
 * Tests for generateProductDetails.
 *
 * The self-hosted / Ollama path has been removed from the app. All tests now
 * run against the Groq or OpenRouter path (the two free hosted providers).
 */
import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";

const { getSetting } = vi.hoisted(() => ({ getSetting: vi.fn() }));

vi.mock("./db", () => ({
  logActivity: vi.fn().mockResolvedValue(undefined),
  getSetting,
  setSetting: vi.fn().mockResolvedValue(undefined),
  recordLlmUsage: vi.fn().mockResolvedValue(undefined),
}));
// Guards the "no paid fallback" requirement: the built-in LLM module is mocked
// with a spy that must never be called by this code path.
vi.mock("./_core/llm", () => ({ invokeLLM: vi.fn() }));

import { invokeLLM } from "./_core/llm";
import { generateProductDetails, productResearchQueries } from "./aiEngine";
import { AI_PROVIDER_SETTING } from "./aiProvider";
import {
  MAX_SNIPPETS_FOR_MODEL,
  hostOf,
  productDomainHints,
  selectSnippets,
} from "./selfHostedAi";

const mockInvokeLLM = vi.mocked(invokeLLM);

/**
 * Drives the persisted provider preference the way `getAiProvider` reads it.
 */
function selectProvider(provider: "builtin" | "groq" | "openrouter") {
  getSetting.mockImplementation(async (key: string) =>
    key === AI_PROVIDER_SETTING ? { settingValue: provider } : undefined,
  );
}

const FIELDS = JSON.stringify({
  description: "RydLoad is a logistics platform connecting shippers with verified drivers.",
  valueProposition: "Instant access to verified drivers with transparent pricing.",
  icpIndustry: "Logistics, Transportation, E-commerce",
  icpCompanySize: "1-50 employees (small businesses, local transporters)",
  icpJobTitles: "Business Owner, Operations Manager, Fleet Owner",
  icpGeography: "Tier-2 and Tier-3 cities in India",
});

function searchBody(urls: string[]) {
  // Jina Reader returns markdown text, not JSON
  const markdown = urls
    .map(
      u =>
        `## [Title ${u}](${u})\nSnippet for ${u}. This snippet is deliberately verbose so the stubbed page clears the MIN_USEFUL_PAGE guard in hostedSearch.ts, which treats anything shorter than 400 characters as a blocked or interstitial page rather than real content. It describes the company, the products it sells, its pricing posture, the customers it serves, and how it positions itself against the alternatives — roughly the shape of text the retrieval layer sees in production.`,
    )
    .join("\n\n");
  return {
    ok: true,
    status: 200,
    text: async () => markdown,
    json: async () => ({ results: urls.map(u => ({ title: `Title ${u}`, url: u, content: `Snippet for ${u}` })) }),
  } as unknown as Response;
}
/** Check if a URL is a Jina Reader request */
function isJinaUrl(url: string): boolean {
  return url.includes("r.jina.ai") || url.includes("bing.com") || url.includes("wikipedia.org") || url.includes("datanyze.com") || url.includes("tracxn.com") || url.includes("linkedin.com") || url.includes("crunchbase.com");
}

/**
 * Groq's OpenAI-compatible envelope, as a real `Response`.
 * The Groq rung reads the body with `res.text()` so we need a real Response object.
 */
function groqBody(content: string) {
  return new Response(JSON.stringify({ choices: [{ message: { content } }] }), { status: 200 });
}

/**
 * OpenRouter's OpenAI-compatible envelope.
 */
function openRouterBody(content: string) {
  return new Response(JSON.stringify({ choices: [{ message: { content } }] }), { status: 200 });
}

type Call = { url: string; init?: RequestInit };

function stubFetch(handler: (url: string, init?: RequestInit) => Promise<Response>) {
  const calls: Call[] = [];
  const fn = vi.fn(async (input: unknown, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, init });
    return handler(url, init);
  });
  vi.stubGlobal("fetch", fn);
  return calls;
}

/** Happy path: search returns results, Groq answers. */
function happyPath(chatContent = FIELDS) {
  return stubFetch(async url => {
    if (isJinaUrl(url)) return searchBody(["https://rydload.com", "https://play.google.com/rydload"]);
    // Gemini is the first free rung below built-in. It speaks the OpenAI-compatible
    // shape, so the same body stub serves it.
    if (url.includes("generativelanguage.googleapis.com")) return groqBody(chatContent);
    if (url.includes("groq.com")) return groqBody(chatContent);
    if (url.includes("openrouter.ai")) return openRouterBody(chatContent);
    // Fallback for any other URL
    return groqBody(chatContent);
  });
}

describe("generateProductDetails on the Groq stack", () => {
  beforeEach(() => {
    mockInvokeLLM.mockReset();
    getSetting.mockReset();
    selectProvider("groq");
    process.env.GROQ_API_KEY = "test-key";
    process.env.OPENROUTER_API_KEY = "test-openrouter-key";
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("searches the web, then extracts fields with the Groq model", async () => {
    const calls = happyPath();
    const result = await generateProductDetails("RydLoad");

    expect(result.description).toContain("logistics platform");
    expect(result.icpIndustry).toContain("Logistics");
    expect(result.icpGeography).toContain("India");
    expect(result.foundOnWeb).toBe(true);

    const searchCalls = calls.filter(c => isJinaUrl(c.url));
    // Jina uses 2 strategies: searchViaJina (up to 3 queries) + groundCompanyViaJina (multiple URLs)
    // so total calls > productResearchQueries count
    expect(searchCalls.length).toBeGreaterThan(0);
    // Groq or OpenRouter should have been called
    const aiCalls = calls.filter(c => c.url.includes("groq.com") || c.url.includes("openrouter.ai"));
    expect(aiCalls.length).toBeGreaterThan(0);
  });

  it("never falls back to the built-in paid LLM", async () => {
    happyPath();
    await generateProductDetails("RydLoad");
    expect(mockInvokeLLM).not.toHaveBeenCalled();
  });

  it("strips think blocks and code fences from the model reply", async () => {
    happyPath(`<think>Let me consider the options carefully...</think>\n\`\`\`json\n${FIELDS}\n\`\`\``);
    const result = await generateProductDetails("RydLoad");
    expect(result.description).toContain("logistics platform");
    expect(result.valueProposition).not.toContain("<think>");
  });

  it("surfaces a clear error when all AI providers are unavailable", async () => {
    stubFetch(async url => {
      if (isJinaUrl(url)) return searchBody(["https://rydload.com"]);
      // All AI endpoints fail
      throw new Error("fetch failed: ECONNREFUSED");
    });
    await expect(generateProductDetails("RydLoad")).rejects.toThrow();
  });

  it("still generates when search yields nothing, marking foundOnWeb=false", async () => {
    stubFetch(async url => {
      if (isJinaUrl(url))
        return { ok: true, status: 200, text: async () => "" } as unknown as Response;
      return groqBody(FIELDS);
    });
    const result = await generateProductDetails("TotallyUnknownThing");
    expect(result.foundOnWeb).toBe(false);
    expect(result.researchSummary).toBe("");
    expect(result.description.length).toBeGreaterThan(0);
  });

  it("tolerates one failing Jina fetch as long as another succeeds", async () => {
    // Jina gracefully absorbs individual fetch errors (jinaFetch catches all throws).
    // As long as at least one Jina call returns results, foundOnWeb is true.
    let searchHits = 0;
    stubFetch(async url => {
      if (isJinaUrl(url)) {
        searchHits++;
        // First Jina call fails, subsequent ones succeed
        if (searchHits === 1) return { ok: false, status: 503, text: async () => "" } as unknown as Response;
        return searchBody([`https://example.com/${searchHits}`]);
      }
      return groqBody(FIELDS);
    });
    const result = await generateProductDetails("RydLoad");
    expect(result.foundOnWeb).toBe(true);
  });
});

/**
 * The grounding budget. On a ~7 tok/s box every snippet is paid for twice — once
 * in prompt-eval time and again in a longer answer — so the cap is a performance
 * decision, and the own-domain preference is what keeps the cut from throwing away
 * the one page that actually describes the product.
 */
describe("snippet selection", () => {
  const results = (urls: string[]) =>
    urls.map(u => ({ title: `Title ${u}`, url: u, content: `Snippet for ${u}` }));

  it("caps the snippets sent to the model at six", () => {
    const many = results([
      "https://a.com/1",
      "https://b.com/2",
      "https://c.com/3",
      "https://d.com/4",
      "https://e.com/5",
      "https://f.com/6",
      "https://g.com/7",
      "https://h.com/8",
    ]);
    expect(MAX_SNIPPETS_FOR_MODEL).toBe(6);
    expect(selectSnippets(many, "Nothing Matching")).toHaveLength(6);
  });

  it("promotes the product's own domain above higher-ranked third-party pages", () => {
    const chosen = selectSnippets(
      results([
        "https://listicle.example/top-10-logistics-apps",
        "https://news.example/funding-round",
        "https://forum.example/thread",
        "https://reviews.example/compare",
        "https://blog.example/opinion",
        "https://directory.example/listing",
        "https://rydload.com/about",
      ]),
      "RydLoad",
    );
    expect(chosen).toHaveLength(6);
    expect(hostOf(chosen[0].url)).toBe("rydload.com");
  });

  it("keeps search ranking as the tie-breaker within each group", () => {
    const chosen = selectSnippets(
      results(["https://first.example/a", "https://second.example/b", "https://third.example/c"]),
      "Unrelated Name",
      3,
    );
    expect(chosen.map(r => hostOf(r.url))).toEqual([
      "first.example",
      "second.example",
      "third.example",
    ]);
  });

  it("derives domain hints loosely and treats a wrong guess as harmless", () => {
    expect(productDomainHints("Zoho CRM")).toEqual(["zohocrm", "zoho"]);
    expect(productDomainHints("RydLoad")).toEqual(["rydload"]);
    expect(productDomainHints("A B")).toEqual([]);
    const chosen = selectSnippets(results(["https://x.example/1", "https://y.example/2"]), "A B", 2);
    expect(chosen.map(r => hostOf(r.url))).toEqual(["x.example", "y.example"]);
  });

  it("survives an unparseable URL instead of dropping the whole batch", () => {
    expect(hostOf("not a url")).toBe("");
    const chosen = selectSnippets(results(["not a url", "https://rydload.com/x"]), "RydLoad", 2);
    expect(chosen).toHaveLength(2);
    expect(hostOf(chosen[0].url)).toBe("rydload.com");
  });
});

/**
 * Provider selection rules.
 */
describe("provider selection", () => {
  beforeEach(() => {
    mockInvokeLLM.mockReset();
    getSetting.mockReset();
    getSetting.mockResolvedValue(undefined);
    process.env.GROQ_API_KEY = "test-key";
    process.env.OPENROUTER_API_KEY = "test-openrouter-key";
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("uses the built-in model when Settings selects it", async () => {
    selectProvider("builtin");
    const calls = happyPath();
    mockInvokeLLM.mockResolvedValue({
      choices: [{ message: { content: FIELDS } }],
    } as unknown as Awaited<ReturnType<typeof invokeLLM>>);

    const result = await generateProductDetails("RydLoad");
    expect(result.description).toContain("logistics platform");

    expect(calls.some(c => isJinaUrl(c.url))).toBe(true);
    expect(mockInvokeLLM).toHaveBeenCalledTimes(1);

    const sent = mockInvokeLLM.mock.calls[0][0] as {
      responseFormat?: { type: string; json_schema?: { name: string } };
    };
    expect(sent.responseFormat?.type).toBe("json_schema");
    expect(sent.responseFormat?.json_schema?.name).toBe("product_fields");
  });

  it("steps down to the next free rung when built-in credits are exhausted", async () => {
    selectProvider("builtin");
    const calls = happyPath();
    mockInvokeLLM.mockRejectedValue(
      new Error('412 {"code":9,"message":"your account has hit a usage exhausted"}'),
    );

    const result = await generateProductDetails("RydLoad");
    expect(result.description).toContain("logistics platform");
    // A free rung below the built-in provider served it. Asserted as "some free rung"
    // rather than a named one: the guarantee that matters is that an exhausted paid
    // provider does not fail the click, and naming the rung would make this test
    // fail every time the free ladder is reordered — which is not what it is testing.
    expect(
      calls.some(
        c =>
          c.url.includes("generativelanguage.googleapis.com") ||
          c.url.includes("groq.com") ||
          c.url.includes("openrouter.ai"),
      ),
    ).toBe(true);
  });

  it("never escalates a free-provider failure to the metered built-in model", async () => {
    // OpenRouter is selected and fails; that must surface as an error, not a paid call.
    selectProvider("openrouter");
    stubFetch(async () => {
      throw new Error("fetch failed: ECONNREFUSED");
    });
    await expect(generateProductDetails("RydLoad")).rejects.toThrow();
    expect(mockInvokeLLM).not.toHaveBeenCalled();
  });
});
