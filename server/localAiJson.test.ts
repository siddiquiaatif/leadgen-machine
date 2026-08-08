import { beforeEach, describe, expect, it, vi, afterEach } from "vitest";

const { getSetting } = vi.hoisted(() => ({ getSetting: vi.fn() }));

vi.mock("./db", () => ({
  logActivity: vi.fn().mockResolvedValue(undefined),
  getSetting,
  setSetting: vi.fn().mockResolvedValue(undefined),
  // The ladder audits every rung attempt through this. Leaving it out of the mock
  // makes the import `undefined` and turns an ordinary AI call into a TypeError.
  recordLlmUsage: vi.fn().mockResolvedValue(undefined),
}));
// Same guard as the product-details suite: the metered built-in LLM must never be
// reached from any of these code paths. Its quota is exhausted in production, so a
// silent fallback here would look like a working feature locally and a 412 for the
// user.
vi.mock("./_core/llm", () => ({ invokeLLM: vi.fn() }));

import { invokeLLM } from "./_core/llm";
import {
  JSON_CONTRACT,
  asArray,
  asInt,
  asString,
  asValueSource,
  citeSources,
  localJsonCall,
} from "./localAiJson";
import {
  CHAT_TIMEOUT_MS,
  DEFAULT_AI_MODEL,
  EXTRACTION_TIMEOUT_MS,
  LOCAL_AI_TIMEOUT,
  LOCAL_AI_UNREACHABLE,
  LocalAiEmptyAnswerError,
  LocalAiError,
  LocalAiTimeoutError,
  type SearchResult,
} from "./selfHostedAi";
import { discoverLeads, discoveryQueries, generateFollowUps, generateReplySuggestion } from "./aiEngine";
import type { Lead, Product } from "../drizzle/schema";
import { AI_PROVIDER_SETTING } from "./aiProvider";

const mockInvokeLLM = vi.mocked(invokeLLM);

/**
 * Pins the provider this file exercises.
 *
 * This suite is about the SELF-HOSTED stack: its stubs speak Ollama's native
 * `/api/chat` and SearXNG's `/search/search` shapes, and its assertions are about
 * coercing loose local-model output. It used to reach that path by leaving
 * `getSetting` unset and inheriting the default provider. That default has since
 * moved (selfhosted -> groq), which silently rerouted these calls to a hosted rung
 * whose response reader the stubs do not implement, collapsing every assertion into
 * `res.text is not a function`. Naming the provider makes the coverage independent
 * of a default that is a product decision and free to change again.
 */
beforeEach(() => {
  getSetting.mockReset();
  getSetting.mockImplementation(async (key: string) =>
    key === AI_PROVIDER_SETTING ? { settingValue: "groq" } : undefined,
  );
});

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

/** Groq's OpenAI-compatible response shape (real Response so .text() works). */
function chatBody(content: string) {
  return new Response(JSON.stringify({ choices: [{ message: { content } }] }), { status: 200 });
}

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

/** Serves search normally and returns each chat reply in turn (Groq format by default). */
function stubChatSequence(
  replies: string[],
  searchUrls: string[] = ["https://example.com/a"],
  bodyBuilder: (content: string) => Response = chatBody,
) {
  let chatCount = 0;
  const calls = stubFetch(async url => {
    if (isJinaUrl(url)) return searchBody(searchUrls);
    const reply = replies[Math.min(chatCount, replies.length - 1)];
    chatCount++;
    return bodyBuilder(reply);
  });
  return { calls, chatCount: () => chatCount };
}

afterEach(() => {
  vi.unstubAllGlobals();
  mockInvokeLLM.mockReset();
});

/**
 * localJsonCall tests use the legacy Ollama helper directly.
 * They need the Ollama response shape and selfhosted provider.
 */
function ollamaChatBody(content: string) {
  return {
    ok: true,
    status: 200,
    json: async () => ({ message: { role: "assistant", content }, done_reason: "stop" }),
  } as unknown as Response;
}

