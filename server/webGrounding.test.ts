import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";

const invokeAI = vi.fn();
const tavilySearch = vi.fn();
const hasTavilyKey = vi.fn();

vi.mock("./aiRouter", () => ({ invokeAI: (...a: unknown[]) => invokeAI(...a) }));
vi.mock("./tavilySearch", async () => {
  const actual = await vi.importActual<typeof import("./tavilySearch")>("./tavilySearch");
  return {
    ...actual,
    hasTavilyKey: () => hasTavilyKey(),
    tavilySearch: (...a: unknown[]) => tavilySearch(...a),
  };
});

const { groundedAnswer, looksUsable, GroundingUnavailableError, PROVIDER_SIDE_MAX_TOKENS } =
  await import("./webGrounding");

const aiReply = (content: string, extra: Record<string, unknown> = {}) => ({
  choices: [{ message: { content, ...extra } }],
  usage: { total_tokens: 1200 },
  servedBy: { provider: "groq", model: "openai/gpt-oss-120b" },
});

/** A reply that clears `looksUsable`: long enough, and citing source numbers. */
const sourcedReply = (extra: Record<string, unknown> = {}) =>
  aiReply(
    "The current directors are Punam Aggarwal and Ravi Aggarwal [1], and the " +
      "registered office is in New Delhi [2].",
    extra
  );

const oneHit = {
  query: "q",
  answer: "",
  hits: [{ title: "T", url: "https://e.com", content: "body" }],
  creditsUsed: 1,
};

