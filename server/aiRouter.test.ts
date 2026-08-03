import { describe, expect, it, beforeEach, vi, afterEach } from "vitest";

import { adaptRequest, resolveRoutes } from "./aiRouter";
import { DEFAULT_ROUTES, getModel, getProvider, PROVIDERS } from "./aiProviders";
import {
  __resetThrottle,
  acquireSlot,
  checkAvailability,
  markUnavailable,
} from "./aiThrottle";

const groq = getProvider("groq")!;
const strictModel = getModel("groq", "openai/gpt-oss-120b")!;
const plainModel = getModel("groq", "llama-3.3-70b-versatile")!;

const strictSchemaRequest = {
  task: "extraction" as const,
  messages: [{ role: "user" as const, content: "hi" }],
  response_format: {
    type: "json_schema" as const,
    json_schema: { name: "x", strict: true, schema: { type: "object" } },
  },
};

describe("adaptRequest capability filtering", () => {
  it("skips a model that cannot honour a strict schema", () => {
    // llama-3.3-70b on Groq has no constrained decoding. Sending it a strict
    // schema would yield plausible but unvalidated JSON, so it must be skipped.
    expect(adaptRequest(strictSchemaRequest, groq, plainModel)).toBeNull();
  });

  it("accepts a model that supports strict schemas and stamps the model id", () => {
    const adapted = adaptRequest(strictSchemaRequest, groq, strictModel);
    expect(adapted).not.toBeNull();
    expect(adapted!.model).toBe("openai/gpt-oss-120b");
  });

  it("skips a model without web search when the caller requires it", () => {
    const request = {
      task: "research" as const,
      webSearch: true,
      messages: [{ role: "user" as const, content: "find x" }],
    };
    expect(adaptRequest(request, groq, plainModel)).toBeNull();
  });

  it("spells the search tool the way the destination provider expects", () => {
    // Regression: the adapter used to hardcode `web_search`, which Groq rejects
    // with a 400 (`tools[0].type must be one of [function, mcp]`). Every research
    // call therefore failed over to the paid proxy instead of using free Groq.
    const adapted = adaptRequest(
      {
        task: "research",
        webSearch: true,
        messages: [{ role: "user", content: "find x" }],
      },
      groq,
      strictModel
    );
    expect(adapted).not.toBeNull();
    expect(adapted!.tools).toEqual([{ type: "browser_search" }]);
  });

  it("uses the Manus proxy's own tool name for the same capability", () => {
    const manus = getProvider("manus")!;
    const manusModel = getModel("manus", "gemini-3-flash-preview")!;
    const adapted = adaptRequest(
      {
        task: "research",
        webSearch: true,
        messages: [{ role: "user", content: "find x" }],
      },
      manus,
      manusModel
    );
    expect(adapted!.tools).toEqual([{ type: "web_search" }]);
  });

  it("uses OpenRouter's plugin dialect rather than a tool entry", () => {
    // Third distinct dialect for the same capability: OpenRouter takes
    // `plugins: [{ id: "web" }]` and returns cited annotations.
    // Requires the paid opt-in, because this plugin bills ~$0.005/call even on
    // `:free` models — see aiRouter.paidSearch.test.ts for that guard.
    const openrouter = getProvider("openrouter")!;
    const orModel = getModel("openrouter", "openai/gpt-oss-20b:free")!;
    const adapted = adaptRequest(
      {
        task: "research",
        webSearch: true,
        allowPaidWebSearch: true,
        messages: [{ role: "user", content: "find x" }],
      },
      openrouter,
      orModel
    );
    expect(adapted).not.toBeNull();
    expect(adapted!.tools).toBeUndefined();
    expect((adapted as Record<string, unknown>).plugins).toEqual([
      { id: "web", max_results: 3 },
    ]);
  });

  it("skips a search-capable model whose provider declares no strategy", () => {
    // Guessing the shape is a hard 400, so an undeclared strategy must mean
    // "skip this candidate", not "send something and hope".
    const providerWithoutName = { ...groq, webSearch: undefined };
    expect(
      adaptRequest(
        {
          task: "research",
          webSearch: true,
          messages: [{ role: "user", content: "find x" }],
        },
        providerWithoutName,
        strictModel
      )
    ).toBeNull();
  });

  it("declares a search strategy for every provider claiming web search", () => {
    // Catches a model marked `webSearch: true` on a provider that never had a
    // strategy added — that combination silently never searches.
    for (const provider of PROVIDERS) {
      const claims = provider.models.some(m => m.capabilities.webSearch);
      if (claims) {
        expect(
          provider.webSearch,
          `${provider.id} has search-capable models but no webSearch strategy`
        ).toBeTruthy();
      }
    }
  });

  it("does not attach a search tool when the caller did not ask for one", () => {
    const adapted = adaptRequest(strictSchemaRequest, groq, strictModel);
    expect(adapted!.tools).toBeUndefined();
  });

  it("strips routing-only fields so they never reach the provider payload", () => {
    const adapted = adaptRequest(
      {
        task: "extraction",
        routes: [{ provider: "groq", model: "openai/gpt-oss-120b" }],
        messages: [{ role: "user", content: "hi" }],
      },
      groq,
      strictModel
    );
    expect(adapted).not.toBeNull();
    expect("task" in adapted!).toBe(false);
    expect("routes" in adapted!).toBe(false);
    expect("webSearch" in adapted!).toBe(false);
  });

  // `outputSchema` is typed FLAT in server/_core/llm.ts ({ name, schema, strict });
  // only `responseFormat` carries the nested `json_schema` wrapper. This spec used
  // to feed the nested shape here — which the type forbids — so it passed while the
  // router silently ignored `strict: true` from every real (flat) caller.
  it("detects strict schemas passed flat via the outputSchema alias", () => {
    const request = {
      task: "extraction" as const,
      messages: [{ role: "user" as const, content: "hi" }],
      outputSchema: { name: "x", strict: true, schema: { type: "object" } },
    };
    expect(adaptRequest(request, groq, plainModel)).toBeNull();
    expect(adaptRequest(request, groq, strictModel)).not.toBeNull();
  });

  // The wrapping happens later, in the wire-body builder (`callOpenAiCompatible`),
  // not here — `adaptRequest` deliberately forwards the caller's field untouched.
  // That boundary is asserted in aiRouter.outputSchema.test.ts against a real
  // request body; here we only pin that the field survives adaptation.
  it("forwards a flat outputSchema through adaptation without mangling it", () => {
    const adapted = adaptRequest(
      {
        task: "extraction",
        messages: [{ role: "user", content: "hi" }],
        outputSchema: { name: "x", strict: true, schema: { type: "object" } },
      },
      groq,
      strictModel
    );
    expect((adapted as Record<string, unknown>).outputSchema).toEqual({
      name: "x",
      strict: true,
      schema: { type: "object" },
    });
  });

  it("still tolerates a nested shape under outputSchema, since callers wrote it both ways", () => {
    const request = {
      task: "extraction" as const,
      messages: [{ role: "user" as const, content: "hi" }],
      outputSchema: {
        type: "json_schema" as const,
        json_schema: { name: "x", strict: true, schema: { type: "object" } },
      },
    } as unknown as Parameters<typeof adaptRequest>[0];
    expect(adaptRequest(request, groq, plainModel)).toBeNull();
    expect(adaptRequest(request, groq, strictModel)).not.toBeNull();
  });
});

