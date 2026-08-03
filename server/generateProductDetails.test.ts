import { describe, expect, it, vi, beforeEach } from "vitest";

/**
 * This suite mocks `groundedAnswer` rather than `invokeAI` for the research
 * pass, because that is now the actual seam.
 *
 * The earlier version mocked only `invokeAI` and asserted that call #0 carried
 * `{ task: "research", webSearch: true }`. It kept passing after the call site
 * migrated to grounding — grounding calls `invokeAI` too — and then broke the
 * moment a rung was added, because "call #0" silently stopped being a stable
 * reference to the research pass. Mocking the boundary the function actually
 * depends on keeps these tests about *this* function's behaviour, and leaves
 * rung ordering to webGrounding.test.ts where it belongs.
 */
vi.mock("./aiRouter", () => ({
  invokeAI: vi.fn(),
}));
vi.mock("./webGrounding", () => ({
  groundedAnswer: vi.fn(),
}));
vi.mock("./db", () => ({
  logActivity: vi.fn().mockResolvedValue(undefined),
}));

import { invokeAI } from "./aiRouter";
import { groundedAnswer, type GroundedAnswer } from "./webGrounding";
import { generateProductDetails } from "./aiEngine";

const mockInvoke = vi.mocked(invokeAI);
const mockGrounded = vi.mocked(groundedAnswer);

function llmResponse(content: string) {
  return { choices: [{ message: { role: "assistant", content } }] } as never;
}

// Typed as the real `GroundedAnswer` so the fixture cannot drift from the
// interface it stands in for. Untyped, `servedBy.provider` widened to `string`
// while the contract wants the `ProviderId` union.
function grounded(
  text: string,
  citations: { title: string; url: string }[] = []
): GroundedAnswer {
  return {
    text,
    citations,
    kind: "retrieve-then-prompt-8b" as const,
    servedBy: { provider: "groq" as const, model: "llama-3.1-8b-instant" },
    tokens: 900,
    credits: 1,
    ms: 1200,
  };
}

const structuredPayload = JSON.stringify({
  description: "RydLoad is a logistics platform connecting shippers with verified drivers.",
  valueProposition: "Instant access to verified drivers with transparent pricing.",
  icpIndustry: "Logistics, Transportation, E-commerce",
  icpCompanySize: "1-50 employees (small businesses, local transporters)",
  icpJobTitles: "Business Owner, Operations Manager, Fleet Owner",
  icpGeography: "Tier-2 and Tier-3 cities in India",
});

describe("generateProductDetails", () => {
  beforeEach(() => {
    mockInvoke.mockReset();
    mockGrounded.mockReset();
  });

  it("researches through the metered grounding interface, then extracts, marking foundOnWeb", async () => {
    mockGrounded.mockResolvedValue(
      grounded("FOUND: RydLoad is a logistics platform (rydload.com)...")
    );
    mockInvoke.mockResolvedValueOnce(llmResponse(structuredPayload));

    const result = await generateProductDetails("RydLoad");

    expect(result.foundOnWeb).toBe(true);
    expect(result.researchSummary).toContain("rydload.com");
    expect(result.description).toContain("logistics platform");
    expect(result.valueProposition.length).toBeGreaterThan(10);
    expect(result.icpIndustry).toContain("Logistics");
    expect(result.icpCompanySize).toContain("employees");
    expect(result.icpJobTitles).toContain("Owner");
    expect(result.icpGeography).toContain("India");

    // The research pass must go through grounding, not straight to a
    // search-capable model: direct `invokeAI({ webSearch: true })` pinned this
    // to provider-side search, which averaged 353,097 tokens per call over real
    // traffic, and bypassed the meter.
    expect(mockGrounded).toHaveBeenCalledTimes(1);
    expect(mockGrounded.mock.calls[0][0]).toContain("RydLoad");

    // Extraction stays a direct strict-schema call on the extraction chain.
    expect(mockInvoke).toHaveBeenCalledTimes(1);
    const extraction = mockInvoke.mock.calls[0][0];
    expect(extraction.task).toBe("extraction");
    expect(extraction.webSearch).toBeFalsy();
    expect(extraction.response_format?.type).toBe("json_schema");
  });

  it("keeps the rung's citations with the prose, so retrieved sources are not dropped", async () => {
    mockGrounded.mockResolvedValue(
      grounded("FOUND: RydLoad is a logistics platform.", [
        { title: "RydLoad", url: "https://rydload.com" },
      ])
    );
    mockInvoke.mockResolvedValueOnce(llmResponse(structuredPayload));

    const result = await generateProductDetails("RydLoad");

    expect(result.researchSummary).toContain("Sources consulted");
    expect(result.researchSummary).toContain("https://rydload.com");
  });

  it("marks foundOnWeb=false when research says NOT_FOUND", async () => {
    mockGrounded.mockResolvedValue(
      grounded("NOT_FOUND: No public info; name implies a logistics service.")
    );
    mockInvoke.mockResolvedValueOnce(llmResponse(structuredPayload));

    const result = await generateProductDetails("SomeUnknownProduct");
    expect(result.foundOnWeb).toBe(false);
    expect(result.description.length).toBeGreaterThan(0);
  });

  it("still generates details when every grounding rung fails", async () => {
    mockGrounded.mockRejectedValue(new Error("No web-grounding rung could answer"));
    mockInvoke.mockResolvedValueOnce(llmResponse(structuredPayload));

    const result = await generateProductDetails("RydLoad");
    expect(result.foundOnWeb).toBe(false);
    expect(result.researchSummary).toBe("");
    expect(result.description).toContain("logistics");
  });

  it("passes user hints into both the research query and the extraction prompt", async () => {
    mockGrounded.mockResolvedValue(grounded("FOUND: info"));
    mockInvoke.mockResolvedValueOnce(llmResponse(structuredPayload));

    await generateProductDetails("RydLoad", "logistics app in Karnataka");

    expect(mockGrounded.mock.calls[0][0]).toContain("logistics app in Karnataka");
    expect(JSON.stringify(mockInvoke.mock.calls[0][0])).toContain(
      "logistics app in Karnataka"
    );
  });
});