describe("groundedAnswer", () => {
  beforeEach(() => {
    invokeAI.mockReset();
    tavilySearch.mockReset();
    hasTavilyKey.mockReset().mockReturnValue(true);
  });

  afterEach(() => vi.restoreAllMocks());

  // Order matters and is the whole point of the measurement: provider-side cost
  // 44.8x the tokens for the same answer, so the cheap rung must run first.
  it("uses retrieve-then-prompt first and never touches provider-side search when it succeeds", async () => {
    invokeAI.mockResolvedValue(
      aiReply(
        "The founders were the Virani brothers [1], who started the business in " +
          "Gujarat before incorporating it [2]."
      )
    );
    tavilySearch.mockResolvedValue({
      query: "q",
      answer: "",
      hits: [{ title: "Wikipedia", url: "https://en.wikipedia.org/x", content: "founded 1982" }],
      creditsUsed: 1,
    });

    const answer = await groundedAnswer("who founded Balaji Wafers", {
      skipPrefilter: true,
    });

    expect(answer.kind).toBe("retrieve-then-prompt");
    expect(answer.credits).toBe(1);
    expect(answer.citations).toEqual([
      { title: "Wikipedia", url: "https://en.wikipedia.org/x" },
    ]);
    expect(invokeAI).toHaveBeenCalledTimes(1);
    expect(invokeAI.mock.calls[0][0].webSearch).toBeFalsy();
  });

  it("reads sources with the extraction chain, not the search-capable one — otherwise the cheap rung dies whenever the expensive chain is spent", async () => {
    invokeAI.mockResolvedValue(sourcedReply());
    tavilySearch.mockResolvedValue(oneHit);

    await groundedAnswer("q");

    const call = invokeAI.mock.calls[0][0];
    expect(call.task).toBe("extraction");
    expect(call.webSearch).toBeFalsy();
    // The retrieved text must actually reach the model.
    expect(JSON.stringify(call.messages)).toContain("body");
  });

  it("reaches provider-side when Tavily has no key AND the caller opted in", async () => {
    hasTavilyKey.mockReturnValue(false);
    invokeAI.mockResolvedValue(aiReply("Founded 1982. https://example.com/a"));

    const answer = await groundedAnswer("q", { allowProviderSide: true });

    expect(answer.kind).toBe("provider-side");
    expect(answer.credits).toBe(0);
    expect(answer.tokens).toBe(1200);
    expect(tavilySearch).not.toHaveBeenCalled();
    expect(invokeAI).toHaveBeenCalledWith(
      expect.objectContaining({ task: "research", webSearch: true })
    );
  });

  it("names the missing key in the failure when neither retrieval rung can run", async () => {
    hasTavilyKey.mockReturnValue(false);

    const error = await groundedAnswer("q").catch(e => e);

    expect(error).toBeInstanceOf(GroundingUnavailableError);
    expect(error.message).toMatch(/TAVILY_API_KEY is not set/);
    // Both retrieval rungs report the same missing key, and no model was called:
    // without a key there is nothing to read, and provider-side is not a default.
    expect(error.attempts.map((a: { rung: string }) => a.rung)).toEqual([
      "retrieve-then-prompt-8b",
      "retrieve-then-prompt",
    ]);
    expect(invokeAI).not.toHaveBeenCalled();
  });

  it("treats an empty retrieval answer as a failure and moves down the chain", async () => {
    invokeAI
      .mockResolvedValueOnce(aiReply("   "))
      .mockResolvedValueOnce(aiReply("   "))
      .mockResolvedValueOnce(aiReply("real answer from provider search"));
    tavilySearch.mockResolvedValue(oneHit);

    const answer = await groundedAnswer("q", { allowProviderSide: true });

    expect(answer.kind).toBe("provider-side");
    expect(answer.text).toBe("real answer from provider search");
  });

  it("honours `only` so a rung can be measured in isolation without the other silently covering for it", async () => {
    invokeAI.mockResolvedValue(aiReply("answer with sources"));
    tavilySearch.mockResolvedValue(oneHit);

    const answer = await groundedAnswer("q", { only: "provider-side" });

    expect(answer.kind).toBe("provider-side");
    expect(tavilySearch).not.toHaveBeenCalled();
    expect(invokeAI).toHaveBeenCalledTimes(1);
    expect(invokeAI.mock.calls[0][0].task).toBe("research");
  });

  it("prefers structured annotations over scraped URLs for provider-side citations", async () => {
    hasTavilyKey.mockReturnValue(false);
    invokeAI.mockResolvedValue(
      aiReply("Founded 1982. https://scraped.example.com/ignored", {
        annotations: [
          { type: "url_citation", url_citation: { url: "https://mca.gov.in/x", title: "MCA" } },
        ],
      })
    );

    const answer = await groundedAnswer("q", { allowProviderSide: true });

    expect(answer.citations).toEqual([{ title: "MCA", url: "https://mca.gov.in/x" }]);
  });

  it("de-duplicates repeated URLs scraped from prose", async () => {
    hasTavilyKey.mockReturnValue(false);
    invokeAI.mockResolvedValue(
      aiReply("See https://a.example.com/p, and again https://a.example.com/p.")
    );

    const answer = await groundedAnswer("q", { allowProviderSide: true });

    expect(answer.citations).toEqual([{ title: "", url: "https://a.example.com/p" }]);
  });

  it("fails with every attempted rung's reason attached when nothing can answer", async () => {
    invokeAI.mockRejectedValue(new Error("quota exhausted"));
    tavilySearch.mockRejectedValue(new Error("Tavily 429"));

    const error = await groundedAnswer("q", { allowProviderSide: true }).catch(e => e);

    expect(error).toBeInstanceOf(GroundingUnavailableError);
    expect(error.message).toContain("quota exhausted");
    expect(error.message).toContain("Tavily 429");
    expect(error.attempts.map((a: { rung: string }) => a.rung)).toEqual([
      "retrieve-then-prompt-8b",
      "retrieve-then-prompt",
      "provider-side",
    ]);
  });
});

/**
 * The rung that caused every "daily token quota exhausted" failure.
 *
 * Measured over 33 metered calls, provider-side search averaged 353,097 tokens
 * against a 200,000/day pool and was 99.7% of all spend. These tests pin the two
 * properties that keep it from draining a day again: it cannot be entered without
 * an explicit opt-in, and when it does run its output is bounded.
 *
 * The failure being guarded against is specifically the *fallback* shape — a rung
 * at the end of the chain runs exactly when the cheap rungs are already failing,
 * which is the worst moment to spend a day's budget, and it does so invisibly.
 */
