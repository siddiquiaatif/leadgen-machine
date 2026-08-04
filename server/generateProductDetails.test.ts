import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";

vi.mock("./db", () => ({
  logActivity: vi.fn().mockResolvedValue(undefined),
  getSetting: vi.fn().mockResolvedValue(undefined),
  setSetting: vi.fn().mockResolvedValue(undefined),
}));
// Guards the "no paid fallback" requirement: the built-in LLM module is mocked
// with a spy that must never be called by this code path.
vi.mock("./_core/llm", () => ({ invokeLLM: vi.fn() }));

import { invokeLLM } from "./_core/llm";
import { generateProductDetails, productResearchQueries } from "./aiEngine";
import { DEFAULT_AI_BASE_URL, DEFAULT_AI_MODEL, LOCAL_AI_NO_ANSWER, LOCAL_AI_UNREACHABLE } from "./selfHostedAi";

const mockInvokeLLM = vi.mocked(invokeLLM);

const FIELDS = JSON.stringify({
  description: "RydLoad is a logistics platform connecting shippers with verified drivers.",
  valueProposition: "Instant access to verified drivers with transparent pricing.",
  icpIndustry: "Logistics, Transportation, E-commerce",
  icpCompanySize: "1-50 employees (small businesses, local transporters)",
  icpJobTitles: "Business Owner, Operations Manager, Fleet Owner",
  icpGeography: "Tier-2 and Tier-3 cities in India",
});

function searchBody(urls: string[]) {
  return {
    ok: true,
    status: 200,
    json: async () => ({
      results: urls.map(u => ({ title: `Title ${u}`, url: u, content: `Snippet for ${u}` })),
    }),
  } as unknown as Response;
}

function chatBody(content: string) {
  return {
    ok: true,
    status: 200,
    // Ollama's NATIVE /api/chat shape, which is what ollamaChat now calls. The
    // earlier OpenAI-compatible `{choices:[...]}` shape silently yielded undefined
    // content, so every happy-path test failed with "empty content".
    json: async () => ({ message: { role: "assistant", content }, done_reason: "stop" }),
  } as unknown as Response;
}

type Call = { url: string; init?: RequestInit };

/**
 * Installs a fetch stub that answers SearXNG and Ollama separately, so tests can
 * assert on the exact URLs/bodies the client produced.
 */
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

function happyPath(chatContent = FIELDS) {
  return stubFetch(async url =>
    url.includes("/search/search")
      ? searchBody(["https://rydload.com", "https://play.google.com/rydload"])
      : chatBody(chatContent),
  );
}