describe("localJsonCall", () => {
  beforeEach(() => {
    // localJsonCall calls ollamaChat directly — it bypasses the provider ladder.
    // Set selfhosted so the fetch stubs (Ollama shape) match the actual call path.
    getSetting.mockImplementation(async (key: string) =>
      key === AI_PROVIDER_SETTING ? { settingValue: "selfhosted" } : undefined,
    );
  });

  it("appends the JSON contract to the system prompt and returns the validated value", async () => {
    const calls = stubFetch(async () => ollamaChatBody(`{"name":"Acme"}`));

    const result = await localJsonCall<{ name: string }>({
      label: "test",
      system: "Extract the company name.",
      user: "Acme Corp exists.",
      validate: parsed => {
        const rec = parsed as Record<string, unknown>;
        const name = asString(rec.name);
        return name ? { name } : null;
      },
    });

    expect(result.name).toBe("Acme");
    const body = JSON.parse(String(calls[0].init?.body)) as {
      model: string;
      think: boolean;
      messages: { role: string; content: string }[];
    };
    expect(body.model).toBe(DEFAULT_AI_MODEL);
    // Reasoning must stay off: the token budget is the scarce resource here.
    expect(body.think).toBe(false);
    expect(body.messages[0].content).toContain("Extract the company name.");
    expect(body.messages[0].content).toContain(JSON_CONTRACT);
  });

  it("retries exactly once with a repair turn, then succeeds", async () => {
    const { calls, chatCount } = stubChatSequence([
      "Sorry, I cannot do that.",
      `{"name":"Acme"}`,
    ], ["https://example.com/a"], ollamaChatBody);

    const result = await localJsonCall<{ name: string }>({
      label: "test",
      system: "Extract the company name.",
      user: "Acme Corp exists.",
      validate: parsed => {
        const name = asString((parsed as Record<string, unknown>).name);
        return name ? { name } : null;
      },
    });

    expect(result.name).toBe("Acme");
    expect(chatCount()).toBe(2);
    // The repair turn must show the model its own bad reply, otherwise it has no
    // idea what to correct and usually repeats the same mistake.
    const repair = JSON.parse(String(calls[1].init?.body)) as { messages: { role: string; content: string }[] };
    expect(repair.messages.map(m => m.role)).toEqual(["system", "user", "assistant", "user"]);
    expect(repair.messages[2].content).toContain("Sorry, I cannot do that.");
    expect(repair.messages[3].content).toContain("not valid JSON");
  });

  it("gives up after the single repair retry rather than looping", async () => {
    const { chatCount } = stubChatSequence(["nope", "still nope", `{"name":"TooLate"}`], ["https://example.com/a"], ollamaChatBody);

    await expect(
      localJsonCall<{ name: string }>({
        label: "test",
        system: "s",
        user: "u",
        validate: parsed => {
          const name = asString((parsed as Record<string, unknown>).name);
          return name ? { name } : null;
        },
      }),
    ).rejects.toThrow(LocalAiEmptyAnswerError);
    // Two attempts total. On a ~7 tok/s box a third would cost the user another
    // tens of seconds for no realistic gain.
    expect(chatCount()).toBe(2);
  });

  it("retries when JSON parses but fails validation", async () => {
    // Schema enforcement used to make this impossible: well-formed JSON with the
    // wrong shape is the failure mode that replaces it.
    const { chatCount } = stubChatSequence([`{"wrongKey":"Acme"}`, `{"name":"Acme"}`], ["https://example.com/a"], ollamaChatBody);

    const result = await localJsonCall<{ name: string }>({
      label: "test",
      system: "s",
      user: "u",
      validate: parsed => {
        const name = asString((parsed as Record<string, unknown>).name);
        return name ? { name } : null;
      },
    });
    expect(result.name).toBe("Acme");
    expect(chatCount()).toBe(2);
  });

  it("lets an unreachable-tunnel error propagate instead of masking it as bad JSON", async () => {
    stubFetch(async () => {
      throw new Error("getaddrinfo ENOTFOUND leadline.ngrok-free.app");
    });

    // The user-facing distinction matters: "go start start.sh" versus "try again".
    await expect(
      localJsonCall({ label: "test", system: "s", user: "u", validate: () => ({}) }),
    ).rejects.toThrow(LocalAiError);
  });

  it("never calls the metered built-in LLM", async () => {
    stubFetch(async () => ollamaChatBody(`{"name":"Acme"}`));
    await localJsonCall({
      label: "test",
      system: "s",
      user: "u",
      validate: () => ({ ok: true }),
    });
    expect(mockInvokeLLM).not.toHaveBeenCalled();
  });
});