describe("routing table", () => {
  it("uses the task chain by default and an override when supplied", async () => {
    await expect(resolveRoutes({ task: "scoring", messages: [] })).resolves.toEqual(
      DEFAULT_ROUTES.scoring
    );
    const override = [{ provider: "groq" as const, model: "x" }];
    await expect(
      resolveRoutes({ task: "scoring", messages: [], routes: override })
    ).resolves.toBe(override);
  });

  it("leads extraction with a schema-capable model, on free quota", () => {
    // The original assertion compared against the global lowest hallucination
    // rate, which is `llama-3.3-70b-versatile` (0.041). That framing is what let
    // an ineligible rung lead the chain: Groq rejects `json_schema` on it (400,
    // measured 2026-08-03), and extraction always requests `strict: true`, so the
    // router skipped it on every call.
    //
    // It is deliberately NOT re-asserted as "lowest rate among eligible models":
    // that would be `manus/gemini-3-flash-preview` (0.135) over the current
    // leader `gpt-oss-120b` (0.142). The 0.007 gap comes from an external
    // benchmark, not this pipeline's data, and the chain leads with Groq to keep
    // extraction on free quota. Pinning the real intent — schema-capable and
    // unmetered — instead of a ranking nobody chose.
    const first = DEFAULT_ROUTES.extraction[0];
    const model = getModel(first.provider, first.model)!;
    expect(model.capabilities.strictSchema).toBe(true);
    expect(first.provider).toBe("groq");
  });

  it("leads every research route with a web-search-capable model", () => {
    for (const route of DEFAULT_ROUTES.research) {
      const model = getModel(route.provider, route.model)!;
      expect(model.capabilities.webSearch).toBe(true);
    }
  });

  it("gives extraction a fallback chain rather than a single provider", () => {
    const providers = new Set(DEFAULT_ROUTES.extraction.map(r => r.provider));
    expect(providers.size).toBeGreaterThan(1);
  });

  it("references only models that exist in the registry", () => {
    for (const [, routes] of Object.entries(DEFAULT_ROUTES)) {
      for (const route of routes) {
        expect(getModel(route.provider, route.model)).toBeDefined();
      }
    }
  });
});

