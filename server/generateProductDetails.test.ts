import { describe, expect, it, vi, beforeEach } from "vitest";

vi.mock("./aiRouter", () => ({
  invokeAI: vi.fn(),
}));
vi.mock("./db", () => ({
  logActivity: vi.fn().mockResolvedValue(undefined),
}));

import { invokeAI } from "./aiRouter";
import { generateProductDetails } from "./aiEngine";

const mockInvoke = vi.mocked(invokeAI);

function llmResponse(content: string) {
  return { choices: [{ message: { role: "assistant", content } }] } as never;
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
  });

  it("performs web research then structured extraction, marking foundOnWeb", async () => {
    mockInvoke
      .mockResolvedValueOnce(llmResponse("FOUND: RydLoad is a logistics platform (rydload.com)..."))
      .mockResolvedValueOnce(llmResponse(structuredPayload));

    const result = await generateProductDetails("RydLoad");

    expect(result.foundOnWeb).toBe(true);
    expect(result.researchSummary).toContain("rydload.com");
    expect(result.description).toContain("logistics platform");
    expect(result.valueProposition.length).toBeGreaterThan(10);
    expect(result.icpIndustry).toContain("Logistics");
    expect(result.icpCompanySize).toContain("employees");
    expect(result.icpJobTitles).toContain("Owner");
    expect(result.icpGeography).toContain("India");

    // First call is the grounded research pass. It declares the intent and lets
    // the router attach whatever tool shape the chosen provider understands,
    // rather than hardcoding one provider's web_search dialect here.
    const firstCall = mockInvoke.mock.calls[0][0];
    expect(firstCall.task).toBe("research");
    expect(firstCall.webSearch).toBe(true);

    // Second call must request strict JSON schema output on the extraction route
    const secondCall = mockInvoke.mock.calls[1][0];
    expect(secondCall.task).toBe("extraction");
    expect(secondCall.response_format?.type).toBe("json_schema");
  });

  it("marks foundOnWeb=false when research says NOT_FOUND", async () => {
    mockInvoke
      .mockResolvedValueOnce(llmResponse("NOT_FOUND: No public info; name implies a logistics service."))
      .mockResolvedValueOnce(llmResponse(structuredPayload));

    const result = await generateProductDetails("SomeUnknownProduct");
    expect(result.foundOnWeb).toBe(false);
    expect(result.description.length).toBeGreaterThan(0);
  });

  it("still generates details when the research step fails", async () => {
    mockInvoke
      .mockRejectedValueOnce(new Error("web search unavailable"))
      .mockResolvedValueOnce(llmResponse(structuredPayload));

    const result = await generateProductDetails("RydLoad");
    expect(result.foundOnWeb).toBe(false);
    expect(result.researchSummary).toBe("");
    expect(result.description).toContain("logistics");
  });

  it("passes user hints into both research and extraction prompts", async () => {
    mockInvoke
      .mockResolvedValueOnce(llmResponse("FOUND: info"))
      .mockResolvedValueOnce(llmResponse(structuredPayload));

    await generateProductDetails("RydLoad", "logistics app in Karnataka");

    const researchMsg = JSON.stringify(mockInvoke.mock.calls[0][0]);
    const extractMsg = JSON.stringify(mockInvoke.mock.calls[1][0]);
    expect(researchMsg).toContain("logistics app in Karnataka");
    expect(extractMsg).toContain("logistics app in Karnataka");
  });
});
