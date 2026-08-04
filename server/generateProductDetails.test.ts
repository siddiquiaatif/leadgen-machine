import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";

const { getSetting } = vi.hoisted(() => ({ getSetting: vi.fn() }));

vi.mock("./db", () => ({
  logActivity: vi.fn().mockResolvedValue(undefined),
  getSetting,
  setSetting: vi.fn().mockResolvedValue(undefined),
  // Every rung attempt is audited through this; an undefined import would fail the
  // call before the assertion under test ever ran.
  recordLlmUsage: vi.fn().mockResolvedValue(undefined),
}));
// Guards the "no paid fallback" requirement: the built-in LLM module is mocked
// with a spy that must never be called by this code path.
vi.mock("./_core/llm", () => ({ invokeLLM: vi.fn() }));

import { invokeLLM } from "./_core/llm";
import { generateProductDetails, productResearchQueries } from "./aiEngine";
import { AI_PROVIDER_SETTING } from "./aiProvider";
import {
  CHAT_TIMEOUT_MS,
  DEFAULT_AI_BASE_URL,
  DEFAULT_AI_MODEL,
  LOCAL_AI_NO_ANSWER,
  LOCAL_AI_UNREACHABLE,
  MAX_SNIPPETS_FOR_MODEL,
  hostOf,
  productDomainHints,
  selectSnippets,
} from "./selfHostedAi";

const mockInvokeLLM = vi.mocked(invokeLLM);

/**
 * Drives the persisted provider preference the way `getAiProvider` reads it.
 *
 * Every suite here calls it rather than inheriting the default. Inheriting is what
 * broke these tests when the default moved from `selfhosted` to `groq`: the calls
 * retargeted a hosted rung, and the Ollama-shaped fetch stubs below failed with a
 * TypeError in place of the real assertion.
 */
function selectProvider(provider: "builtin" | "groq" | "selfhosted") {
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
/**
 * Groq's OpenAI-compatible envelope, as a real `Response`.
 *
 * The Groq rung reads the body with `res.text()` rather than `res.json()`, so the
 * duck-typed literals above are not enough — a plain object made the step-down test
 * fail with "res.text is not a function" instead of exercising the ladder.
 */
function groqBody(content: string) {
  return new Response(JSON.stringify({ choices: [{ message: { content } }] }), { status: 200 });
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
      : url.includes("groq.com")
        ? groqBody(chatContent)
        : chatBody(chatContent),
  );
}