/**
 * These pin the fix for the reported "Add & Extract failed" bug.
 *
 * The failure was not connectivity: a 3000-token extraction measured at 110-150s
 * against a hardcoded 120s abort. Two things had to change — the ceiling has to be
 * per-call, and an abort must not be reported as an unreachable tunnel, because
 * that diagnosis sends the user to restart a tunnel that was never broken.
 */
describe("per-call generation timeout", () => {
  /**
   * Stubs fetch as a request that never resolves on its own, so the abort timer is
   * still armed while we advance the clock. Resolves only when the signal fires,
   * rejecting the way undici does — which is what drives the real error path.
   *
   * Asserting after the call returns would always see `aborted === false`, because
   * `fetchWithTimeout` clears the timer in its `finally`. That is correct
   * behaviour, and an earlier version of this test mistook it for a missing
   * timeout.
   */
  function stubHangingFetch() {
    const seen: { signal: AbortSignal }[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn((_input: unknown, init?: RequestInit) => {
        const signal = init!.signal as AbortSignal;
        seen.push({ signal });
        return new Promise<Response>((_resolve, reject) => {
          signal.addEventListener("abort", () => {
            const err = new Error("This operation was aborted");
            err.name = "AbortError";
            reject(err);
          });
        });
      }),
    );
    return seen;
  }

  it("arms the product-sized ceiling when a caller does not ask for more", async () => {
    vi.useFakeTimers();
    try {
      const seen = stubHangingFetch();
      const pending = localJsonCall({
        label: "test",
        system: "s",
        user: "u",
        validate: () => ({ ok: true }),
      }).catch((e: unknown) => e);

      await vi.advanceTimersByTimeAsync(CHAT_TIMEOUT_MS - 1);
      expect(seen[0].signal.aborted).toBe(false);
      await vi.advanceTimersByTimeAsync(2);
      expect(seen[0].signal.aborted).toBe(true);
      expect(await pending).toBeInstanceOf(LocalAiTimeoutError);
    } finally {
      vi.useRealTimers();
    }
  });

  it("honours a raised ceiling, so a slow extraction is not aborted at 120s", async () => {
    vi.useFakeTimers();
    try {
      const seen = stubHangingFetch();
      const pending = localJsonCall({
        label: "test",
        system: "s",
        user: "u",
        timeoutMs: EXTRACTION_TIMEOUT_MS,
        validate: () => ({ ok: true }),
      }).catch((e: unknown) => e);

      // 150s: the measured worst case for verified extraction, and the exact band
      // where the old hardcoded ceiling killed a working call.
      await vi.advanceTimersByTimeAsync(150_000);
      expect(seen[0].signal.aborted).toBe(false);

      await vi.advanceTimersByTimeAsync(EXTRACTION_TIMEOUT_MS);
      expect(seen[0].signal.aborted).toBe(true);
      expect(await pending).toBeInstanceOf(LocalAiTimeoutError);
    } finally {
      vi.useRealTimers();
    }
  });

  it("reports an aborted generation as a timeout, not as an unreachable tunnel", async () => {
    vi.useFakeTimers();
    try {
      stubHangingFetch();
      const pending = localJsonCall({
        label: "test",
        system: "s",
        user: "u",
        validate: () => ({ ok: true }),
      }).catch((e: unknown) => e);

      await vi.advanceTimersByTimeAsync(CHAT_TIMEOUT_MS + 1);
      const failure = (await pending) as LocalAiTimeoutError;

      expect(failure).toBeInstanceOf(LocalAiTimeoutError);
      expect(failure.message).toBe(LOCAL_AI_TIMEOUT);
      expect(failure.timeoutMs).toBe(CHAT_TIMEOUT_MS);
      // The regression this guards: the old code told the user to restart a tunnel
      // that was working fine, because an abort and a dead tunnel shared a message.
      expect(failure.message).not.toContain(LOCAL_AI_UNREACHABLE);
      // Still a LocalAiError subclass, so existing catch blocks keep working.
      expect(failure).toBeInstanceOf(LocalAiError);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("coercion helpers (the JSON-schema replacement)", () => {
  it("asString trims, truncates, and refuses non-scalars", () => {
    expect(asString("  hi  ")).toBe("hi");
    expect(asString("abcdef", 3)).toBe("abc");
    expect(asString(42)).toBe("42");
    expect(asString(null)).toBe("");
    expect(asString({ a: 1 })).toBe("");
    expect(asString(Number.NaN)).toBe("");
  });

  it("asArray recovers the shapes a model returns instead of an array", () => {
    expect(asArray(["a", "b"])).toEqual(["a", "b"]);
    // A single object where a list was requested is a real finding, not noise.
    expect(asArray({ value: "x" })).toEqual([{ value: "x" }]);
    expect(asArray("a, b; c")).toEqual(["a", "b", "c"]);
    expect(asArray("single")).toEqual(["single"]);
    expect(asArray(null)).toEqual([]);
    expect(asArray("   ")).toEqual([]);
  });

  it("asValueSource accepts both the object form and a bare string", () => {
    expect(asValueSource({ value: "a@b.com", source: "https://x.com" }, "fb")).toEqual({
      value: "a@b.com",
      source: "https://x.com",
    });
    // Bare string: keep the value but attribute it to the fallback source rather
    // than inventing provenance.
    expect(asValueSource("a@b.com", "fallback")).toEqual({ value: "a@b.com", source: "fallback" });
    expect(asValueSource({ email: "a@b.com" }, "fallback")).toEqual({
      value: "a@b.com",
      source: "fallback",
    });
    expect(asValueSource({ value: "" }, "fallback")).toBeNull();
    expect(asValueSource(null, "fallback")).toBeNull();
  });

  it("asInt clamps into range and falls back on garbage", () => {
    expect(asInt(50, 0, 100, 10)).toBe(50);
    expect(asInt(150, 0, 100, 10)).toBe(100);
    expect(asInt(-5, 0, 100, 10)).toBe(0);
    expect(asInt("73", 0, 100, 10)).toBe(73);
    expect(asInt("high", 0, 100, 10)).toBe(10);
    expect(asInt(null, 0, 100, 10)).toBe(10);
  });

  it("citeSources only cites results that actually reached the prompt", () => {
    const chosen: SearchResult[] = [{ title: "A", url: "https://a.com", content: "x" }];
    const all: SearchResult[] = [
      ...chosen,
      { title: "B", url: "https://b.com", content: "y" },
      { title: "C", url: "https://c.com", content: "z" },
    ];
    const cited = citeSources(chosen, all);
    expect(cited).toContain("https://a.com");
    // Claiming b.com as a source would be a provenance lie: the model never saw it.
    expect(cited).not.toContain("https://b.com");
    expect(cited).toContain("top 1 of 3");
    expect(citeSources([], all)).toBe("");
  });
});

const product = {
  id: 1,
  name: "RydLoad",
  description: "Logistics marketplace",
  valueProposition: "Verified drivers, transparent pricing",
  icpIndustry: "Logistics",
  icpCompanySize: "1-50",
  icpJobTitles: "Owner, Ops Manager",
  icpGeography: "Karnataka, India",
} as unknown as Product;

const lead = {
  id: 1,
  companyName: "Acme Transport",
  contactName: "",
  jobTitle: "",
  location: "Bengaluru",
  industry: "Logistics",
  companySize: "10-50",
  website: "https://acmetransport.example",
  painPoints: "Empty return trips",
  companyBackground: "Regional trucking operator",
  icpRelevance: "Strong fit",
} as unknown as Lead;

describe("discoverLeads is grounded, not recalled from model memory", () => {
  it("builds query variants around the ICP geography", () => {
    const queries = discoveryQueries(product, "trucking companies");
    expect(queries.length).toBeGreaterThan(1);
    expect(queries.some(q => q.includes("Karnataka"))).toBe(true);
  });

  it("returns an empty list when search finds nothing, instead of inventing companies", async () => {
    let chatCalls = 0;
    stubFetch(async url => {
      if (isJinaUrl(url)) {
        return { ok: true, status: 200, text: async () => "" } as unknown as Response;
      }
      chatCalls++;
      return chatBody(`{"leads":[{"companyName":"Totally Made Up Logistics Pvt Ltd"}]}`);
    });

    const leads = await discoverLeads(product, "trucking companies", 5);
    expect(leads).toEqual([]);
    // The model must not even be consulted: with no evidence, anything it returns
    // is fabrication that would be written straight into the leads table.
    expect(chatCalls).toBe(0);
  });

  it("keeps grounded leads, drops nameless rows, and honours the requested count", async () => {
    stubChatSequence(
      [
        JSON.stringify({
          leads: [
            { companyName: "Acme Transport", website: "https://acmetransport.example", sourceDetail: "https://dir.example/acme" },
            { companyName: "", website: "https://ghost.example" },
            { companyName: "Beta Movers" },
            { companyName: "Gamma Freight" },
          ],
        }),
      ],
      ["https://dir.example/acme", "https://dir.example/beta"],
    );

    const leads = await discoverLeads(product, "trucking companies", 2);
    expect(leads).toHaveLength(2);
    expect(leads[0].companyName).toBe("Acme Transport");
    expect(leads[0].sourceDetail).toBe("https://dir.example/acme");
    // A row with no company name is unusable downstream, so it is dropped rather
    // than stored as a blank lead.
    expect(leads.some(l => l.companyName === "")).toBe(false);
  });

  it("defaults a missing sourceDetail rather than leaving provenance blank", async () => {
    stubChatSequence([JSON.stringify({ leads: [{ companyName: "Acme Transport" }] })]);
    const leads = await discoverLeads(product, "trucking companies", 5);
    expect(leads[0].sourceDetail).toBeTruthy();
  });
});

describe("generation features tolerate loose local-model output", () => {
  it("normalises follow-up day labels however the model phrases them", async () => {
    stubChatSequence([
      JSON.stringify({
        steps: [
          { dayLabel: "day three", subject: "Quick bump", body: "Following up on my note." },
          { dayLabel: "Day 7 follow-up", subject: "One idea", body: "Here is a thought." },
        ],
      }),
    ]);

    const result = await generateFollowUps(product, lead, "Original message");
    // The UI groups by these exact labels, so the enum the schema used to enforce
    // has to be reconstructed here.
    expect(result.steps.map(s => s.dayLabel)).toEqual(["Day 3", "Day 7"]);
  });

  it("drops follow-up steps with no body but keeps the usable ones", async () => {
    stubChatSequence([
      JSON.stringify({ steps: [{ dayLabel: "Day 3", subject: "s", body: "" }, { dayLabel: "Day 7", subject: "s2", body: "Real body" }] }),
    ]);
    const result = await generateFollowUps(product, lead, "Original message");
    expect(result.steps).toHaveLength(1);
    expect(result.steps[0].body).toBe("Real body");
  });

  it("falls back to a neutral sentiment rather than discarding a good draft", async () => {
    stubChatSequence([
      JSON.stringify({ sentiment: "curious-but-cautious", suggestedResponse: "Happy to share more details." }),
    ]);

    const result = await generateReplySuggestion(product, lead, "Sounds interesting, tell me more", "email");
    expect(result.sentiment).toBe("neutral");
    expect(result.suggestedResponse).toContain("Happy to share");
  });

  it("keeps a valid sentiment when the model returns one", async () => {
    stubChatSequence([JSON.stringify({ sentiment: "objection", suggestedResponse: "I understand the concern." })]);
    const result = await generateReplySuggestion(product, lead, "Too expensive", "email");
    expect(result.sentiment).toBe("objection");
  });
});
