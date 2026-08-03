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

  it("uses provider-side search first and reports zero credits for it", async () => {
    invokeAI.mockResolvedValue(aiReply("Founded 1982 by the Virani brothers. https://example.com/a"));

    const answer = await groundedAnswer("who founded Balaji Wafers");

    expect(answer.kind).toBe("provider-side");
    expect(answer.credits).toBe(0);
    expect(answer.tokens).toBe(1200);
    expect(tavilySearch).not.toHaveBeenCalled();
    expect(invokeAI).toHaveBeenCalledWith(
      expect.objectContaining({ task: "research", webSearch: true })
    );
  });

  it("falls back to retrieve-then-prompt when provider-side search fails", async () => {
    invokeAI
      .mockRejectedValueOnce(new Error("all routes failed: quota exhausted"))
      .mockResolvedValueOnce(aiReply("The founders were the Virani brothers [1]."));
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
  });

  it("reads sources with the extraction chain, not the search-capable one — otherwise the fallback dies with the thing it is backing up", async () => {
    invokeAI
      .mockRejectedValueOnce(new Error("no search-capable route available"))
      .mockResolvedValueOnce(aiReply("answer [1]"));
    tavilySearch.mockResolvedValue({
      query: "q",
      answer: "",
      hits: [{ title: "T", url: "https://e.com", content: "body" }],
      creditsUsed: 1,
    });

    await groundedAnswer("q");

    const secondCall = invokeAI.mock.calls[1][0];
    expect(secondCall.task).toBe("extraction");
    expect(secondCall.webSearch).toBeFalsy();
    // The retrieved text must actually reach the model.
    expect(JSON.stringify(secondCall.messages)).toContain("body");
  });

  it("skips the Tavily rung with a clear reason when no key is configured", async () => {
    hasTavilyKey.mockReturnValue(false);
    invokeAI.mockRejectedValue(new Error("quota exhausted"));

    await expect(groundedAnswer("q")).rejects.toBeInstanceOf(GroundingUnavailableError);
    expect(tavilySearch).not.toHaveBeenCalled();

    await groundedAnswer("q").catch((e: InstanceType<typeof GroundingUnavailableError>) => {
      expect(e.message).toMatch(/TAVILY_API_KEY is not set/);
    });
  });

  it("treats an empty provider-side answer as a failure and moves down the chain", async () => {
    invokeAI
      .mockResolvedValueOnce(aiReply("   "))
      .mockResolvedValueOnce(aiReply("real answer [1]"));
    tavilySearch.mockResolvedValue({
      query: "q",
      answer: "",
      hits: [{ title: "T", url: "https://e.com", content: "body" }],
      creditsUsed: 1,
    });

    const answer = await groundedAnswer("q");

    expect(answer.kind).toBe("retrieve-then-prompt");
    expect(answer.text).toBe("real answer [1]");
  });

  it("honours `only` so a rung can be measured in isolation without the other silently covering for it", async () => {
    invokeAI.mockResolvedValue(aiReply("answer [1]"));
    tavilySearch.mockResolvedValue({
      query: "q",
      answer: "",
      hits: [{ title: "T", url: "https://e.com", content: "body" }],
      creditsUsed: 1,
    });

    const answer = await groundedAnswer("q", { only: "retrieve-then-prompt" });

    expect(answer.kind).toBe("retrieve-then-prompt");
    expect(invokeAI).toHaveBeenCalledTimes(1);
    expect(invokeAI.mock.calls[0][0].task).toBe("extraction");
  });

  it("prefers structured annotations over scraped URLs for provider-side citations", async () => {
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