describe("privacy constraints on the registry", () => {
  it("contains no provider that trains on submitted data", () => {
    // This pipeline handles third-party names, phones and emails. A tier that
    // trains on submissions would create GDPR/DPDP exposure, so none may be
    // registered even when the free quota is attractive.
    expect(PROVIDERS.filter(p => p.trainsOnData)).toEqual([]);
  });

  it("does not claim Cerebras is usable without a payment method", () => {
    expect(getProvider("cerebras")!.freeWithoutCard).toBe(false);
  });
});

describe("throttle", () => {
  beforeEach(() => {
    __resetThrottle();
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("reports a provider as available before any traffic", () => {
    expect(checkAvailability("k", { rpm: 2, rpd: 5 }).ok).toBe(true);
  });

  it("blocks further calls once the daily allowance is spent", async () => {
    const limits = { rpm: 10, rpd: 2 };
    await acquireSlot("k", limits);
    await acquireSlot("k", limits);
    const state = checkAvailability("k", limits);
    expect(state.ok).toBe(false);
    if (!state.ok) expect(state.reason).toBe("daily request limit reached");
  });

  it("paces callers that exceed the per-minute ceiling instead of failing them", async () => {
    const limits = { rpm: 1, rpd: 100 };
    await acquireSlot("k", limits);
    let released = false;
    const pending = acquireSlot("k", limits).then(() => {
      released = true;
    });
    await vi.advanceTimersByTimeAsync(1_000);
    expect(released).toBe(false); // still held back inside the same minute
    await vi.advanceTimersByTimeAsync(60_000);
    await pending;
    expect(released).toBe(true);
  });

  it("parks a provider after a quota error so later calls skip it", () => {
    markUnavailable("k", "quota exhausted", 15 * 60_000);
    const state = checkAvailability("k", { rpm: 10, rpd: 10 });
    expect(state.ok).toBe(false);
    if (!state.ok) {
      expect(state.reason).toBe("quota exhausted");
      expect(state.retryAfterMs).toBeGreaterThan(0);
    }
  });

  it("lets a parked provider recover once the cooldown elapses", async () => {
    markUnavailable("k", "rate limited", 60_000);
    expect(checkAvailability("k", {}).ok).toBe(false);
    await vi.advanceTimersByTimeAsync(60_001);
    expect(checkAvailability("k", {}).ok).toBe(true);
  });
});
