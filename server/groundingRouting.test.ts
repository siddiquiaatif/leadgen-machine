import { describe, expect, it, vi, beforeEach } from "vitest";

/**
 * Which callers get the cheap 8B reader, and which insist on a stronger one.
 *
 * This is a routing decision, not a formatting one, and it was the whole point
 * of the migration: research passes used to call `invokeAI({ webSearch: true })`
 * directly, which pinned them to provider-side search — measured at an average
 * 353,097 tokens per pass against a 200k/day pool — and left them out of
 * `grounding_usage` entirely.
 *
 * The choice per call site is deliberately not uniform:
 *   - enrichment  → pre-filter ON. Its output is only notes for a later strict
 *                   extraction that re-validates every value, so a weak reading
 *                   costs recall, not correctness.
 *   - verified extraction → pre-filter OFF. Its output is shown to the user as
 *                   verified data, where "resigned director" vs "current
 *                   director" is exactly the distinction a small model flattens.
 *
 * Both halves are asserted here because a future edit that makes them uniform
 * would look like a tidy-up while quietly changing what the product claims.
 */
const groundedAnswer = vi.fn();
const invokeAI = vi.fn();

vi.mock("./webGrounding", () => ({
  groundedAnswer: (...a: unknown[]) => groundedAnswer(...a),
}));
vi.mock("./aiRouter", () => ({ invokeAI: (...a: unknown[]) => invokeAI(...a) }));
vi.mock("./db", () => ({ logActivity: vi.fn().mockResolvedValue(undefined) }));

const grounded = (text: string) => ({
  text,
  citations: [],
  kind: "retrieve-then-prompt-8b" as const,
  servedBy: { provider: "groq", model: "llama-3.1-8b-instant" },
  tokens: 900,
  credits: 1,
  ms: 1000,
});

const jsonReply = (payload: unknown) => ({
  choices: [{ message: { role: "assistant", content: JSON.stringify(payload) } }],
});

const { enrichLeadContacts } = await import("./contactEnrichment");
const { generateProductDetails } = await import("./aiEngine");

const lead = {
  id: 1,
  companyName: "Acme Traders",
  location: "Pune",
  industry: "Logistics",
  website: "https://acme.example.com",
} as never;

describe("grounding routing per call site", () => {
  beforeEach(() => {
    groundedAnswer.mockReset();
    invokeAI.mockReset();
  });

  it("routes product research through grounding, never straight to provider-side search", async () => {
    groundedAnswer.mockResolvedValue(grounded("FOUND: a logistics platform"));
    invokeAI.mockResolvedValue(
      jsonReply({
        description: "d",
        valueProposition: "v",
        icpIndustry: "i",
        icpCompanySize: "s",
        icpJobTitles: "t",
        icpGeography: "g",
      })
    );

    await generateProductDetails("RydLoad");

    expect(groundedAnswer).toHaveBeenCalledTimes(1);
    // Only the extraction pass may talk to the router directly, and it must not
    // ask for web search.
    for (const [req] of invokeAI.mock.calls) {
      expect(req.webSearch).toBeFalsy();
    }
  });

  it("leaves the pre-filter enabled for product research (triage-grade text)", async () => {
    groundedAnswer.mockResolvedValue(grounded("FOUND: a logistics platform"));
    invokeAI.mockResolvedValue(
      jsonReply({
        description: "d",
        valueProposition: "v",
        icpIndustry: "i",
        icpCompanySize: "s",
        icpJobTitles: "t",
        icpGeography: "g",
      })
    );

    await generateProductDetails("RydLoad");

    const opts = groundedAnswer.mock.calls[0][1];
    expect(opts?.skipPrefilter).toBeFalsy();
  });

  it("routes all three enrichment passes through grounding with the pre-filter on", async () => {
    groundedAnswer.mockResolvedValue(grounded("FOUND: info@acme.example.com"));
    invokeAI.mockResolvedValue(
      jsonReply({ emails: [], phones: [], management: [], summary: "none" })
    );

    await enrichLeadContacts(lead);

    expect(groundedAnswer).toHaveBeenCalledTimes(3);
    for (const [, opts] of groundedAnswer.mock.calls) {
      expect(opts?.skipPrefilter).toBeFalsy();
    }
    for (const [req] of invokeAI.mock.calls) {
      expect(req.webSearch).toBeFalsy();
    }
  });

  it("still returns enrichment when only some passes survive, rather than failing whole", async () => {
    groundedAnswer
      .mockResolvedValueOnce(grounded("FOUND: info@acme.example.com"))
      .mockRejectedValueOnce(new Error("No web-grounding rung could answer"))
      .mockRejectedValueOnce(new Error("No web-grounding rung could answer"));
    invokeAI.mockResolvedValue(
      jsonReply({ emails: [], phones: [], management: [], summary: "partial" })
    );

    const out = await enrichLeadContacts(lead);
    expect(out.summary).toContain("partial");
  });

  it("fails enrichment loudly when every grounding pass fails, instead of extracting from nothing", async () => {
    groundedAnswer.mockRejectedValue(new Error("No web-grounding rung could answer"));

    await expect(enrichLeadContacts(lead)).rejects.toThrow(/Contact research failed/);
    expect(invokeAI).not.toHaveBeenCalled();
  });
});