describe("generateProductDetails on the self-hosted stack", () => {
  beforeEach(() => {
    mockInvokeLLM.mockReset();
    getSetting.mockReset();
    selectProvider("selfhosted");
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

/**
 * The grounding budget. On a ~7 tok/s box every snippet is paid for twice — once
 * in prompt-eval time and again in a longer answer — so the cap is a performance
 * decision, and the own-domain preference is what keeps the cut from throwing away
 * the one page that actually describes the product.
 */
describe("snippet selection", () => {
  const results = (urls: string[]) =>
    urls.map(u => ({ title: `Title ${u}`, url: u, content: `Snippet for ${u}` }));

  beforeEach(() => {
    getSetting.mockReset();
    selectProvider("selfhosted");
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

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
    // SearXNG ranked the vendor's own site last. It is still the best evidence
    // about what the product does, so it must survive the cut.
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
    // A single word yields one hint rather than a duplicated pair.
    expect(productDomainHints("RydLoad")).toEqual(["rydload"]);
    // Nothing long enough to match on: no hints, so no promotion, and the cap
    // simply keeps the top-ranked results.
    expect(productDomainHints("A B")).toEqual([]);
    const chosen = selectSnippets(results(["https://x.example/1", "https://y.example/2"]), "A B", 2);
    expect(chosen.map(r => hostOf(r.url))).toEqual(["x.example", "y.example"]);
  });

  it("survives an unparseable URL instead of dropping the whole batch", () => {
    expect(hostOf("not a url")).toBe("");
    const chosen = selectSnippets(results(["not a url", "https://rydload.com/x"]), "RydLoad", 2);
    expect(chosen).toHaveLength(2);
    // The own-domain hit is promoted; the unparseable one keeps its place behind it.
    expect(hostOf(chosen[0].url)).toBe("rydload.com");
  });

  it("sends no more than six numbered snippets into the real prompt", async () => {
    const calls = stubFetch(async url =>
      url.includes("/search/search")
        ? searchBody([
            "https://one.example/a",
            "https://two.example/b",
            "https://three.example/c",
            "https://four.example/d",
            "https://five.example/e",
            "https://six.example/f",
            "https://seven.example/g",
          ])
        : chatBody(FIELDS),
    );
    await generateProductDetails("RydLoad");

    const chat = calls.find(c => c.url.includes("/ollama/"))!;
    const body = JSON.parse(String(chat.init?.body)) as {
      messages: { role: string; content: string }[];
    };
    const userPrompt = body.messages[1].content;
    // formatSearchResults numbers each entry, so counting markers counts snippets.
    const numbered = userPrompt.match(/^\[\d+\] /gm) ?? [];
    expect(numbered.length).toBeLessThanOrEqual(MAX_SNIPPETS_FOR_MODEL);
    expect(userPrompt).not.toContain("seven.example");
  });
});

/**
 * The rules that stop a small local model from filling gaps with plausible
 * invention. They are asserted on the wire rather than by eyeballing the source,
 * because a prompt edit that drops them would otherwise pass silently.
 */
describe("grounding rules in the system prompt", () => {
  beforeEach(() => {
    getSetting.mockReset();
    selectProvider("selfhosted");
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("instructs the model to use only the supplied results and to leave gaps empty", async () => {
    const calls = happyPath();
    await generateProductDetails("RydLoad");

    const chat = calls.find(c => c.url.includes("/ollama/"))!;
    const system = (
      JSON.parse(String(chat.init?.body)) as { messages: { role: string; content: string }[] }
    ).messages[0].content;

    expect(system).toContain("ONLY the web search results provided");
    expect(system).toContain("Do not use outside knowledge");
    expect(system).toContain('return that field as an empty string ""');
    expect(system).toMatch(/Never invent company names[^\n]*URLs/);
    // A near-name collision is the failure mode this line exists to prevent.
    expect(system).toContain("Do not describe a different product");
  });

  it("says plainly when no results were found rather than leaving the section blank", async () => {
    const calls = stubFetch(async url =>
      url.includes("/search/search")
        ? ({ ok: true, status: 200, json: async () => ({ results: [] }) } as unknown as Response)
        : chatBody(FIELDS),
    );
    await generateProductDetails("TotallyUnknownThing");

    const chat = calls.find(c => c.url.includes("/ollama/"))!;
    const user = (
      JSON.parse(String(chat.init?.body)) as { messages: { role: string; content: string }[] }
    ).messages[1].content;
    expect(user).toContain("(no search results were found for this product)");
  });
});

/**
 * `think: false` should mean the token budget is never spent on reasoning. If it
 * ever is, the reply comes back 200 with empty content, and the old generic
 * "your tunnel is unreachable" message would send the user to restart a healthy
 * stack. These pin the distinct, actionable failure instead.
 */
describe("empty-content failures on the native route", () => {
  beforeEach(() => {
    getSetting.mockReset();
    selectProvider("selfhosted");
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  function emptyChat(extra: Record<string, unknown>) {
    return stubFetch(async url =>
      url.includes("/search/search")
        ? searchBody(["https://rydload.com"])
        : ({
            ok: true,
            status: 200,
            json: async () => ({ message: { role: "assistant", content: "" }, ...extra }),
          } as unknown as Response),
    );
  }

  it("reports a budget spent on reasoning as a retryable content failure, not a dead tunnel", async () => {
    emptyChat({ done_reason: "length", message: { role: "assistant", content: "", thinking: "x".repeat(1200) } });
    const err = await generateProductDetails("RydLoad").catch((e: Error) => e);
    expect((err as Error).message).toContain(LOCAL_AI_NO_ANSWER);
    expect((err as Error).message).not.toContain(LOCAL_AI_UNREACHABLE);
  });

  it("names done_reason, the reasoning length and the budget so the cause is diagnosable", async () => {
    emptyChat({ done_reason: "length", message: { role: "assistant", content: "", thinking: "abc" } });
    const err = (await generateProductDetails("RydLoad").catch((e: Error) => e)) as Error & {
      detail?: string;
    };
    const text = `${err.message} ${err.detail ?? ""}`;
    expect(text).toContain("done_reason=length");
    expect(text).toContain("thinking chars=3");
    expect(text).toContain("num_predict=2000");
  });

  it("treats empty content with no reasoning and no truncation as a transport fault", async () => {
    // Nothing generated, nothing truncated, no reasoning: that is not the model
    // overspending its budget, it is the route misbehaving, and it keeps the
    // unreachable wording that tells the user to check the stack.
    emptyChat({ done_reason: "stop" });
    await expect(generateProductDetails("RydLoad")).rejects.toThrow(LOCAL_AI_UNREACHABLE);
  });

  it("keeps the chat ceiling at the shared constant so one place governs it", () => {
    expect(CHAT_TIMEOUT_MS).toBe(120_000);
  });
});

/**
 * Product details used to call `ollamaChat` directly, which meant it silently
 * ignored the Settings provider toggle every other feature obeys. It now goes
 * through `providerJsonCall`, so these pin the two properties that matters: the
 * selected provider is the one that runs, and a LOCAL failure must never spend
 * money on the metered provider.
 */
describe("provider selection", () => {
  beforeEach(() => {
    mockInvokeLLM.mockReset();
    getSetting.mockReset();
    getSetting.mockResolvedValue(undefined);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("uses the built-in model when Settings selects it, still grounding on the user's own search", async () => {
    selectProvider("builtin");
    const calls = happyPath();
    mockInvokeLLM.mockResolvedValue({
      choices: [{ message: { content: FIELDS } }],
    } as unknown as Awaited<ReturnType<typeof invokeLLM>>);

    const result = await generateProductDetails("RydLoad");
    expect(result.description).toContain("logistics platform");

    // Grounding is always the user's own SearXNG; only the extraction call moves.
    expect(calls.some(c => c.url.includes("/search/search"))).toBe(true);
    expect(calls.some(c => c.url.includes("/ollama/"))).toBe(false);
    expect(mockInvokeLLM).toHaveBeenCalledTimes(1);

    // The built-in path gets a real shape guarantee, which the local path cannot offer.
    const sent = mockInvokeLLM.mock.calls[0][0] as {
      responseFormat?: { type: string; json_schema?: { name: string } };
    };
    expect(sent.responseFormat?.type).toBe("json_schema");
    expect(sent.responseFormat?.json_schema?.name).toBe("product_fields");
  });

  it("steps down to the next free rung when built-in credits are exhausted", async () => {
    // Written when the ladder had two rungs, so "next" could only mean the local
    // stack. Groq now sits between them. The assertion is therefore on the property
    // that matters — exhaustion moves the call onward and still yields a real answer
    // — rather than on which rung happens to be second. Pinning `/ollama/` would
    // break on every rung insertion while saying nothing about the step-down.
    selectProvider("builtin");
    const calls = happyPath();
    // The exact 412 body the proxy returns on an exhausted account.
    mockInvokeLLM.mockRejectedValue(
      new Error('412 {"code":9,"message":"your account has hit a usage exhausted"}'),
    );

    const result = await generateProductDetails("RydLoad");
    expect(result.description).toContain("logistics platform");
    // A free rung below the built-in provider served it.
    expect(calls.some(c => c.url.includes("/ollama/") || c.url.includes("groq.com"))).toBe(true);
  });

  it("never escalates a local failure to the metered provider", async () => {
    // The money-losing direction. Local is selected and local fails; that must
    // surface as a local error, not quietly become a paid call.
    selectProvider("selfhosted");
    stubFetch(async () => {
      throw new Error("getaddrinfo ENOTFOUND unfilled-coastal-donation.ngrok-free.dev");
    });
    await expect(generateProductDetails("RydLoad")).rejects.toThrow(LOCAL_AI_UNREACHABLE);
    expect(mockInvokeLLM).not.toHaveBeenCalled();
  });
});
