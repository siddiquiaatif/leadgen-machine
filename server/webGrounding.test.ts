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

const { groundedAnswer, GroundingUnavailableError } = await import("./webGrounding");

const aiReply = (content: string, extra: Record<string, unknown> = {}) => ({
  choices: [{ message: { content, ...extra } }],
  usage: { total_tokens: 1200 },
  servedBy: { provider: "groq", model: "openai/gpt-oss-120b" },
});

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
    invokeAI.mockResolvedValue(aiReply("The founders were the Virani brothers [1]."));
    tavilySearch.mockResolvedValue({
      query: "q",
      answer: "",
      hits: [{ title: "Wikipedia", url: "https://en.wikipedia.org/x", content: "founded 1982" }],
      creditsUsed: 1,
    });

    const answer = await groundedAnswer("who founded Balaji Wafers");

    expect(answer.kind).toBe("retrieve-then-prompt");
    expect(answer.credits).toBe(1);
    expect(answer.citations).toEqual([
      { title: "Wikipedia", url: "https://en.wikipedia.org/x" },
    ]);
    expect(invokeAI).toHaveBeenCalledTimes(1);
    expect(invokeAI.mock.calls[0][0].webSearch).toBeFalsy();
  });

  it("reads sources with the extraction chain, not the search-capable one — otherwise the cheap rung dies whenever the expensive chain is spent", async () => {
    invokeAI.mockResolvedValue(aiReply("answer [1]"));
    tavilySearch.mockResolvedValue({
      query: "q",
      answer: "",
      hits: [{ title: "T", url: "https://e.com", content: "body" }],
      creditsUsed: 1,
    });

    await groundedAnswer("q");

    const call = invokeAI.mock.calls[0][0];
    expect(call.task).toBe("extraction");
    expect(call.webSearch).toBeFalsy();
    // The retrieved text must actually reach the model.
    expect(JSON.stringify(call.messages)).toContain("body");
  });

  it("falls back to provider-side search when Tavily has no key configured", async () => {
    hasTavilyKey.mockReturnValue(false);
    invokeAI.mockResolvedValue(aiReply("Founded 1982. https://example.com/a"));

    const answer = await groundedAnswer("q");

    expect(answer.kind).toBe("provider-side");
    expect(answer.credits).toBe(0);
    expect(answer.tokens).toBe(1200);
    expect(tavilySearch).not.toHaveBeenCalled();
    expect(invokeAI).toHaveBeenCalledWith(
      expect.objectContaining({ task: "research", webSearch: true })
    );
  });

  it("names the missing key in the failure when neither rung can run", async () => {
    hasTavilyKey.mockReturnValue(false);
    invokeAI.mockRejectedValue(new Error("quota exhausted"));

    const error = await groundedAnswer("q").catch(e => e);

    expect(error).toBeInstanceOf(GroundingUnavailableError);
    expect(error.message).toMatch(/TAVILY_API_KEY is not set/);
    expect(error.message).toContain("quota exhausted");
  });

  it("treats an empty retrieval answer as a failure and moves down the chain", async () => {
    invokeAI
      .mockResolvedValueOnce(aiReply("   "))
      .mockResolvedValueOnce(aiReply("real answer from provider search"));
    tavilySearch.mockResolvedValue({
      query: "q",
      answer: "",
      hits: [{ title: "T", url: "https://e.com", content: "body" }],
      creditsUsed: 1,
    });

    const answer = await groundedAnswer("q");

    expect(answer.kind).toBe("provider-side");
    expect(answer.text).toBe("real answer from provider search");
  });

  it("honours `only` so a rung can be measured in isolation without the other silently covering for it", async () => {
    invokeAI.mockResolvedValue(aiReply("answer with sources"));
    tavilySearch.mockResolvedValue({
      query: "q",
      answer: "",
      hits: [{ title: "T", url: "https://e.com", content: "body" }],
      creditsUsed: 1,
    });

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

    const answer = await groundedAnswer("q");

    expect(answer.citations).toEqual([{ title: "MCA", url: "https://mca.gov.in/x" }]);
  });

  it("de-duplicates repeated URLs scraped from prose", async () => {
    hasTavilyKey.mockReturnValue(false);
    invokeAI.mockResolvedValue(
      aiReply("See https://a.example.com/p, and again https://a.example.com/p.")
    );

    const answer = await groundedAnswer("q");

    expect(answer.citations).toEqual([{ title: "", url: "https://a.example.com/p" }]);
  });

  it("fails with every rung's reason attached when nothing can answer", async () => {
    invokeAI.mockRejectedValue(new Error("quota exhausted"));
    tavilySearch.mockRejectedValue(new Error("Tavily 429"));

    const error = await groundedAnswer("q").catch(e => e);

    expect(error).toBeInstanceOf(GroundingUnavailableError);
    expect(error.message).toContain("quota exhausted");
    expect(error.message).toContain("Tavily 429");
  });
});