describe("provider-side is opt-in", () => {
  beforeEach(() => {
    invokeAI.mockReset();
    tavilySearch.mockReset();
    hasTavilyKey.mockReset().mockReturnValue(true);
  });

  afterEach(() => vi.restoreAllMocks());

  it("is not reached when both retrieval rungs fail and the caller did not opt in", async () => {
    tavilySearch.mockRejectedValue(new Error("Tavily 429"));

    const error = await groundedAnswer("q").catch(e => e);

    expect(error).toBeInstanceOf(GroundingUnavailableError);
    expect(error.attempts.map((a: { rung: string }) => a.rung)).toEqual([
      "retrieve-then-prompt-8b",
      "retrieve-then-prompt",
    ]);
    // The load-bearing assertion: no web-search call was made. A caller sees an
    // honest failure instead of a silent six-figure token charge.
    expect(invokeAI).not.toHaveBeenCalled();
  });

  it("is not reached even when retrieval fails and Tavily has no key, absent opt-in", async () => {
    hasTavilyKey.mockReturnValue(false);

    const error = await groundedAnswer("q").catch(e => e);

    expect(error).toBeInstanceOf(GroundingUnavailableError);
    expect(
      error.attempts.some((a: { rung: string }) => a.rung === "provider-side")
    ).toBe(false);
    expect(invokeAI).not.toHaveBeenCalled();
  });

  it("is reached as a last resort once allowProviderSide is set", async () => {
    tavilySearch.mockRejectedValue(new Error("Tavily 429"));
    invokeAI.mockResolvedValue(aiReply("A grounded answer from the search loop."));

    const answer = await groundedAnswer("q", { allowProviderSide: true });

    expect(answer.kind).toBe("provider-side");
    expect(invokeAI).toHaveBeenCalledTimes(1);
    expect(invokeAI.mock.calls[0][0].webSearch).toBe(true);
  });

  it("`only: provider-side` still reaches it without opt-in, so measurement scripts and the test button keep working", async () => {
    invokeAI.mockResolvedValue(aiReply("measured answer"));

    const answer = await groundedAnswer("q", { only: "provider-side" });

    expect(answer.kind).toBe("provider-side");
    expect(tavilySearch).not.toHaveBeenCalled();
  });

  it("always sends a bounded max_tokens, because the router's clamp only narrows a number already present", async () => {
    invokeAI.mockResolvedValue(aiReply("bounded answer"));

    await groundedAnswer("q", { only: "provider-side" });

    const sent = invokeAI.mock.calls[0][0].max_tokens;
    expect(sent).toBe(PROVIDER_SIDE_MAX_TOKENS);
    expect(sent).toBeTypeOf("number");
  });

  it("never lets a caller's maxTokens raise the ceiling", async () => {
    invokeAI.mockResolvedValue(aiReply("bounded answer"));

    await groundedAnswer("q", { only: "provider-side", maxTokens: 200_000 });

    expect(invokeAI.mock.calls[0][0].max_tokens).toBe(PROVIDER_SIDE_MAX_TOKENS);
  });

  it("honours a caller's lower maxTokens rather than forcing the ceiling", async () => {
    invokeAI.mockResolvedValue(aiReply("bounded answer"));

    await groundedAnswer("q", { only: "provider-side", maxTokens: 512 });

    expect(invokeAI.mock.calls[0][0].max_tokens).toBe(512);
  });
});

/**
 * The pre-filter exists to move source-reading onto the 500k/day pool. These
 * tests pin the two properties that make that safe: it must actually run first
 * on the pinned model, and it must not be allowed to answer with prose that
 * ignores the retrieved sources.
 */