describe("generateProductDetails on the self-hosted stack", () => {
  beforeEach(() => {
    mockInvokeLLM.mockReset();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("searches SearXNG, then extracts fields with the local model", async () => {
    const calls = happyPath();
    const result = await generateProductDetails("RydLoad");

    expect(result.description).toContain("logistics platform");
    expect(result.icpIndustry).toContain("Logistics");
    expect(result.icpGeography).toContain("India");
    expect(result.foundOnWeb).toBe(true);

    const searchCalls = calls.filter(c => c.url.includes("/search/search"));
    const chatCalls = calls.filter(c => c.url.includes("/ollama/api/chat"));
    expect(searchCalls).toHaveLength(productResearchQueries("RydLoad").length);
    expect(chatCalls).toHaveLength(1);
    expect(searchCalls[0].url.startsWith(`${DEFAULT_AI_BASE_URL}/search/search`)).toBe(true);
    expect(searchCalls[0].url).toContain("format=json");
  });

  it("never falls back to the built-in paid LLM", async () => {
    happyPath();
    await generateProductDetails("RydLoad");
    expect(mockInvokeLLM).not.toHaveBeenCalled();
  });

  it("sends the configured model and skips the ngrok browser interstitial", async () => {
    const calls = happyPath();
    await generateProductDetails("RydLoad");

    const chat = calls.find(c => c.url.includes("/ollama/"))!;
    const body = JSON.parse(String(chat.init?.body)) as {
      model: string;
      think: boolean;
      options: { num_predict: number };
    };
    expect(body.model).toBe(DEFAULT_AI_MODEL);
    // Native route: token budget moves into options.num_predict, and think:false is
    // the engine-level reasoning kill switch this route exists to use.
    expect(body.options.num_predict).toBe(2000);
    expect(body.think).toBe(false);
    for (const c of calls) {
      expect((c.init?.headers as Record<string, string>)["ngrok-skip-browser-warning"]).toBe("1");
    }
  });

  it("passes search snippets and user hints into the model prompt", async () => {
    const calls = happyPath();
    await generateProductDetails("RydLoad", "logistics app in Karnataka");

    const chat = calls.find(c => c.url.includes("/ollama/"))!;
    const raw = String(chat.init?.body);
    expect(raw).toContain("logistics app in Karnataka");
    expect(raw).toContain("rydload.com");
    // Reasoning is now suppressed at the engine level via the native route's
    // `think: false`, which Qwen3 actually honours. The old `/no_think` prompt
    // prefix was only a soft hint and was deliberately dropped, so assert on the
    // switch that really does the work.
    const parsed = JSON.parse(raw) as { think: boolean; messages: { role: string; content: string }[] };
    expect(parsed.think).toBe(false);
    expect(parsed.messages[0].role).toBe("system");
  });

  it("strips think blocks and code fences from the model reply", async () => {
    happyPath(`<think>Let me consider the options carefully...</think>\n\`\`\`json\n${FIELDS}\n\`\`\``);
    const result = await generateProductDetails("RydLoad");
    expect(result.description).toContain("logistics platform");
    expect(result.valueProposition).not.toContain("<think>");
  });

  it("fails with the actionable tunnel message when search is unreachable", async () => {
    stubFetch(async () => {
      throw new Error("getaddrinfo ENOTFOUND leadline.ngrok-free.app");
    });
    await expect(generateProductDetails("RydLoad")).rejects.toThrow(LOCAL_AI_UNREACHABLE);
  });

  it("surfaces the no-answer message when the model returns unparseable output", async () => {
    happyPath("I am unable to produce JSON for this request.");
    // A reachable model that answered but produced no usable JSON is a different
    // failure from an unreachable tunnel, and the UI tells the user to retry rather
    // than to go start start.sh. Keep the two messages distinct.
    await expect(generateProductDetails("RydLoad")).rejects.toThrow(LOCAL_AI_NO_ANSWER);
  });

  it("fails when Ollama responds non-200 (e.g. model not pulled)", async () => {
    stubFetch(async url =>
      url.includes("/search/search")
        ? searchBody(["https://rydload.com"])
        : ({ ok: false, status: 404, json: async () => ({}) } as unknown as Response),
    );
    await expect(generateProductDetails("RydLoad")).rejects.toThrow(LOCAL_AI_UNREACHABLE);
  });

  it("still generates when search yields nothing, marking foundOnWeb=false", async () => {
    stubFetch(async url =>
      url.includes("/search/search")
        ? ({ ok: true, status: 200, json: async () => ({ results: [] }) } as unknown as Response)
        : chatBody(FIELDS),
    );
    const result = await generateProductDetails("TotallyUnknownThing");
    expect(result.foundOnWeb).toBe(false);
    expect(result.researchSummary).toBe("");
    expect(result.description.length).toBeGreaterThan(0);
  });

  it("tolerates one failing query as long as another succeeds", async () => {
    let searchHits = 0;
    stubFetch(async url => {
      if (url.includes("/search/search")) {
        searchHits++;
        if (searchHits === 1) throw new Error("socket hang up");
        return searchBody([`https://example.com/${searchHits}`]);
      }
      return chatBody(FIELDS);
    });
    const result = await generateProductDetails("RydLoad");
    expect(result.foundOnWeb).toBe(true);
  });
});