describe("8B pre-filter rung", () => {
  beforeEach(() => {
    invokeAI.mockReset();
    tavilySearch.mockReset();
    hasTavilyKey.mockReset().mockReturnValue(true);
  });

  afterEach(() => vi.restoreAllMocks());

  it("runs before the stronger reader and pins llama-3.1-8b-instant, so the largest free pool is spent first", async () => {
    invokeAI.mockResolvedValue(sourcedReply());
    tavilySearch.mockResolvedValue(oneHit);

    const answer = await groundedAnswer("q");

    expect(answer.kind).toBe("retrieve-then-prompt-8b");
    expect(invokeAI).toHaveBeenCalledTimes(1);
    // Without the explicit override the call falls onto the shared extraction
    // chain and the rung's entire purpose is lost.
    expect(invokeAI.mock.calls[0][0].routes).toEqual([
      { provider: "groq", model: "llama-3.1-8b-instant" },
    ]);
  });

  it("escalates to the stronger reader when the cheap answer cites no source", async () => {
    invokeAI
      .mockResolvedValueOnce(
        aiReply(
          "Companies like this one are typically run by a board of directors and " +
            "publish their filings annually, which is standard practice."
        )
      )
      .mockResolvedValueOnce(sourcedReply());
    tavilySearch.mockResolvedValue(oneHit);

    const answer = await groundedAnswer("who are the directors");

    expect(answer.kind).toBe("retrieve-then-prompt");
    expect(invokeAI).toHaveBeenCalledTimes(2);
    // The second pass must NOT be pinned to 8B, or escalation is a no-op.
    expect(invokeAI.mock.calls[1][0].routes).toBeUndefined();
  });

  it("escalates when the cheap answer is too short to be a real reading", async () => {
    invokeAI
      .mockResolvedValueOnce(aiReply("Directors: [1]"))
      .mockResolvedValueOnce(sourcedReply());
    tavilySearch.mockResolvedValue(oneHit);

    const answer = await groundedAnswer("q");

    expect(answer.kind).toBe("retrieve-then-prompt");
  });

  it("does not apply the citation gate to the stronger rung — the strictness belongs to the pre-filter, not to grounding as a whole", async () => {
    invokeAI.mockResolvedValue(
      aiReply(
        "The sources do not state who the current directors are; both pages only " +
          "list the registered address without naming any officer."
      )
    );
    tavilySearch.mockResolvedValue(oneHit);

    const answer = await groundedAnswer("q", { skipPrefilter: true });

    expect(answer.kind).toBe("retrieve-then-prompt");
    expect(invokeAI).toHaveBeenCalledTimes(1);
  });

  it("skipPrefilter goes straight to the stronger reader", async () => {
    invokeAI.mockResolvedValue(sourcedReply());
    tavilySearch.mockResolvedValue(oneHit);

    const answer = await groundedAnswer("q", { skipPrefilter: true });

    expect(answer.kind).toBe("retrieve-then-prompt");
    expect(invokeAI).toHaveBeenCalledTimes(1);
    expect(invokeAI.mock.calls[0][0].routes).toBeUndefined();
  });

  it("`only` still forces the pre-filter even when skipPrefilter is set, so it stays measurable in isolation", async () => {
    invokeAI.mockResolvedValue(sourcedReply());
    tavilySearch.mockResolvedValue(oneHit);

    const answer = await groundedAnswer("q", {
      skipPrefilter: true,
      only: "retrieve-then-prompt-8b",
    });

    expect(answer.kind).toBe("retrieve-then-prompt-8b");
    expect(invokeAI).toHaveBeenCalledTimes(1);
  });

  it("records the rejection as this rung's own failure rather than silently answering", async () => {
    invokeAI.mockResolvedValue(aiReply("generic prose with no source numbers at all"));
    tavilySearch.mockResolvedValue(oneHit);

    const error = await groundedAnswer("q", {
      only: "retrieve-then-prompt-8b",
    }).catch(e => e);

    expect(error).toBeInstanceOf(GroundingUnavailableError);
    expect(error.attempts[0].rung).toBe("retrieve-then-prompt-8b");
    expect(error.attempts[0].error).toMatch(/did not cite the supplied sources/);
  });
});

describe("looksUsable", () => {
  it("rejects prose that never cites a numbered source", () => {
    expect(
      looksUsable(
        "This company operates in the manufacturing sector and has a long history " +
          "of serving customers across the region with quality products."
      )
    ).toBe(false);
  });

  it("rejects answers too short to constitute a reading of the sources", () => {
    expect(looksUsable("Yes [1].")).toBe(false);
  });

  it("accepts a substantive answer that cites its sources", () => {
    expect(
      looksUsable(
        "The current director is Punam Aggarwal [1]. The registered office moved " +
          "to New Delhi in 2019 [2]."
      )
    ).toBe(true);
  });

  it("accepts an honest 'sources disagree' answer, which is the behaviour worth keeping", () => {
    expect(
      looksUsable(
        "The sources disagree on the founding year: [1] says 1982 while [3] says " +
          "1976, and neither is the registry itself."
      )
    ).toBe(true);
  });

  it("ignores surrounding whitespace when judging length", () => {
    expect(looksUsable(`   ${"x".repeat(80)} [1]   `)).toBe(true);
    expect(looksUsable(`   short [1]   `)).toBe(false);
  });
});
